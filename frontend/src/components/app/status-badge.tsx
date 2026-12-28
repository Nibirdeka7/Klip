import {cn} from '@/lib/cn';
import type {VideoStatusName} from '@/lib/types';

type DotTone = {
  dot: string;
  pulse?: boolean;
};

const TONES: Record<VideoStatusName, DotTone> = {
  ready: {dot: 'bg-[#34D399]'},
  processing: {dot: 'bg-[#FBBF24]', pulse: true},
  probing: {dot: 'bg-[#FBBF24]', pulse: true},
  uploading: {dot: 'bg-[#FBBF24]', pulse: true},
  uploaded: {dot: 'bg-[#A1A1AA]'},
  created: {dot: 'bg-[#71717A]'},
  failed: {dot: 'bg-[#F87171]'},
  canceled: {dot: 'bg-[#F87171]'},
};

export function StatusBadge({
  status,
  className,
}: {
  status: VideoStatusName;
  className?: string;
}) {
  const tone = TONES[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-xs font-medium text-zinc-300',
        className,
      )}
    >
      <span
        className={cn('size-1.5 shrink-0 rounded-full', tone.dot, tone.pulse && 'animate-pulse')}
        aria-hidden="true"
      />
      {status}
    </span>
  );
}
