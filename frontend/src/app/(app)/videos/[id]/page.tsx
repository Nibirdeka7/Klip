'use client';

import {Ban, Check, Copy, Loader2, Trash2} from 'lucide-react';
import {useParams, useRouter} from 'next/navigation';
import {useCallback, useEffect, useState} from 'react';

import {StatusBadge} from '@/components/app/status-badge';
import {VideoPlayer} from '@/components/player/video-player';
import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Skeleton} from '@/components/ui/skeleton';
import {api, ApiError} from '@/lib/api';
import {cn} from '@/lib/cn';
import {formatBytes, formatDuration} from '@/lib/format';
import type {VideoDetail} from '@/lib/types';
import {useLiveVideos} from '@/lib/use-live-videos';

export default function VideoPage() {
  const {id} = useParams<{id: string}>();
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const router = useRouter();

  const load = useCallback(async () => {
    try {
      setVideo(await api<VideoDetail>(`/v1/videos/${id}`));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setMissing(true);
    }
  }, [id]);

  async function cancel() {
    await api(`/v1/videos/${id}/cancel`, {method: 'POST'}).catch(() => undefined);
    await load();
  }

  async function remove() {
    await api(`/v1/videos/${id}`, {method: 'DELETE'});
    router.replace('/library');
  }

  useEffect(() => {
    void load();
  }, [load]);

  useLiveVideos((m) => {
    if (m.videoId !== id) return;
    setVideo(
      (v) =>
        v && {
          ...v,
          status: m.status as VideoDetail['status'],
          progress: m.progress,
          error: m.error,
          events: m.event ? [...v.events, {...m.event, createdAt: m.at}] : v.events,
        },
    );
    if (m.event || m.status === 'ready') void load();
  });

  if (missing) {
    return (
      <Card className="flex flex-col items-center gap-1.5 py-20 text-center">
        <p className="text-[14px] font-medium text-[#EDEDED]">Video not found</p>
        <p className="text-[13px] text-zinc-500">
          It may have been deleted or does not belong to this workspace.
        </p>
      </Card>
    );
  }

  if (!video) {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="aspect-video w-full rounded-xl" />
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <Skeleton className="h-5 w-60" />
            <Skeleton className="h-3.5 w-36" />
          </div>
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
        <div className="grid gap-6 lg:grid-cols-12">
          <Skeleton className="h-64 rounded-xl lg:col-span-7" />
          <Skeleton className="h-64 rounded-xl lg:col-span-5" />
        </div>
      </div>
    );
  }

  const busy = !['ready', 'failed', 'canceled'].includes(video.status);
  const facts = [
    ['Resolution', video.width && video.height ? `${video.width}×${video.height}` : '—'],
    ['Duration', video.durationMs ? formatDuration(video.durationMs / 1000) : '—'],
    ['Frame rate', video.fps ? `${video.fps} fps` : '—'],
    ['Codec', video.videoCodec ?? '—'],
    ['Audio', video.hasAudio === null ? '—' : video.hasAudio ? 'AAC / Present' : 'None'],
    ['Source size', video.sourceSizeBytes ? formatBytes(video.sourceSizeBytes) : '—'],
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Cinema Stage */}
      {video.status === 'ready' && video.playbackUrl ? (
        <VideoPlayer
          src={video.playbackUrl}
          poster={video.posterUrl}
          previews={video.previewsUrl}
        />
      ) : (
        <div className="relative grid aspect-video place-items-center overflow-hidden rounded-xl bg-black ring-1 ring-white/[0.08]">
          {video.posterUrl && (
            <img
              src={video.posterUrl}
              alt=""
              className="absolute inset-0 size-full object-cover opacity-20"
            />
          )}
          <div className="relative flex w-64 flex-col items-center gap-3 rounded-xl border border-white/[0.08] bg-[#111113]/90 p-5 text-center backdrop-blur-md">
            {busy && <Loader2 className="size-5 animate-spin text-[#EDEDED]" strokeWidth={1.75} />}
            <p className="text-[13.5px] font-medium text-[#EDEDED]">
              {video.status === 'failed'
                ? 'Processing failed'
                : video.status === 'canceled'
                  ? 'Pipeline canceled'
                  : `Processing · ${video.progress}%`}
            </p>
            {busy && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-[#FAFAFA] transition-[width] duration-500"
                  style={{width: `${video.progress}%`}}
                />
              </div>
            )}
            {video.error && <p className="text-xs text-red-400">{video.error}</p>}
          </div>
        </div>
      )}

      {/* Action & HLS URL Bar */}
      <div className="flex flex-col gap-4 border-b border-white/[0.07] pb-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="truncate text-[20px] font-medium tracking-[-0.02em] text-[#EDEDED]">
                {video.title}
              </h1>
              <StatusBadge status={video.status} />
            </div>
            <p className="font-mono text-[12px] tabular-nums text-zinc-500">
              Uploaded {new Date(video.createdAt).toLocaleString()}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {busy && (
              <Button variant="secondary" size="sm" onClick={() => void cancel()}>
                <Ban className="size-3.5" strokeWidth={1.75} /> Cancel
              </Button>
            )}
            {confirmDelete ? (
              <Button variant="danger" size="sm" onClick={() => void remove()}>
                <Trash2 className="size-3.5" strokeWidth={1.75} /> Confirm delete
              </Button>
            ) : (
              <Button variant="ghost-danger" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="size-3.5" strokeWidth={1.75} /> Delete
              </Button>
            )}
          </div>
        </div>

        {video.playbackUrl && (
          <div className="flex h-9 items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0C0C0E] pl-3 pr-1">
            <span className="shrink-0 font-mono text-[11px] font-medium tracking-[0.06em] text-zinc-500 uppercase">
              HLS
            </span>
            <span className="h-3.5 w-px shrink-0 bg-white/[0.08]" aria-hidden="true" />
            <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-zinc-300">
              {video.playbackUrl}
            </code>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-[86px] shrink-0 justify-center text-[12px]"
              onClick={() => {
                void navigator.clipboard.writeText(video.playbackUrl ?? '');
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
        )}
      </div>

      {/* 2-Column Studio Bento Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Adaptive Rendition Ladder */}
        <Card className="overflow-hidden p-0 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
            <h2 className="text-[13px] font-medium text-zinc-300">Renditions</h2>
            <span className="font-mono text-[12px] tabular-nums text-zinc-500">
              {video.renditions.length} {video.renditions.length === 1 ? 'rung' : 'rungs'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-white/[0.06] text-[11px] font-medium tracking-[0.06em] text-zinc-500 uppercase">
                <tr>
                  <th className="px-5 py-2.5">Name</th>
                  <th className="px-4 py-2.5 text-right">Size</th>
                  <th className="px-4 py-2.5 text-right">Bitrate</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">File</th>
                  <th className="px-5 py-2.5 text-right">Encode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] font-mono text-[12.5px] tabular-nums">
                {video.renditions.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center font-sans text-[13px] text-zinc-500">
                      Renditions are selected after probing.
                    </td>
                  </tr>
                )}
                {video.renditions.map((r) => {
                  const dotTone =
                    r.status === 'packaged' || r.status === 'transcoded'
                      ? 'bg-[#34D399]'
                      : r.status === 'transcoding'
                        ? 'bg-[#FBBF24] animate-pulse'
                        : r.status === 'failed'
                          ? 'bg-[#F87171]'
                          : 'bg-zinc-500';
                  return (
                    <tr key={r.name} className="transition-colors hover:bg-white/[0.02]">
                      <td className="px-5 py-3 font-medium text-[#EDEDED]">{r.name}</td>
                      <td className="px-4 py-3 text-right text-zinc-400">
                        {r.width}×{r.height}
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-400">
                        {(r.videoBitrateKbps / 1000).toFixed(1)} Mb/s
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-sans text-xs font-medium text-zinc-300">
                          <span className={cn('size-1.5 rounded-full', dotTone)} />
                          {r.status === 'transcoding' ? `${r.progress}%` : r.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-400">
                        {r.sizeBytes ? formatBytes(r.sizeBytes) : '—'}
                      </td>
                      <td className="px-5 py-3 text-right text-zinc-400">
                        {r.encodeMs ? `${(r.encodeMs / 1000).toFixed(1)}s` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Right: Source Specs + Minimal Pipeline Timeline */}
        <div className="flex flex-col gap-6 lg:col-span-5">
          <Card className="p-5">
            <h2 className="mb-4 text-[13px] font-medium text-zinc-300">Source specifications</h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
              {facts.map(([k, v]) => (
                <div key={k} className="space-y-1">
                  <dt className="text-[11px] font-medium tracking-[0.04em] text-zinc-500 uppercase">
                    {k}
                  </dt>
                  <dd className="font-mono text-[12.5px] tabular-nums text-[#EDEDED]">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card className="p-5">
            <h2 className="mb-4 text-[13px] font-medium text-zinc-300">Timeline</h2>
            <ol className="relative ml-1 space-y-4 border-l border-white/[0.08] pl-4">
              {video.events.map((e, i) => {
                const dotColor =
                  e.stage === 'failed'
                    ? 'bg-[#F87171]'
                    : e.stage === 'ready'
                      ? 'bg-[#34D399]'
                      : 'bg-zinc-500';
                return (
                  <li key={`${e.createdAt}-${i}`} className="relative">
                    <span
                      className={cn(
                        'absolute top-[5px] -left-[20px] size-[7px] rounded-full ring-2 ring-[#111113]',
                        dotColor,
                      )}
                      aria-hidden="true"
                    />
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-mono text-[11px] font-medium text-zinc-400">
                        {e.stage}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">
                        {new Date(e.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[13px] leading-snug text-[#EDEDED]">{e.message}</p>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
