'use client';

import {ArrowRight, Film, Upload} from 'lucide-react';
import Link from 'next/link';
import {useCallback, useEffect, useState} from 'react';

import {StatusBadge} from '@/components/app/status-badge';
import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Skeleton} from '@/components/ui/skeleton';
import {api} from '@/lib/api';
import {authClient} from '@/lib/auth-client';
import {formatBytes, formatDuration} from '@/lib/format';
import type {VideoSummary} from '@/lib/types';
import {useLiveVideos} from '@/lib/use-live-videos';

export default function DashboardPage() {
  const {data, isPending} = authClient.useSession();
  const [videos, setVideos] = useState<VideoSummary[] | null>(null);

  const load = useCallback(async () => {
    const res = await api<{videos: VideoSummary[]}>('/v1/videos');
    setVideos(res.videos);
  }, []);

  useEffect(() => {
    void load().catch(() => setVideos([]));
  }, [load]);

  useLiveVideos((m) => {
    setVideos(
      (list) =>
        list?.map((v) =>
          v.id === m.videoId
            ? {...v, status: m.status as VideoSummary['status'], progress: m.progress}
            : v,
        ) ?? list,
    );
    if (m.status === 'ready' && !m.event) void load();
  });

  const total = videos?.length ?? 0;
  const ready = videos?.filter((v) => v.status === 'ready').length ?? 0;
  const processing =
    videos?.filter((v) =>
      ['created', 'uploading', 'uploaded', 'probing', 'processing'].includes(v.status),
    ).length ?? 0;
  const failed = videos?.filter((v) => v.status === 'failed' || v.status === 'canceled').length ?? 0;

  const metrics = [
    {label: 'Total', value: total},
    {label: 'Ready', value: ready},
    {label: 'Processing', value: processing},
    {label: 'Failed', value: failed},
  ];

  const recent = videos?.slice(0, 8) ?? [];

  return (
    <div className="flex flex-col gap-7">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-medium tracking-[-0.02em] text-[#EDEDED]">
            {isPending ? 'Overview' : `Welcome back, ${data?.user.name ?? ''}`}
          </h1>
          <p className="mt-0.5 text-[13.5px] text-zinc-400">
            Pipeline status and recent media assets.
          </p>
        </div>
        <Link href="/upload" className="hidden sm:block">
          <Button size="sm">
            <Upload className="size-3.5" strokeWidth={1.75} />
            Upload
          </Button>
        </Link>
      </div>

      {/* Single sleek horizontal metric strip */}
      <div className="grid grid-cols-2 divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#111113] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {metrics.map((m) => (
          <div key={m.label} className="flex flex-col gap-1 px-4 py-3.5">
            <span className="text-[11px] font-medium tracking-[0.06em] text-zinc-500 uppercase">
              {m.label}
            </span>
            {videos === null ? (
              <Skeleton className="mt-0.5 h-6 w-12" />
            ) : (
              <span className="font-mono text-xl font-medium tracking-tight tabular-nums text-[#EDEDED]">
                {m.value}
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Recent Videos */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-zinc-300">Recent videos</h2>
          <Link
            href="/library"
            className="inline-flex items-center gap-1 text-[12.5px] text-zinc-400 transition-colors hover:text-[#EDEDED]"
          >
            View all <ArrowRight className="size-3.5" strokeWidth={1.75} />
          </Link>
        </div>

        {videos === null ? (
          <Card className="divide-y divide-white/[0.06] p-0">
            {Array.from({length: 4}).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3">
                <Skeleton className="aspect-video w-20 shrink-0 rounded-md" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-48" />
                  <Skeleton className="h-3 w-32" />
                </div>
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
            ))}
          </Card>
        ) : recent.length === 0 ? (
          <Card className="flex flex-col items-center gap-3 border-dashed py-14 text-center">
            <Film className="size-5 text-zinc-500" strokeWidth={1.75} />
            <div className="space-y-1">
              <p className="text-[13.5px] font-medium text-[#EDEDED]">No videos yet</p>
              <p className="text-[13px] text-zinc-500">
                Upload a video to start transcoding HLS renditions.
              </p>
            </div>
            <Link href="/upload" className="mt-1">
              <Button size="sm">
                <Upload className="size-3.5" strokeWidth={1.75} /> Upload video
              </Button>
            </Link>
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            <ul className="divide-y divide-white/[0.06]">
              {recent.map((v) => (
                <li key={v.id}>
                  <Link
                    href={`/videos/${v.id}`}
                    className="flex items-center gap-4 px-4 py-3 transition-colors duration-150 hover:bg-white/[0.03]"
                  >
                    <div className="relative aspect-video w-20 shrink-0 overflow-hidden rounded-md border border-white/[0.07] bg-[#0C0C0E]">
                      {v.posterUrl ? (
                        <img src={v.posterUrl} alt="" className="size-full object-cover" />
                      ) : (
                        <div className="grid size-full place-items-center">
                          <Film className="size-3.5 text-zinc-600" strokeWidth={1.75} />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium text-[#EDEDED]">{v.title}</p>
                      <p className="mt-0.5 font-mono text-[12px] tabular-nums text-zinc-500">
                        {v.width && v.height ? `${v.width}×${v.height} · ` : ''}
                        {v.durationMs ? `${formatDuration(v.durationMs / 1000)} · ` : ''}
                        {v.sourceSizeBytes ? `${formatBytes(v.sourceSizeBytes)} · ` : ''}
                        {new Date(v.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <StatusBadge status={v.status} />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}
