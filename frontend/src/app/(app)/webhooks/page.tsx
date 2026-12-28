'use client';

import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Pause,
  Play,
  Plus,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';

import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Skeleton} from '@/components/ui/skeleton';
import {api, ApiError} from '@/lib/api';
import {cn} from '@/lib/cn';
import {
  WEBHOOK_EVENT_NAMES,
  type CreatedWebhook,
  type WebhookDeliverySummary,
  type WebhookSummary,
} from '@/lib/types';

const DELIVERY_DOT: Record<WebhookDeliverySummary['status'], string> = {
  delivered: 'bg-[#34D399]',
  pending: 'bg-[#FBBF24] animate-pulse',
  failed: 'bg-[#F87171]',
};

function Deliveries({webhookId, refreshKey}: {webhookId: string; refreshKey: number}) {
  const [rows, setRows] = useState<WebhookDeliverySummary[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const {deliveries} = await api<{deliveries: WebhookDeliverySummary[]}>(
        `/v1/webhooks/${webhookId}/deliveries`,
      );
      if (alive) setRows(deliveries);
    };
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [webhookId, refreshKey]);

  if (!rows) {
    return (
      <div className="space-y-2 p-4">
        <Skeleton className="h-7 w-full" />
        <Skeleton className="h-7 w-full" />
      </div>
    );
  }
  if (rows.length === 0) {
    return <p className="px-5 py-6 text-center text-[13px] text-zinc-500">No deliveries yet.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead className="border-b border-white/[0.06] text-[11px] font-medium tracking-[0.06em] text-zinc-500 uppercase">
          <tr>
            <th className="px-5 py-2">Event</th>
            <th className="px-4 py-2">Status</th>
            <th className="px-4 py-2 text-right">Attempts</th>
            <th className="px-4 py-2">Response</th>
            <th className="px-5 py-2 text-right">Timestamp</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06] font-mono text-[12.5px] tabular-nums">
          {rows.map((d) => (
            <tr key={d.id} className="transition-colors hover:bg-white/[0.02]">
              <td className="px-5 py-2.5 text-[#EDEDED]">{d.event}</td>
              <td className="px-4 py-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-sans text-xs font-medium text-zinc-300">
                  <span className={cn('size-1.5 rounded-full', DELIVERY_DOT[d.status])} />
                  {d.status}
                </span>
              </td>
              <td className="px-4 py-2.5 text-right text-zinc-400">{d.attempts}</td>
              <td className="max-w-64 truncate px-4 py-2.5" title={d.lastError ?? ''}>
                {d.lastStatusCode ? (
                  <span
                    className={cn(
                      'inline-block rounded border px-1.5 py-0.5 text-[11px]',
                      d.lastStatusCode >= 200 && d.lastStatusCode < 300
                        ? 'border-white/[0.08] bg-white/[0.03] text-[#34D399]'
                        : 'border-red-500/25 bg-red-500/10 text-[#F87171]',
                    )}
                  >
                    {d.lastStatusCode}
                  </span>
                ) : (
                  <span className="text-zinc-500">—</span>
                )}
                {d.lastError && (
                  <span className="ml-2 font-sans text-xs text-zinc-500">{d.lastError}</span>
                )}
              </td>
              <td className="px-5 py-2.5 text-right text-zinc-500">
                {new Date(d.createdAt).toLocaleTimeString()}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function WebhooksPage() {
  const [hooks, setHooks] = useState<WebhookSummary[] | null>(null);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['video.ready', 'video.failed']);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedWebhook | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  const load = useCallback(async () => {
    const {webhooks} = await api<{webhooks: WebhookSummary[]}>('/v1/webhooks');
    setHooks(webhooks);
  }, []);

  useEffect(() => {
    void load().catch(() => setHooks([]));
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const hook = await api<CreatedWebhook>('/v1/webhooks', {
        method: 'POST',
        body: JSON.stringify({url, events}),
      });
      setCreated(hook);
      setCopied(false);
      setUrl('');
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the webhook');
    }
  }

  async function toggle(hook: WebhookSummary) {
    await api(`/v1/webhooks/${hook.id}`, {
      method: 'PATCH',
      body: JSON.stringify({active: !hook.active}),
    });
    await load();
  }

  async function remove(hook: WebhookSummary) {
    await api(`/v1/webhooks/${hook.id}`, {method: 'DELETE'});
    await load();
  }

  async function test(hook: WebhookSummary) {
    await api(`/v1/webhooks/${hook.id}/test`, {method: 'POST'});
    setOpen(hook.id);
    setRefresh((n) => n + 1);
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-7">
      <div>
        <h1 className="text-[20px] font-medium tracking-[-0.02em] text-[#EDEDED]">Webhooks</h1>
        <p className="mt-0.5 text-[13.5px] text-zinc-400">
          Receive signed HMAC-SHA256 HTTP POST payloads for video lifecycle events.
        </p>
      </div>

      {/* Add Endpoint Form */}
      <Card className="p-5">
        <form onSubmit={create} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="url">Endpoint URL</Label>
            <Input
              id="url"
              type="url"
              required
              placeholder="https://api.example.com/webhooks/klip"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="font-mono text-[12.5px]"
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-[12.5px] font-medium text-zinc-400">Events</legend>
            <div className="flex flex-wrap gap-2">
              {WEBHOOK_EVENT_NAMES.map((name) => {
                const on = events.includes(name);
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setEvents((list) => (on ? list.filter((x) => x !== name) : [...list, name]))
                    }
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[12px] transition-colors duration-150',
                      on
                        ? 'border-white/25 bg-white/[0.08] text-[#EDEDED]'
                        : 'border-white/[0.08] bg-[#0C0C0E] text-zinc-500 hover:border-white/[0.15] hover:text-zinc-300',
                    )}
                  >
                    <span
                      className={cn('size-1.5 rounded-full', on ? 'bg-[#FAFAFA]' : 'bg-zinc-600')}
                      aria-hidden="true"
                    />
                    {name}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          )}

          <div>
            <Button type="submit" size="sm" disabled={events.length === 0}>
              <Plus className="size-3.5" strokeWidth={1.75} /> Add endpoint
            </Button>
          </div>
        </form>
      </Card>

      {/* One-time Signing Secret Callout */}
      {created && (
        <Card className="flex flex-col gap-3 border-white/[0.18] p-5">
          <p className="text-[13.5px] font-medium text-[#EDEDED]">
            Signing secret created — copy it now; it won&apos;t be shown again.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 truncate rounded-lg border border-white/[0.08] bg-[#0C0C0E] px-3 py-2 font-mono text-[12.5px] text-[#EDEDED]">
              {created.secret}
            </code>
            <Button
              variant="secondary"
              size="md"
              className="w-[90px] shrink-0"
              onClick={() => {
                void navigator.clipboard.writeText(created.secret);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? (
                <>
                  <Check className="size-3.5 text-[#34D399]" strokeWidth={2} /> Copied
                </>
              ) : (
                <>
                  <Copy className="size-3.5" strokeWidth={1.75} /> Copy
                </>
              )}
            </Button>
          </div>
          <p className="text-xs text-zinc-400">
            Verify each request by computing HMAC-SHA256 of{' '}
            <code className="rounded bg-[#0C0C0E] px-1 py-0.5 font-mono text-[11.5px] text-zinc-300">
              {'`${t}.${body}`'}
            </code>{' '}
            against <code className="font-mono text-[11.5px] text-zinc-300">v1</code> in the{' '}
            <code className="font-mono text-[11.5px] text-zinc-300">Klip-Signature</code> header.
          </p>
        </Card>
      )}

      {/* Endpoints Flat List */}
      {hooks === null ? (
        <Card className="divide-y divide-white/[0.06] p-0">
          <div className="p-4">
            <Skeleton className="h-10 w-full" />
          </div>
          <div className="p-4">
            <Skeleton className="h-10 w-full" />
          </div>
        </Card>
      ) : hooks.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 border-dashed py-14 text-center">
          <Webhook className="size-5 text-zinc-500" strokeWidth={1.75} />
          <p className="text-[13.5px] font-medium text-[#EDEDED]">No webhook endpoints</p>
          <p className="text-[13px] text-zinc-500">Add an endpoint above to receive signed events.</p>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-white/[0.06]">
            {hooks.map((hook) => {
              const expanded = open === hook.id;
              return (
                <li key={hook.id}>
                  <div className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            hook.active ? 'bg-[#34D399]' : 'bg-zinc-600',
                          )}
                        />
                        <p className="truncate font-mono text-[13px] text-[#EDEDED]">{hook.url}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {hook.events.map((ev) => (
                          <span
                            key={ev}
                            className="rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] text-zinc-400"
                          >
                            {ev}
                          </span>
                        ))}
                        <span className="ml-1 font-mono text-[11.5px] text-zinc-500">
                          {hook.secretHint}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button variant="secondary" size="sm" onClick={() => void test(hook)}>
                        <Send className="size-3.5" strokeWidth={1.75} /> Test
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void toggle(hook)}>
                        {hook.active ? (
                          <>
                            <Pause className="size-3.5" strokeWidth={1.75} /> Pause
                          </>
                        ) : (
                          <>
                            <Play className="size-3.5" strokeWidth={1.75} /> Resume
                          </>
                        )}
                      </Button>
                      <Button
                        variant="ghost-danger"
                        size="icon"
                        aria-label="Delete"
                        onClick={() => void remove(hook)}
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.75} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Deliveries"
                        onClick={() => setOpen(expanded ? null : hook.id)}
                      >
                        <ChevronDown
                          className={cn(
                            'size-4 transition-transform duration-150',
                            expanded && 'rotate-180',
                          )}
                          strokeWidth={1.75}
                        />
                      </Button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="border-t border-white/[0.06] bg-[#0C0C0E]/70">
                      <Deliveries webhookId={hook.id} refreshKey={refresh} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
