'use client';

import {Film, Play, Search, Upload} from 'lucide-react';
import Link from 'next/link';
import {useCallback, useEffect, useMemo, useState} from 'react';

import {StatusBadge} from '@/components/app/status-badge';
import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Skeleton} from '@/components/ui/skeleton';
import {api} from '@/lib/api';
import {cn} from '@/lib/cn';
import {formatBytes, formatDuration} from '@/lib/format';
import type {VideoSummary} from '@/lib/types';
import {useLiveVideos} from '@/lib/use-live-videos';

type FilterTab = 'all' | 'ready' | 'processing' | 'failed';

const FILTERS: {id: FilterTab; label: string}[] = [
  {id: 'all', label: 'All'},
  {id: 'ready', label: 'Ready'},
  {id: 'processing', label: 'Processing'},
  {id: 'failed', label: 'Failed'},
];

function matchesFilter(status: VideoSummary['status'], filter: FilterTab): boolean {
  if (filter === 'all') return true;
  if (filter === 'ready') return status === 'ready';
  if (filter === 'processing') {
    return ['created', 'uploading', 'uploaded', 'probing', 'processing'].includes(status);
  }
  return status === 'failed' || status === 'canceled';
}

export default function LibraryPage() {
  const [videos, setVideos] = useState<VideoSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');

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
    if ((m.status === 'ready' && !m.event) || m.event?.stage === 'thumbnail') void load();
  });

  const filtered = useMemo(() => {
    if (!videos) return [];
    const q = query.trim().toLowerCase();
    return videos.filter((v) => {
      if (!matchesFilter(v.status, filter)) return false;
      if (q && !v.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [videos, query, filter]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[20px] font-medium tracking-[-0.02em] text-[#EDEDED]">Library</h1>
          <p className="mt-0.5 font-mono text-[12.5px] tabular-nums text-zinc-500">
            {videos ? `${videos.length} videos` : 'Loading…'}
          </p>
        </div>

        {/* Search + Filter Toolbar */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-60">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-zinc-500"
              strokeWidth={1.75}
            />
            <Input
              type="search"
              placeholder="Search videos…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8.5"
            />
          </div>
          <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0C0C0E] p-0.5">
            {FILTERS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors duration-150',
                  filter === tab.id
                    ? 'bg-white/[0.08] text-[#EDEDED]'
                    : 'text-zinc-500 hover:text-zinc-300',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Skeleton loading state */}
      {videos === null && (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({length: 6}).map((_, i) => (
            <div key={i} className="space-y-3">
              <Skeleton className="aspect-video w-full rounded-xl" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Empty state */}
      {videos !== null && videos.length === 0 && (
        <Card className="flex flex-col items-center gap-3 border-dashed py-20 text-center">
          <Film className="size-6 text-zinc-500" strokeWidth={1.75} />
          <div className="space-y-1">
            <h2 className="text-[14px] font-medium text-[#EDEDED]">No videos yet</h2>
            <p className="text-[13px] text-zinc-500">
              Upload a video to generate adaptive HLS renditions and scrub previews.
            </p>
          </div>
          <Link href="/upload" className="mt-1">
            <Button size="sm">
              <Upload className="size-3.5" strokeWidth={1.75} /> Upload video
            </Button>
          </Link>
        </Card>
      )}

      {/* Filtered empty state */}
      {videos !== null && videos.length > 0 && filtered.length === 0 && (
        <Card className="flex flex-col items-center gap-1.5 py-14 text-center">
          <p className="text-[13.5px] font-medium text-[#EDEDED]">No matching videos</p>
          <p className="text-[13px] text-zinc-500">Try adjusting your search or filter.</p>
        </Card>
      )}

      {/* 16:9 Media Card Grid */}
      {filtered.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((v) => (
            <li key={v.id}>
              <Link
                href={`/videos/${v.id}`}
                className="group flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-[#111113] p-2.5 transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-white/[0.16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
              >
                <div className="relative aspect-video overflow-hidden rounded-lg border border-white/[0.06] bg-[#0C0C0E]">
                  {v.posterUrl ? (
                    <img src={v.posterUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <div className="grid size-full place-items-center">
                      <Film className="size-5 text-zinc-600" strokeWidth={1.5} />
                    </div>
                  )}

                  {/* Centered play badge revealed smoothly on hover */}
                  <div className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                    <div className="grid size-10 place-items-center rounded-full border border-white/15 bg-black/60 backdrop-blur-sm">
                      <Play className="ml-0.5 size-4 fill-white text-white" strokeWidth={1.75} />
                    </div>
                  </div>

                  <div className="absolute top-2 left-2">
                    <StatusBadge status={v.status} className="bg-black/70 backdrop-blur-md" />
                  </div>

                  {v.durationMs !== null && (
                    <span className="absolute right-2 bottom-2 rounded-md border border-white/[0.1] bg-black/75 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#EDEDED]">
                      {formatDuration(v.durationMs / 1000)}
                    </span>
                  )}

                  {(v.status === 'probing' || v.status === 'processing') && (
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">
                      <div
                        className="h-full bg-[#FAFAFA] transition-[width] duration-500"
                        style={{width: `${v.progress}%`}}
                      />
                    </div>
                  )}
                </div>

                <div className="flex items-start justify-between gap-3 px-1 pb-0.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-[13.5px] font-medium text-[#EDEDED]">{v.title}</p>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px] tabular-nums text-zinc-500">
                      <span>{new Date(v.createdAt).toLocaleDateString()}</span>
                      {v.sourceSizeBytes !== null && (
                        <>
                          <span>·</span>
                          <span>{formatBytes(v.sourceSizeBytes)}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {v.height && (
                    <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                      {v.height}p
                    </span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
