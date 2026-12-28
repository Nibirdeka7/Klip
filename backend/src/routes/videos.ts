import {Router} from 'express';

import type {VideoRepository} from '../db/repositories/video-repository.js';
import {toVideoDetail, toVideoSummary} from '../lib/dto.js';
import {ConflictError, NotFoundError, UnauthorizedError} from '../lib/errors.js';
import {
  completeUploadSchema,
  createUploadSchema,
  parseBody,
  signPartsSchema,
} from '../lib/validation.js';
import {requireUser} from '../middleware/auth.js';
import type {Pipeline} from '../queues/pipeline.js';
import type {UploadService} from '../services/upload-service.js';
import {cancelVideo, deleteVideo} from '../services/video-lifecycle.js';
import type {StorageProvider} from '../storage/storage-provider.js';

export function videoRoutes(
  videos: VideoRepository,
  uploads: UploadService,
  storage: StorageProvider,
  pipeline: Pipeline,
): Router {
  const router = Router();
  const lifecycle = {videos, storage, pipeline};

  const getUserId = (req: Express.Request): string => {
    if (!req.user) throw new UnauthorizedError();
    return req.user.id;
  };

  const own = async (id: string, userId: string) => {
    const video = await videos.findForUser(id, userId);
    if (!video) throw new NotFoundError('Video not found');
    return video;
  };

  router.use(requireUser);

  router.get('/', async (req, res) => {
    const rows = await videos.listByUser(getUserId(req));
    const posters = await videos.posterKeys(rows.map((v) => v.id));
    res.json({videos: rows.map((v) => toVideoSummary(v, storage, posters.get(v.id)))});
  });

  router.post('/', async (req, res) => {
    const body = parseBody(req.body, createUploadSchema);
    const {video, upload} = await uploads.create(getUserId(req), body);
    res.status(201).json({video: toVideoSummary(video, storage), upload});
  });

  router.get('/:id', async (req, res) => {
    const video = await own(String(req.params.id), getUserId(req));
    const [renditions, assets, events] = await Promise.all([
      videos.listRenditions(video.id),
      videos.listAssets(video.id),
      videos.listEvents(video.id),
    ]);
    res.json(toVideoDetail(video, storage, renditions, assets, events));
  });

  router.get('/:id/upload', async (req, res) => {
    const status = await uploads.status(getUserId(req), String(req.params.id));
    res.json(status);
  });

  router.post('/:id/upload/parts', async (req, res) => {
    const {partNumbers} = parseBody(req.body, signPartsSchema);
    const result = await uploads.signParts(getUserId(req), String(req.params.id), partNumbers);
    res.json(result);
  });

  router.post('/:id/upload/complete', async (req, res) => {
    const body = parseBody(req.body, completeUploadSchema);
    const video = await uploads.complete(getUserId(req), String(req.params.id), body);
    res.json(toVideoSummary(video, storage));
  });

  router.post('/:id/cancel', async (req, res) => {
    const video = await own(String(req.params.id), getUserId(req));
    const canceled = await cancelVideo(lifecycle, video);
    if (!canceled) throw new ConflictError(`Video is already ${video.status}`);
    res.json(toVideoSummary(canceled, storage));
  });

  router.delete('/:id', async (req, res) => {
    const video = await own(String(req.params.id), getUserId(req));
    await deleteVideo(lifecycle, video);
    res.status(204).end();
  });

  router.delete('/:id/upload', async (req, res) => {
    const video = await uploads.abort(getUserId(req), String(req.params.id));
    res.json(toVideoSummary(video, storage));
  });

  return router;
}
