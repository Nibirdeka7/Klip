import {describe, expect, it} from 'vitest';

import {h264Args} from '../src/media/encode.js';
import {parseProgressBlock} from '../src/media/ffmpeg.js';
import {avcCodec, buildMasterPlaylist, parseMediaPlaylist} from '../src/media/hls.js';
import {gopFrames, planRenditions} from '../src/media/ladder.js';
import {parseProbe, parseRate, ProbeError} from '../src/media/probe.js';
import {planSprite, posterTimeSec, spriteVtt} from '../src/media/thumbnails.js';

describe('media probe & ladder', () => {
  it('parses fractional frame rates', () => {
    expect(parseRate('30000/1001')).toBeCloseTo(29.97, 2);
    expect(parseRate('24/1')).toBe(24);
    expect(parseRate(undefined)).toBe(0);
  });

  it('parses rotated portrait video from ffprobe json', () => {
    const info = parseProbe({
      format: {format_name: 'mov,mp4', duration: '12.5', bit_rate: '4000000'},
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          profile: 'High',
          level: 40,
          width: 1920,
          height: 1080,
          avg_frame_rate: '30/1',
          side_data_list: [{rotation: -90}],
        },
        {codec_type: 'audio', codec_name: 'aac'},
      ],
    });
    expect(info.width).toBe(1080);
    expect(info.height).toBe(1920);
    expect(info.rotation).toBe(270);
    expect(info.durationMs).toBe(12500);
    expect(info.hasAudio).toBe(true);
  });

  it('throws ProbeError when no video stream exists', () => {
    expect(() =>
      parseProbe({format: {duration: '10'}, streams: [{codec_type: 'audio', codec_name: 'aac'}]}),
    ).toThrow(ProbeError);
  });

  it('plans renditions without upscaling', () => {
    const plan = planRenditions({
      width: 1280,
      height: 720,
      fps: 30,
      hasAudio: true,
      videoBitrateKbps: 3500,
    });
    expect(plan.map((r) => r.name)).toEqual(['720p', '480p', '360p', '240p']);
    expect(plan[0]?.width).toBe(1280);
    expect(plan[0]?.height).toBe(720);
  });

  it('computes GOP frames aligned to segment seconds', () => {
    expect(gopFrames(29.97, 2)).toBe(60);
    expect(gopFrames(24, 2)).toBe(48);
  });
});

describe('ffmpeg encode & hls packaging', () => {
  it('builds h264 arguments with fixed GOP and faststart', () => {
    const args = h264Args(
      'https://example.com/in.mp4',
      '/tmp/out.mp4',
      {width: 1280, height: 720, videoBitrateKbps: 2800, audioBitrateKbps: 128},
      {gopFrames: 60, preset: 'veryfast', threads: 2, inputIsUrl: true},
    );
    expect(args).toContain('-reconnect');
    expect(args).toContain('-sc_threshold');
    expect(args).toContain('0');
    expect(args).toContain('+faststart');
  });

  it('parses ffmpeg progress blocks', () => {
    const p = parseProgressBlock(
      {out_time_us: '5000000', speed: '2.5x', fps: '60.0', progress: 'continue'},
      10_000,
    );
    expect(p).toEqual({outTimeMs: 5000, percent: 50, speed: 2.5, fps: 60});
  });

  it('formats RFC 6381 avc1 codec strings', () => {
    expect(avcCodec('High', 31)).toBe('avc1.64001f');
    expect(avcCodec('Baseline', 30)).toBe('avc1.42e01e');
  });

  it('builds master playlist sorted by bandwidth descending', () => {
    const m3u8 = buildMasterPlaylist([
      {
        uri: '360p/index.m3u8',
        bandwidth: 900_000,
        averageBandwidth: 800_000,
        width: 640,
        height: 360,
        fps: 30,
        codecs: 'avc1.64001f,mp4a.40.2',
      },
      {
        uri: '720p/index.m3u8',
        bandwidth: 3_000_000,
        averageBandwidth: 2_800_000,
        width: 1280,
        height: 720,
        fps: 30,
        codecs: 'avc1.64001f,mp4a.40.2',
      },
    ]);
    expect(m3u8.indexOf('720p/index.m3u8')).toBeLessThan(m3u8.indexOf('360p/index.m3u8'));
  });

  it('parses HLS media playlist segments', () => {
    const segs = parseMediaPlaylist('#EXTM3U\n#EXTINF:2.000,\nseg_00001.m4s\n#EXTINF:1.500,\nseg_00002.m4s\n');
    expect(segs).toEqual([
      {uri: 'seg_00001.m4s', durationSec: 2},
      {uri: 'seg_00002.m4s', durationSec: 1.5},
    ]);
  });
});

describe('thumbnails & sprite vtt', () => {
  it('picks poster time 10% into video', () => {
    expect(posterTimeSec(60_000)).toBe(6);
    expect(posterTimeSec(2_000)).toBe(1);
  });

  it('builds sprite plan and WebVTT cues', () => {
    const plan = planSprite(10_000, 1920, 1080);
    expect(plan.tileWidth).toBe(160);
    expect(plan.tileHeight).toBe(90);
    const vtt = spriteVtt(plan, 10_000);
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('sprite.jpg#xywh=0,0,160,90');
  });
});
