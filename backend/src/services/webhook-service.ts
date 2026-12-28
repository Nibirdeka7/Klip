import http from 'node:http';
import https from 'node:https';
import {UnrecoverableError} from 'bullmq';

import type {VideoRepository} from '../db/repositories/video-repository.js';
import type {WebhookRepository} from '../db/repositories/webhook-repository.js';
import {signPayload} from '../lib/signature.js';
import {assertPublicUrl, guardedLookup} from '../lib/ssrf.js';
import type {DeliverResult, JobData, NotifyResult} from '../queues/contracts.js';
import type {Pipeline} from '../queues/pipeline.js';
import {keys} from '../storage/keys.js';
import type {StorageProvider} from '../storage/storage-provider.js';

export interface PostResult {
  statusCode: number;
  body: string;
}

export function postJson(
  url: string,
  body: string,
  headers: Record<string, string>,
  {timeoutMs = 10_000, allowPrivate = false}: {timeoutMs?: number; allowPrivate?: boolean} = {},
): Promise<PostResult> {
  const target = new URL(url);
  const client = target.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(
      target,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent': 'Klip-Webhooks/1.0',
          ...headers,
        },
        lookup: guardedLookup(allowPrivate),
        timeout: timeoutMs,
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (text.length < 1024) text += chunk;
        });
        res.on('end', () => resolve({statusCode: res.statusCode ?? 0, body: text.slice(0, 1024)}));
      },
    );
    req.on('timeout', () => req.destroy(new Error(`Timed out after ${timeoutMs} ms`)));
    req.on('error', reject);
    req.end(body);
  });
}

export interface NotifyDeps {
  videos: VideoRepository;
  webhooks: WebhookRepository;
  storage: StorageProvider;
  pipeline: Pipeline;
  allowPrivate: boolean;
  timeoutMs?: number;
}

export async function fanOut(
  deps: NotifyDeps,
  {videoId, userId, event}: JobData<'notify'>,
): Promise<NotifyResult> {
  const endpoints = await deps.webhooks.listSubscribed(userId, event);
  if (endpoints.length === 0) return {deliveries: 0};
  const video = await deps.videos.findById(videoId);
  if (!video) return {deliveries: 0};

  const [poster] = (await deps.videos.listAssets(videoId)).filter((a) => a.kind === 'poster');
  const data = {
    video: {
      id: video.id,
      title: video.title,
      status: video.status,
      error: video.error,
      durationMs: video.durationMs,
      width: video.width,
      height: video.height,
      playbackUrl: video.status === 'ready' ? deps.storage.publicUrl(keys.master(videoId)) : null,
      posterUrl: poster ? deps.storage.publicUrl(poster.key) : null,
      createdAt: video.createdAt.toISOString(),
      readyAt: video.readyAt?.toISOString() ?? null,
    },
  };
  const created = await deps.webhooks.createDeliveries(
    endpoints.map((w) => ({webhookId: w.id, videoId, event, payload: data})),
  );
  await deps.pipeline.enqueueDeliveries(created.map((d) => d.id));
  return {deliveries: created.length};
}

function retryable(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

export async function deliver(
  deps: NotifyDeps,
  {deliveryId}: JobData<'deliver'>,
  attempt: number,
): Promise<DeliverResult> {
  const found = await deps.webhooks.findDelivery(deliveryId);
  if (!found) throw new UnrecoverableError(`Delivery ${deliveryId} not found`);
  const {delivery, webhook} = found;
  if (delivery.status === 'delivered') {
    return {statusCode: delivery.lastStatusCode ?? 200, durationMs: 0};
  }

  const record = (patch: {
    status: 'pending' | 'delivered' | 'failed';
    code: number | null;
    error: string | null;
  }) =>
    deps.webhooks.recordAttempt(deliveryId, {
      status: patch.status,
      attempts: attempt,
      lastStatusCode: patch.code,
      lastError: patch.error,
      ...(patch.status === 'delivered' ? {deliveredAt: new Date()} : {}),
    });

  if (!webhook.active) {
    await record({status: 'failed', code: null, error: 'Endpoint is disabled'});
    throw new UnrecoverableError('Endpoint is disabled');
  }

  const body = JSON.stringify({
    id: delivery.id,
    type: delivery.event,
    createdAt: delivery.createdAt.toISOString(),
    data: delivery.payload,
  });
  const started = Date.now();
  try {
    await assertPublicUrl(webhook.url, deps.allowPrivate);
    const res = await postJson(
      webhook.url,
      body,
      {
        'Klip-Signature': signPayload(webhook.secret, body, Math.floor(Date.now() / 1000)),
        'Klip-Event': delivery.event,
        'Klip-Delivery': delivery.id,
      },
      {timeoutMs: deps.timeoutMs ?? 10_000, allowPrivate: deps.allowPrivate},
    );
    const durationMs = Date.now() - started;
    if (res.statusCode >= 200 && res.statusCode < 300) {
      await record({status: 'delivered', code: res.statusCode, error: null});
      return {statusCode: res.statusCode, durationMs};
    }
    const error = `HTTP ${res.statusCode}${res.body ? `: ${res.body.slice(0, 200)}` : ''}`;
    if (!retryable(res.statusCode)) {
      await record({status: 'failed', code: res.statusCode, error});
      throw new UnrecoverableError(error);
    }
    await record({status: 'pending', code: res.statusCode, error});
    throw new Error(error);
  } catch (err) {
    if (err instanceof UnrecoverableError) throw err;
    const message = (err as Error).message;
    if (/private address|Only http/.test(message)) {
      await record({status: 'failed', code: null, error: message});
      throw new UnrecoverableError(message);
    }
    if (!message.startsWith('HTTP ')) await record({status: 'pending', code: null, error: message});
    throw err;
  }
}
