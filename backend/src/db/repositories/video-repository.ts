import type {
  Asset,
  Prisma,
  PrismaClient,
  Rendition,
  Video,
  VideoEvent,
  VideoStatus,
} from '@prisma/client';

import {allowedFrom} from '../video-state.js';

export type VideoPatch = Partial<Omit<Prisma.VideoUncheckedCreateInput, 'id' | 'userId' | 'status' | 'createdAt'>>;
export type NewRendition = Prisma.RenditionUncheckedCreateInput;
export type NewAsset = Prisma.AssetUncheckedCreateInput;

export interface VideoChange {
  videoId: string;
  event?: {stage: string; message: string};
}

export interface VideoRepositoryOptions {
  onChange?: (change: VideoChange) => void;
}

export class VideoRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: VideoRepositoryOptions = {},
  ) {}

  private changed(change: VideoChange): void {
    try {
      this.options.onChange?.(change);
    } catch {
      // Live updates are best-effort; never fail a DB write.
    }
  }

  create(input: {userId: string; title: string} & VideoPatch): Promise<Video> {
    return this.prisma.video.create({data: input});
  }

  findById(id: string): Promise<Video | null> {
    return this.prisma.video.findUnique({where: {id}});
  }

  findForUser(id: string, userId: string): Promise<Video | null> {
    return this.prisma.video.findFirst({where: {id, userId}});
  }

  listByUser(userId: string, limit = 50, offset = 0): Promise<Video[]> {
    return this.prisma.video.findMany({
      where: {userId},
      orderBy: {createdAt: 'desc'},
      take: limit,
      skip: offset,
    });
  }

  listStaleUploads(before: Date, limit = 100): Promise<Video[]> {
    return this.prisma.video.findMany({
      where: {status: 'uploading', createdAt: {lt: before}},
      take: limit,
    });
  }

  countActive(userId: string): Promise<number> {
    return this.prisma.video.count({
      where: {
        userId,
        status: {in: ['uploaded', 'probing', 'processing']},
      },
    });
  }

  /**
   * Conditional transition: updates only if the video is currently in a
   * state that is allowed to move to `to`.
   */
  async transition(
    id: string,
    to: VideoStatus,
    patch: VideoPatch = {},
  ): Promise<Video | null> {
    const allowed = allowedFrom(to);
    if (allowed.length === 0) return null;

    const result = await this.prisma.video.updateMany({
      where: {id, status: {in: allowed}},
      data: {...patch, status: to},
    });
    if (result.count === 0) return null;

    const row = await this.findById(id);
    if (row) this.changed({videoId: id});
    return row;
  }

  async fail(id: string, error: string): Promise<Video | null> {
    const truncated = error.slice(0, 1000);
    const row = await this.transition(id, 'failed', {error: truncated});
    if (row) await this.addEvent(id, 'failed', truncated);
    return row;
  }

  async update(id: string, patch: VideoPatch): Promise<void> {
    await this.prisma.video.update({where: {id}, data: patch});
    this.changed({videoId: id});
  }

  async delete(id: string): Promise<void> {
    await this.prisma.video.delete({where: {id}});
  }

  // Renditions

  async createRenditions(rows: NewRendition[]): Promise<Rendition[]> {
    if (rows.length === 0) return [];
    return this.prisma.rendition.createManyAndReturn({
      data: rows,
      skipDuplicates: true,
    });
  }

  listRenditions(videoId: string): Promise<Rendition[]> {
    return this.prisma.rendition.findMany({
      where: {videoId},
      orderBy: {height: 'desc'},
    });
  }

  async refreshProgress(videoId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE videos SET progress = GREATEST(progress, 5 + (
        SELECT COALESCE(ROUND(AVG(progress) * 0.8), 0)::int FROM renditions WHERE video_id = ${videoId}
      ))
      WHERE id = ${videoId} AND status = 'processing'::video_status
    `;
    this.changed({videoId});
  }

  findRendition(id: string): Promise<Rendition | null> {
    return this.prisma.rendition.findUnique({where: {id}});
  }

  async updateRendition(id: string, patch: Prisma.RenditionUncheckedUpdateInput): Promise<void> {
    await this.prisma.rendition.update({where: {id}, data: patch});
  }

  // Assets

  async upsertAsset(asset: NewAsset): Promise<void> {
    await this.prisma.asset.upsert({
      where: {key: asset.key},
      create: asset,
      update: {
        contentType: asset.contentType,
        width: asset.width,
        height: asset.height,
        sizeBytes: asset.sizeBytes,
      },
    });
  }

  async posterKeys(videoIds: string[]): Promise<Map<string, string>> {
    if (videoIds.length === 0) return new Map();
    const rows = await this.prisma.asset.findMany({
      where: {videoId: {in: videoIds}, kind: 'poster'},
      select: {videoId: true, key: true},
    });
    return new Map(rows.map((r) => [r.videoId, r.key]));
  }

  listAssets(videoId: string): Promise<Asset[]> {
    return this.prisma.asset.findMany({where: {videoId}});
  }

  // Timeline

  async addEvent(videoId: string, stage: string, message: string): Promise<void> {
    await this.prisma.videoEvent.create({data: {videoId, stage, message}});
    this.changed({videoId, event: {stage, message}});
  }

  listEvents(videoId: string): Promise<VideoEvent[]> {
    return this.prisma.videoEvent.findMany({
      where: {videoId},
      orderBy: {createdAt: 'asc'},
    });
  }
}
