'use client';

import {
  ArrowRight,
  CheckCircle2,
  FileVideo,
  Film,
  Pause,
  Play,
  UploadCloud,
  X,
} from 'lucide-react';
import Link from 'next/link';
import {useCallback, useEffect, useRef, useState} from 'react';

import {StatusBadge} from '@/components/app/status-badge';
import {Button} from '@/components/ui/button';
import {Card} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {api} from '@/lib/api';
import {cn} from '@/lib/cn';
import {formatBytes, formatDuration} from '@/lib/format';
import {ACCEPTED_VIDEO_TYPES, type VideoSummary} from '@/lib/types';
import {browserIO} from '@/lib/upload/browser-io';
import {fingerprint, uploadFile, type UploadProgress} from '@/lib/upload/uploader';
import {useLiveVideos} from '@/lib/use-live-videos';

type Phase = 'idle' | 'uploading' | 'paused' | 'done' | 'error';

const ACCEPT = Object.keys(ACCEPTED_VIDEO_TYPES).join(',');

export default function UploadPage() {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [uploadedVideo, setUploadedVideo] = useState<VideoSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rate, setRate] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [recent, setRecent] = useState<VideoSummary[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const sample = useRef<{t: number; bytes: number} | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadRecent = useCallback(async () => {
    try {
      const {videos} = await api<{videos: VideoSummary[]}>('/v1/videos');
      setRecent(videos.slice(0, 8));
    } catch {
      // StudioShell handles session redirect.
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  const {connected} = useLiveVideos((m) => {
    setRecent((list) => {
      if (!list.some((v) => v.id === m.videoId)) {
        void loadRecent();
        return list;
      }
      return list.map((v) =>
        v.id === m.videoId
          ? {...v, status: m.status as VideoSummary['status'], progress: m.progress, error: m.error}
          : v,
      );
    });
    if (m.status === 'ready' && !m.event) void loadRecent();
  });

  function pick(next: File | undefined) {
    if (!next) return;
    if (!(next.type in ACCEPTED_VIDEO_TYPES)) {
      setError(
        `${next.name} isn't a supported video (${Object.values(ACCEPTED_VIDEO_TYPES).join(', ')})`,
      );
      return;
    }
    setFile(next);
    setTitle(next.name.replace(/\.[^.]+$/, ''));
    setPhase('idle');
    setProgress(null);
    setUploadedVideo(null);
    setError(null);
  }

  async function start() {
    if (!file) return;
    const controller = new AbortController();
    abortRef.current = controller;
    sample.current = null;
    setPhase('uploading');
    setError(null);
    try {
      const video = await uploadFile(file, browserIO, {
        title: title.trim() || file.name,
        signal: controller.signal,
        onProgress: (p) => {
          setProgress(p);
          const now = performance.now();
          const prev = sample.current;
          if (!prev) sample.current = {t: now, bytes: p.sentBytes};
          else if (now - prev.t > 1000) {
            setRate(((p.sentBytes - prev.bytes) / (now - prev.t)) * 1000);
            sample.current = {t: now, bytes: p.sentBytes};
          }
        },
      });
      setUploadedVideo(video);
      setPhase('done');
      void loadRecent();
    } catch (err) {
      if (controller.signal.aborted) {
        setPhase('paused');
      } else {
        setPhase('error');
        setError(err instanceof Error ? err.message : 'Upload failed');
      }
    }
  }

  function pause() {
    abortRef.current?.abort();
  }

  async function cancel() {
    abortRef.current?.abort();
    if (file && progress) {
      await api(`/v1/videos/${progress.videoId}/upload`, {method: 'DELETE'}).catch(() => null);
      browserIO.store.removeItem(fingerprint(file));
    }
    setFile(null);
    setProgress(null);
    setUploadedVideo(null);
    setPhase('idle');
    void loadRecent();
  }

  const pct = progress ? Math.round((progress.sentBytes / progress.totalBytes) * 100) : 0;
  const eta = progress && rate > 0 ? (progress.totalBytes - progress.sentBytes) / rate : NaN;
  const busy = phase === 'uploading';

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-7">
      <div>
        <h1 className="text-[20px] font-medium tracking-[-0.02em] text-[#EDEDED]">Upload</h1>
        <p className="mt-0.5 text-[13.5px] text-zinc-400">
          Resumable multipart uploads go straight to object storage. Pick the same file again to
          resume after interruption.
        </p>
      </div>

      {!file ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            pick(e.dataTransfer.files[0]);
          }}
          className={cn(
            'flex flex-col items-center gap-3.5 rounded-xl border border-dashed border-white/[0.14] bg-[#0E0E10] px-6 py-20 text-center transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-white/[0.26] hover:bg-white/[0.02]',
            dragging && 'border-white/35 bg-white/[0.03]',
          )}
        >
          <div className="grid size-10 place-items-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#EDEDED]">
            <UploadCloud className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-[13.5px] font-medium text-[#EDEDED]">
              Drop a video file here, or click to select
            </p>
            <p className="font-mono text-[12px] text-zinc-500">
              MP4 · MOV · WebM · MKV · AVI · MPEG
            </p>
          </div>
        </button>
      ) : (
        <Card className="flex flex-col gap-5 p-6">
          <div className="flex items-start gap-3.5">
            <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-[#EDEDED]">
              <FileVideo className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-medium text-[#EDEDED]">{file.name}</p>
              <p className="mt-0.5 font-mono text-[12px] tabular-nums text-zinc-500">
                {formatBytes(file.size)} · {file.type}
              </p>
            </div>
            {!busy && phase !== 'done' && (
              <Button variant="ghost" size="icon" onClick={cancel} aria-label="Remove file">
                <X className="size-4" strokeWidth={1.75} />
              </Button>
            )}
          </div>

          {phase === 'idle' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="title">Title</Label>
              <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
          )}

          {progress && (
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-2 font-mono text-[12.5px] tabular-nums">
                <span className="text-zinc-500">
                  part {progress.partsDone}/{progress.partCount}
                  {progress.resumed && ' · resumed'}
                  {busy && ` · ${formatBytes(rate)}/s · ${formatDuration(eta)} left`}
                </span>
                <span className="text-[#EDEDED]">
                  {formatBytes(progress.sentBytes)} / {formatBytes(progress.totalBytes)} ({pct}%)
                </span>
              </div>

              <div className="h-1 overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-200',
                    phase === 'paused' ? 'bg-zinc-500' : 'bg-[#FAFAFA]',
                  )}
                  style={{width: `${pct}%`}}
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                />
              </div>
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </p>
          )}

          {phase === 'done' ? (
            <div className="flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-2 text-[13px] font-medium text-[#34D399]">
                <CheckCircle2 className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                Upload complete. Transcoding queued.
              </p>
              <div className="flex items-center gap-2">
                {uploadedVideo && (
                  <Link href={`/videos/${uploadedVideo.id}`}>
                    <Button size="sm">
                      View video <ArrowRight className="size-3.5" strokeWidth={1.75} />
                    </Button>
                  </Link>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setFile(null);
                    setProgress(null);
                    setUploadedVideo(null);
                    setPhase('idle');
                  }}
                >
                  Upload another
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {busy ? (
                <Button variant="secondary" size="sm" onClick={pause}>
                  <Pause className="size-3.5" strokeWidth={1.75} /> Pause
                </Button>
              ) : (
                <Button size="sm" onClick={start}>
                  {phase === 'idle' ? (
                    <>
                      <UploadCloud className="size-3.5" strokeWidth={1.75} /> Start upload
                    </>
                  ) : (
                    <>
                      <Play className="size-3.5" strokeWidth={1.75} /> Resume upload
                    </>
                  )}
                </Button>
              )}
              {progress && (
                <Button variant="ghost-danger" size="sm" onClick={cancel}>
                  Cancel
                </Button>
              )}
            </div>
          )}
        </Card>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => pick(e.target.files?.[0])}
      />
      {error && !file && (
        <p className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </p>
      )}

      {recent.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-medium text-zinc-300">Recent uploads</h2>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] text-zinc-500">
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  connected ? 'bg-[#34D399]' : 'bg-zinc-600',
                )}
              />
              {connected ? 'Live' : 'Connecting…'}
            </span>
          </div>
          <Card className="overflow-hidden p-0">
            <ul className="divide-y divide-white/[0.06]">
              {recent.map((v) => (
                <li key={v.id}>
                  <Link
                    href={`/videos/${v.id}`}
                    className="flex items-center gap-4 px-4 py-3 transition-colors duration-150 hover:bg-white/[0.03]"
                  >
                    <div className="aspect-video w-20 shrink-0 overflow-hidden rounded-md border border-white/[0.07] bg-[#0C0C0E]">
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
                        {v.sourceSizeBytes ? formatBytes(v.sourceSizeBytes) : '—'} ·{' '}
                        {new Date(v.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex w-36 flex-col items-end gap-1.5">
                      <StatusBadge status={v.status} />
                      {(v.status === 'probing' || v.status === 'processing') && (
                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className="h-full bg-[#FAFAFA] transition-[width] duration-500"
                            style={{width: `${v.progress}%`}}
                          />
                        </div>
                      )}
                      {v.status === 'failed' && v.error && (
                        <p className="max-w-36 truncate text-[11px] text-red-400" title={v.error}>
                          {v.error}
                        </p>
                      )}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </div>
  );
}
