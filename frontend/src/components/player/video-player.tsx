'use client';

import type Hls from 'hls.js';
import {
  AlertTriangle,
  Check,
  Gauge,
  Maximize,
  Pause,
  Play,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {useEffect, useRef, useState, type PointerEvent} from 'react';

import {cn} from '@/lib/cn';
import {cueAt, parsePreviewVtt, type PreviewCue} from '@/lib/vtt';

interface Level {
  index: number;
  height: number;
  bitrate: number;
}

export interface VideoPlayerProps {
  src: string;
  poster?: string | null;
  previews?: string | null;
}

const SPEEDS = [0.5, 1, 1.25, 1.5, 2];

function clock(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function VideoPlayer({src, poster, previews}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [levels, setLevels] = useState<Level[]>([]);
  const [selected, setSelected] = useState(-1);
  const [current, setCurrent] = useState(-1);
  const [openMenu, setOpenMenu] = useState<'quality' | 'speed' | null>(null);
  const [cues, setCues] = useState<PreviewCue[]>([]);
  const [hover, setHover] = useState<{x: number; time: number} | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;

    (async () => {
      const {default: HlsLib} = await import('hls.js');
      if (cancelled) return;
      if (HlsLib.isSupported()) {
        const hls = new HlsLib({capLevelToPlayerSize: true, maxBufferLength: 30});
        hlsRef.current = hls;
        hls.on(HlsLib.Events.MANIFEST_PARSED, (_e, data) => {
          setLevels(
            data.levels
              .map((l, index) => ({index, height: l.height, bitrate: l.bitrate}))
              .sort((a, b) => b.height - a.height),
          );
        });
        hls.on(HlsLib.Events.LEVEL_SWITCHED, (_e, data) => setCurrent(data.level));
        hls.on(HlsLib.Events.ERROR, (_e, data) => {
          if (data.fatal) setError(`Playback error: ${data.details}`);
        });
        hls.loadSource(src);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
      } else {
        setError('This browser cannot play HLS');
      }
    })();

    return () => {
      cancelled = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [src]);

  useEffect(() => {
    if (!previews) return;
    let alive = true;
    fetch(previews)
      .then((r) => (r.ok ? r.text() : ''))
      .then((text) => alive && setCues(parsePreviewVtt(text, previews)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [previews]);

  function chooseLevel(index: number) {
    const hls = hlsRef.current;
    if (hls) {
      hls.currentLevel = index;
      setSelected(index);
    }
    setOpenMenu(null);
  }

  function chooseSpeed(next: number) {
    const v = videoRef.current;
    if (v) v.playbackRate = next;
    setSpeed(next);
    setOpenMenu(null);
  }

  function timeAt(e: PointerEvent): {x: number; time: number} {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect) return {x: 0, time: 0};
    const x = Math.min(Math.max(e.clientX - rect.left, 0), rect.width);
    return {x, time: (x / rect.width) * duration};
  }

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    setOpenMenu(null);
    if (video.paused) void video.play();
    else video.pause();
  };

  const preview = hover ? cueAt(cues, hover.time) : undefined;
  const activeHeight = levels.find((l) => l.index === current)?.height;
  const playedPct = duration ? Math.min(100, (time / duration) * 100) : 0;
  const bufferedPct = duration ? Math.min(100, (buffered / duration) * 100) : 0;

  return (
    <div
      ref={boxRef}
      className="group relative aspect-video w-full overflow-hidden rounded-xl bg-black ring-1 ring-white/[0.08]"
      data-testid="player"
    >
      <video
        ref={videoRef}
        poster={poster ?? undefined}
        playsInline
        className="size-full cursor-pointer"
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          setTime(v.currentTime);
          if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
        }}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onVolumeChange={(e) => {
          setMuted(e.currentTarget.muted);
          setVolume(e.currentTarget.volume);
        }}
      />

      {error && (
        <div className="absolute inset-0 grid place-items-center bg-black/80 px-4">
          <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300">
            <AlertTriangle className="size-4 shrink-0" strokeWidth={1.75} />
            <span>{error}</span>
          </div>
        </div>
      )}

      <div
        className={cn(
          'absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-4 pt-12 pb-3 transition-opacity duration-200',
          playing && !openMenu && !hover ? 'opacity-0 group-hover:opacity-100' : 'opacity-100',
        )}
      >
        {/* Ultra-clean 3px -> 5px scrub bar with 10px white thumb + WebVTT sprite preview */}
        <div
          ref={barRef}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          tabIndex={0}
          className="group/bar relative flex h-4 cursor-pointer items-center"
          onPointerMove={(e) => setHover(timeAt(e))}
          onPointerLeave={() => setHover(null)}
          onPointerDown={(e) => {
            const v = videoRef.current;
            if (v) v.currentTime = timeAt(e).time;
          }}
        >
          <div className="relative h-[3px] w-full rounded-full bg-white/15 transition-[height] duration-150 group-hover/bar:h-[5px]">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-white/[0.22]"
              style={{width: `${bufferedPct}%`}}
            />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-white"
              style={{width: `${playedPct}%`}}
            />
            <div
              className="pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 shadow-sm transition-opacity duration-150 group-hover/bar:opacity-100"
              style={{left: `${playedPct}%`}}
            />
          </div>

          {hover && (
            <div
              className="pointer-events-none absolute bottom-6 flex -translate-x-1/2 flex-col items-center gap-1"
              style={{
                left: Math.min(Math.max(hover.x, 84), (barRef.current?.clientWidth ?? 0) - 84),
              }}
              data-testid="scrub-preview"
            >
              <div className="overflow-hidden rounded-md border border-white/15 bg-black shadow-2xl">
                {preview && (
                  <div
                    style={{
                      width: preview.w,
                      height: preview.h,
                      backgroundImage: `url(${preview.url})`,
                      backgroundPosition: `-${preview.x}px -${preview.y}px`,
                    }}
                  />
                )}
                <div className="border-t border-white/10 bg-black/90 px-2 py-0.5 text-center font-mono text-[11px] tabular-nums text-[#EDEDED]">
                  {clock(hover.time)}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Control Bar */}
        <div className="flex items-center gap-3 text-[#EDEDED]">
          <button
            type="button"
            onClick={toggle}
            aria-label={playing ? 'Pause' : 'Play'}
            className="rounded-md p-1 transition-colors hover:bg-white/10"
          >
            {playing ? (
              <Pause className="size-4" strokeWidth={1.75} />
            ) : (
              <Play className="size-4" strokeWidth={1.75} />
            )}
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => {
                const v = videoRef.current;
                if (v) v.muted = !v.muted;
              }}
              className="rounded-md p-1 transition-colors hover:bg-white/10"
            >
              {muted || volume === 0 ? (
                <VolumeX className="size-4" strokeWidth={1.75} />
              ) : (
                <Volume2 className="size-4" strokeWidth={1.75} />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="Volume"
              onChange={(e) => {
                const v = videoRef.current;
                if (!v) return;
                const next = Number(e.currentTarget.value);
                v.volume = next;
                v.muted = next === 0;
              }}
              className="hidden h-1 w-16 cursor-pointer accent-white sm:block"
            />
          </div>

          <span className="font-mono text-[12px] tabular-nums text-zinc-200">
            {clock(time)} <span className="text-zinc-500">/</span> {clock(duration)}
          </span>

          <div className="relative ml-auto flex items-center gap-1">
            {/* Speed Selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'speed' ? null : 'speed'))}
                className="flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[12px] tabular-nums text-zinc-200 transition-colors hover:bg-white/10"
                aria-label="Playback speed"
                aria-expanded={openMenu === 'speed'}
              >
                <Gauge className="size-3.5 text-zinc-400" strokeWidth={1.75} />
                {speed}×
              </button>
              {openMenu === 'speed' && (
                <ul
                  role="menu"
                  className="absolute right-0 bottom-9 min-w-28 overflow-hidden rounded-lg border border-white/[0.10] bg-[#111113]/95 py-1 font-mono text-[12px] shadow-xl backdrop-blur-md"
                >
                  {SPEEDS.map((s) => (
                    <li key={s}>
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={speed === s}
                        onClick={() => chooseSpeed(s)}
                        className={cn(
                          'flex w-full items-center justify-between px-3 py-1.5 text-left transition-colors hover:bg-white/[0.06]',
                          speed === s ? 'text-[#FAFAFA]' : 'text-zinc-400',
                        )}
                      >
                        <span className="tabular-nums">{s}×</span>
                        {speed === s && <Check className="size-3.5 text-[#FAFAFA]" strokeWidth={2} />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Quality Selector */}
            {levels.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[12px] tabular-nums text-zinc-200 transition-colors hover:bg-white/10"
                  aria-label="Quality"
                  aria-expanded={openMenu === 'quality'}
                >
                  <Settings className="size-3.5 text-zinc-400" strokeWidth={1.75} />
                  {selected === -1
                    ? `Auto${activeHeight ? ` (${activeHeight}p)` : ''}`
                    : `${activeHeight ?? ''}p`}
                </button>
                {openMenu === 'quality' && (
                  <ul
                    role="menu"
                    className="absolute right-0 bottom-9 min-w-44 overflow-hidden rounded-lg border border-white/[0.10] bg-[#111113]/95 py-1 font-mono text-[12px] shadow-xl backdrop-blur-md"
                  >
                    {[{index: -1, height: 0, bitrate: 0}, ...levels].map((l) => {
                      const active = selected === l.index;
                      return (
                        <li key={l.index}>
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            onClick={() => chooseLevel(l.index)}
                            className={cn(
                              'flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left transition-colors hover:bg-white/[0.06]',
                              active ? 'text-[#FAFAFA]' : 'text-zinc-400',
                            )}
                          >
                            <span className="flex items-center gap-2">
                              <Check
                                className={cn(
                                  'size-3.5 text-[#FAFAFA]',
                                  active ? 'opacity-100' : 'opacity-0',
                                )}
                                strokeWidth={2}
                              />
                              {l.index === -1 ? 'Auto' : `${l.height}p`}
                            </span>
                            {l.index !== -1 && (
                              <span className="tabular-nums text-zinc-500">
                                {(l.bitrate / 1e6).toFixed(1)} Mb/s
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            <button
              type="button"
              aria-label="Fullscreen"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void boxRef.current?.requestFullscreen();
              }}
              className="rounded-md p-1 transition-colors hover:bg-white/10"
            >
              <Maximize className="size-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
