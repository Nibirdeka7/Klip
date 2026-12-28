import type {
  ApiKey,
  Asset,
  Rendition,
  User,
  Video,
  VideoEvent,
  Webhook,
  WebhookDelivery,
} from '@prisma/client';

import type {StorageProvider} from '../storage/storage-provider.js';
import {keys} from '../storage/keys.js';
import type {VideoStatusName} from './validation.js';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface VideoSummary {
  id: string;
  title: string;
  status: VideoStatusName;
  progress: number;
  error: string | null;
  sourceSizeBytes: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  createdAt: string;
  readyAt: string | null;
  playbackUrl: string | null;
  posterUrl: string | null;
}

export interface RenditionSummary {
  name: string;
  width: number;
  height: number;
  videoBitrateKbps: number;
  status: 'pending' | 'transcoding' | 'transcoded' | 'packaged' | 'failed';
  progress: number;
  sizeBytes: number | null;
  encodeMs: number | null;
}

export interface TimelineEvent {
  stage: string;
  message: string;
  createdAt: string;
}

export interface VideoDetail extends VideoSummary {
  fps: number | null;
  videoCodec: string | null;
  hasAudio: boolean | null;
  renditions: RenditionSummary[];
  previewsUrl: string | null;
  events: TimelineEvent[];
}

export interface WebhookSummary {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  secretHint: string;
  createdAt: string;
}

export interface CreatedWebhook extends WebhookSummary {
  secret: string;
}

export interface WebhookDeliverySummary {
  id: string;
  event: string;
  videoId: string | null;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CreatedApiKey extends ApiKeySummary {
  key: string;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toVideoSummary(
  v: Video,
  storage: StorageProvider,
  posterKey?: string,
): VideoSummary {
  return {
    id: v.id,
    title: v.title,
    status: v.status,
    progress: v.progress,
    error: v.error,
    sourceSizeBytes: v.sourceSizeBytes !== null ? Number(v.sourceSizeBytes) : null,
    durationMs: v.durationMs,
    width: v.width,
    height: v.height,
    createdAt: v.createdAt.toISOString(),
    readyAt: v.readyAt?.toISOString() ?? null,
    playbackUrl: v.status === 'ready' ? storage.publicUrl(keys.master(v.id)) : null,
    posterUrl: posterKey ? storage.publicUrl(posterKey) : null,
  };
}

export function toVideoDetail(
  v: Video,
  storage: StorageProvider,
  renditions: Rendition[],
  assets: Asset[],
  events: VideoEvent[],
): VideoDetail {
  const asset = (kind: string) => assets.find((a) => a.kind === kind)?.key;
  const vtt = asset('sprite_vtt');
  return {
    ...toVideoSummary(v, storage, asset('poster')),
    fps: v.fps,
    videoCodec: v.videoCodec,
    hasAudio: v.hasAudio,
    renditions: renditions.map((r) => ({
      name: r.name,
      width: r.width,
      height: r.height,
      videoBitrateKbps: r.videoBitrateKbps,
      status: r.status,
      progress: r.progress,
      sizeBytes: r.sizeBytes !== null ? Number(r.sizeBytes) : null,
      encodeMs: r.encodeMs,
    })),
    previewsUrl: vtt ? storage.publicUrl(vtt) : null,
    events: events.map((e) => ({
      stage: e.stage,
      message: e.message,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

export function toWebhookSummary(w: Webhook): WebhookSummary {
  return {
    id: w.id,
    url: w.url,
    events: w.events,
    active: w.active,
    secretHint: `whsec_…${w.secret.slice(-4)}`,
    createdAt: w.createdAt.toISOString(),
  };
}

export function toWebhookDeliverySummary(d: WebhookDelivery): WebhookDeliverySummary {
  return {
    id: d.id,
    event: d.event,
    videoId: d.videoId,
    status: d.status,
    attempts: d.attempts,
    lastStatusCode: d.lastStatusCode,
    lastError: d.lastError,
    createdAt: d.createdAt.toISOString(),
    deliveredAt: d.deliveredAt?.toISOString() ?? null,
  };
}

export function toApiKeySummary(k: ApiKey): ApiKeySummary {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    createdAt: k.createdAt.toISOString(),
  };
}
