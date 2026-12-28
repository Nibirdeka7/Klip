import {readFile, stat} from 'node:fs/promises';
import {join} from 'node:path';

export const HLS_TYPES = {
  playlist: 'application/vnd.apple.mpegurl',
  segment: 'video/iso.segment',
  init: 'video/mp4',
} as const;

export function hlsArgs(input: string, outDir: string, segmentSeconds = 2): string[] {
  const dir = outDir.replaceAll('\\', '/');
  const net = /^https?:/.test(input)
    ? ['-reconnect', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '10']
    : [];
  return [
    '-y',
    ...net,
    '-i',
    input,
    '-map',
    '0',
    '-c',
    'copy',
    '-f',
    'hls',
    '-hls_time',
    String(segmentSeconds),
    '-hls_playlist_type',
    'vod',
    '-hls_segment_type',
    'fmp4',
    '-hls_fmp4_init_filename',
    'init.mp4',
    '-hls_segment_filename',
    `${dir}/seg_%05d.m4s`,
    '-hls_flags',
    'independent_segments',
    `${dir}/index.m3u8`,
  ];
}

export interface PlaylistSegment {
  uri: string;
  durationSec: number;
}

export function parseMediaPlaylist(text: string): PlaylistSegment[] {
  const segments: PlaylistSegment[] = [];
  let duration: number | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      duration = Number.parseFloat(line.slice(8));
    } else if (line && !line.startsWith('#') && duration !== null) {
      segments.push({uri: line, durationSec: duration});
      duration = null;
    }
  }
  return segments;
}

export interface Bandwidth {
  peak: number;
  average: number;
  segments: number;
  durationSec: number;
}

export async function measureBandwidth(dir: string): Promise<Bandwidth> {
  const segments = parseMediaPlaylist(await readFile(join(dir, 'index.m3u8'), 'utf8'));
  if (segments.length === 0) throw new Error(`No segments in ${dir}`);
  let peak = 0;
  let totalBits = 0;
  let totalSec = 0;
  for (const seg of segments) {
    const bits = (await stat(join(dir, seg.uri))).size * 8;
    totalBits += bits;
    totalSec += seg.durationSec;
    peak = Math.max(peak, bits / Math.max(seg.durationSec, 1));
  }
  return {
    peak: Math.ceil(peak),
    average: Math.ceil(totalBits / totalSec),
    segments: segments.length,
    durationSec: totalSec,
  };
}

const PROFILE_IDC: Record<string, string> = {
  Baseline: '42',
  'Constrained Baseline': '42',
  Main: '4d',
  High: '64',
};

export function avcCodec(profile: string | null, level: number | null): string {
  const idc = PROFILE_IDC[profile ?? ''] ?? '64';
  const constraints = idc === '42' ? 'e0' : '00';
  const lvl = (level ?? 40).toString(16).padStart(2, '0');
  return `avc1.${idc}${constraints}${lvl}`;
}

export interface Variant {
  uri: string;
  bandwidth: number;
  averageBandwidth: number;
  width: number;
  height: number;
  fps: number;
  codecs: string;
}

export function buildMasterPlaylist(variants: Variant[]): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-INDEPENDENT-SEGMENTS', ''];
  for (const v of [...variants].sort((a, b) => b.bandwidth - a.bandwidth)) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${v.bandwidth},AVERAGE-BANDWIDTH=${v.averageBandwidth},` +
        `RESOLUTION=${v.width}x${v.height},FRAME-RATE=${v.fps.toFixed(3)},CODECS="${v.codecs}"`,
      v.uri,
    );
  }
  return `${lines.join('\n')}\n`;
}

export function hlsContentType(fileName: string): string {
  if (fileName.endsWith('.m3u8')) return HLS_TYPES.playlist;
  if (fileName.endsWith('.m4s')) return HLS_TYPES.segment;
  return HLS_TYPES.init;
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  }
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, run));
  return results;
}
