const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const httpFlags = (input: string) =>
  /^https?:/.test(input) ? ['-reconnect', '1', '-reconnect_on_network_error', '1'] : [];

export function posterTimeSec(durationMs: number): number {
  const duration = durationMs / 1000;
  return Math.max(0, Math.min(duration - 0.1, Math.max(1, duration * 0.1)));
}

export function posterArgs(
  input: string,
  output: string,
  atSec: number,
  maxWidth = 1280,
): string[] {
  return [
    '-y',
    ...httpFlags(input),
    '-ss',
    atSec.toFixed(3),
    '-i',
    input,
    '-vf',
    `thumbnail=30,scale='min(${maxWidth},iw)':-2`,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    output,
  ];
}

export interface SpritePlan {
  interval: number;
  count: number;
  columns: number;
  rows: number;
  tileWidth: number;
  tileHeight: number;
}

export function planSprite(
  durationMs: number,
  width: number,
  height: number,
  {
    maxTiles = 100,
    tileWidth = 160,
    columns = 10,
  }: {maxTiles?: number; tileWidth?: number; columns?: number} = {},
): SpritePlan {
  const duration = Math.max(durationMs / 1000, 0.1);
  const interval = Math.max(1, Math.ceil(duration / maxTiles));
  const count = Math.max(1, Math.ceil(duration / interval));
  const cols = Math.min(columns, count);
  return {
    interval,
    count,
    columns: cols,
    rows: Math.ceil(count / cols),
    tileWidth,
    tileHeight: even((tileWidth * height) / width),
  };
}

export function spriteArgs(
  input: string,
  output: string,
  plan: SpritePlan,
  durationMs: number,
): string[] {
  const keyframesOnly = durationMs > 10 * 60_000 ? ['-skip_frame', 'nokey'] : [];
  return [
    '-y',
    ...httpFlags(input),
    ...keyframesOnly,
    '-i',
    input,
    '-an',
    '-vf',
    `fps=1/${plan.interval},scale=${plan.tileWidth}:${plan.tileHeight},tile=${plan.columns}x${plan.rows}`,
    '-frames:v',
    '1',
    '-q:v',
    '4',
    output,
  ];
}

function timestamp(sec: number): string {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

export function spriteVtt(plan: SpritePlan, durationMs: number, spriteUrl = 'sprite.jpg'): string {
  const duration = durationMs / 1000;
  const cues = ['WEBVTT', ''];
  for (let i = 0; i < plan.count; i++) {
    const start = i * plan.interval;
    const end = Math.min((i + 1) * plan.interval, duration);
    const x = (i % plan.columns) * plan.tileWidth;
    const y = Math.floor(i / plan.columns) * plan.tileHeight;
    cues.push(
      `${timestamp(start)} --> ${timestamp(end)}`,
      `${spriteUrl}#xywh=${x},${y},${plan.tileWidth},${plan.tileHeight}`,
      '',
    );
  }
  return cues.join('\n');
}
