import type {Video} from '@prisma/client';

import type {VideoRepository} from '../db/repositories/video-repository.js';
import {
  ConflictError,
  NotFoundError,
  PayloadTooLargeError,
  ValidationError,
} from '../lib/errors.js';
import {
  ACCEPTED_VIDEO_TYPES,
  planParts,
  type CompleteUploadRequest,
  type CreateUploadRequest,
} from '../lib/validation.js';
import {keys} from '../storage/keys.js';
import type {StorageProvider, UploadedPart} from '../storage/storage-provider.js';

export interface UploadSession {
  uploadId: string;
  partSize: number;
  partCount: number;
}

export interface UploadServiceOptions {
  maxUploadBytes: number;
  partUrlTtlSeconds?: number;
  onUploaded?: (video: Video) => Promise<void>;
  beforeCreate?: (userId: string) => Promise<void>;
}

export class UploadService {
  constructor(
    private readonly videos: VideoRepository,
    private readonly storage: StorageProvider,
    private readonly options: UploadServiceOptions,
  ) {}

  async create(
    userId: string,
    req: CreateUploadRequest,
  ): Promise<{video: Video; upload: UploadSession}> {
    if (req.sizeBytes > this.options.maxUploadBytes) {
      throw new PayloadTooLargeError(
        `Files can be at most ${Math.floor(this.options.maxUploadBytes / 1024 ** 2)} MiB`,
      );
    }
    await this.options.beforeCreate?.(userId);
    const created = await this.videos.create({
      userId,
      title: req.title,
      sourceSizeBytes: BigInt(req.sizeBytes),
      sourceContentType: req.contentType,
    });
    const sourceKey = keys.source(created.id, ACCEPTED_VIDEO_TYPES[req.contentType] ?? 'bin');
    const uploadId = await this.storage.createMultipartUpload(sourceKey, req.contentType);
    const video = await this.videos.transition(created.id, 'uploading', {sourceKey, uploadId});
    if (!video) throw new ConflictError('Video changed while starting the upload');
    await this.videos.addEvent(video.id, 'upload', 'Upload started');
    return {video, upload: this.session(video)};
  }

  async status(
    userId: string,
    videoId: string,
  ): Promise<{upload: UploadSession; uploadedParts: UploadedPart[]}> {
    const video = await this.uploading(userId, videoId);
    const uploadedParts = await this.storage.listParts(this.sourceKey(video), this.uploadId(video));
    return {upload: this.session(video), uploadedParts};
  }

  async signParts(userId: string, videoId: string, partNumbers: number[]) {
    const video = await this.uploading(userId, videoId);
    const {partCount} = this.session(video);
    const outOfRange = partNumbers.find((n) => n > partCount);
    if (outOfRange) {
      throw new ValidationError(`Part ${outOfRange} is past the last part (${partCount})`);
    }
    const parts = await Promise.all(
      [...new Set(partNumbers)].map(async (partNumber) => ({
        partNumber,
        url: await this.storage.presignUploadPart(
          this.sourceKey(video),
          this.uploadId(video),
          partNumber,
          this.options.partUrlTtlSeconds ?? 3600,
        ),
      })),
    );
    return {parts};
  }

  async complete(userId: string, videoId: string, req: CompleteUploadRequest): Promise<Video> {
    const video = await this.uploading(userId, videoId);
    const {partCount} = this.session(video);
    const numbers = new Set(req.parts.map((p) => p.partNumber));
    if (numbers.size !== partCount || [...numbers].some((n) => n > partCount)) {
      throw new ValidationError(`Expected ${partCount} distinct parts, got ${numbers.size}`);
    }
    const key = this.sourceKey(video);
    await this.storage.completeMultipartUpload(key, this.uploadId(video), req.parts);

    const head = await this.storage.head(key);
    const expectedSize = video.sourceSizeBytes !== null ? Number(video.sourceSizeBytes) : 0;
    if (!head || head.sizeBytes !== expectedSize) {
      await this.storage.delete(key);
      await this.videos.transition(video.id, 'failed', {error: 'Uploaded size did not match'});
      throw new ValidationError(
        `Uploaded ${head?.sizeBytes ?? 0} bytes, expected ${expectedSize}`,
      );
    }

    const uploaded = await this.videos.transition(video.id, 'uploaded', {
      uploadId: null,
      uploadedAt: new Date(),
    });
    if (!uploaded) throw new ConflictError('Upload was canceled');
    await this.videos.addEvent(video.id, 'upload', 'Upload complete');
    await this.options.onUploaded?.(uploaded);
    return uploaded;
  }

  async abort(userId: string, videoId: string): Promise<Video> {
    const video = await this.uploading(userId, videoId);
    await this.storage.abortMultipartUpload(this.sourceKey(video), this.uploadId(video));
    const canceled = await this.videos.transition(video.id, 'canceled', {uploadId: null});
    if (!canceled) throw new ConflictError('Upload already finished');
    await this.videos.addEvent(video.id, 'upload', 'Upload canceled');
    return canceled;
  }

  private async uploading(userId: string, videoId: string): Promise<Video> {
    const video = await this.videos.findForUser(videoId, userId);
    if (!video) throw new NotFoundError('Video not found');
    if (video.status !== 'uploading' || !video.uploadId) {
      throw new ConflictError(`Video is ${video.status}, not uploading`);
    }
    return video;
  }

  private session(video: Video): UploadSession {
    const size = video.sourceSizeBytes !== null ? Number(video.sourceSizeBytes) : 0;
    const {partSize, partCount} = planParts(size);
    return {uploadId: this.uploadId(video), partSize, partCount};
  }

  private sourceKey(video: Video): string {
    if (!video.sourceKey) throw new Error(`Video ${video.id} has no source key`);
    return video.sourceKey;
  }

  private uploadId(video: Video): string {
    if (!video.uploadId) throw new Error(`Video ${video.id} has no upload`);
    return video.uploadId;
  }
}
