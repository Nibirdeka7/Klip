import {describe, expect, it} from 'vitest';

import {allowedFrom, canTransitionVideo, isFinalVideoStatus} from '../src/db/video-state.js';
import {createUploadSchema, planParts} from '../src/lib/validation.js';

describe('upload part planning & validation', () => {
  it('plans parts within S3 10,000 part limit', () => {
    const small = planParts(10 * 1024 * 1024);
    expect(small.partSize).toBe(16 * 1024 * 1024);
    expect(small.partCount).toBe(1);

    const huge = planParts(200 * 1024 * 1024 * 1024);
    expect(huge.partCount).toBeLessThanOrEqual(10_000);
    expect(huge.partSize).toBeGreaterThan(16 * 1024 * 1024);
  });

  it('validates supported video content types', () => {
    expect(
      createUploadSchema.safeParse({
        title: 'Demo',
        fileName: 'demo.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1024,
      }).success,
    ).toBe(true);

    expect(
      createUploadSchema.safeParse({
        title: 'Bad',
        fileName: 'notes.txt',
        contentType: 'text/plain',
        sizeBytes: 1024,
      }).success,
    ).toBe(false);
  });
});

describe('video state machine', () => {
  it('enforces valid lifecycle transitions', () => {
    expect(canTransitionVideo('created', 'uploading')).toBe(true);
    expect(canTransitionVideo('processing', 'ready')).toBe(true);
    expect(canTransitionVideo('ready', 'processing')).toBe(false);
    expect(isFinalVideoStatus('ready')).toBe(true);
    expect(isFinalVideoStatus('processing')).toBe(false);
    expect(allowedFrom('ready')).toEqual(['processing']);
  });
});
