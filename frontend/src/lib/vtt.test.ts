import {describe, expect, it} from 'vitest';

import {cueAt, parsePreviewVtt} from './vtt';

describe('VTT preview parser', () => {
  it('parses WebVTT sprite cues and looks up by timestamp', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:00.000 --> 00:00:02.000',
      'sprite.jpg#xywh=0,0,160,90',
      '',
      '00:00:02.000 --> 00:00:04.000',
      'sprite.jpg#xywh=160,0,160,90',
      '',
    ].join('\n');

    const cues = parsePreviewVtt(vtt, 'https://cdn.example.com/videos/123/sprite.vtt');
    expect(cues).toHaveLength(2);
    expect(cues[0]?.url).toBe('https://cdn.example.com/videos/123/sprite.jpg');
    expect(cueAt(cues, 1.5)?.x).toBe(0);
    expect(cueAt(cues, 2.5)?.x).toBe(160);
  });
});
