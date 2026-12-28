import {z} from 'zod';

import {ValidationError} from './errors.js';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({message: 'Enter a valid email address'}));

const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, {message: `Use at least ${PASSWORD_MIN_LENGTH} characters`})
  .max(PASSWORD_MAX_LENGTH, {message: `Use at most ${PASSWORD_MAX_LENGTH} characters`});

export const signUpSchema = z.object({
  name: z.string().trim().min(1, {message: 'Enter your name'}).max(100),
  email,
  password,
});
export type SignUpInput = z.infer<typeof signUpSchema>;

export const signInSchema = z.object({
  email,
  password: z.string().min(1, {message: 'Enter your password'}),
});
export type SignInInput = z.infer<typeof signInSchema>;

export const VIDEO_STATUSES = [
  'created',
  'uploading',
  'uploaded',
  'probing',
  'processing',
  'ready',
  'failed',
  'canceled',
] as const;
export type VideoStatusName = (typeof VIDEO_STATUSES)[number];

export const ACCEPTED_VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/mpeg': 'mpeg',
};

export const MIN_PART_SIZE = 5 * 1024 * 1024;
export const MAX_PARTS = 10_000;
export const DEFAULT_PART_SIZE = 16 * 1024 * 1024;

export function planParts(
  sizeBytes: number,
  preferred = DEFAULT_PART_SIZE,
): {partSize: number; partCount: number} {
  const mib = 1024 * 1024;
  const needed = Math.ceil(sizeBytes / MAX_PARTS);
  const partSize = Math.max(MIN_PART_SIZE, preferred, Math.ceil(needed / mib) * mib);
  return {partSize, partCount: Math.max(1, Math.ceil(sizeBytes / partSize))};
}

export const createUploadSchema = z.object({
  title: z.string().trim().min(1).max(200),
  fileName: z.string().min(1).max(255),
  contentType: z.string().refine((t) => t in ACCEPTED_VIDEO_TYPES, {
    message: `Unsupported video type. Accepted: ${Object.keys(ACCEPTED_VIDEO_TYPES).join(', ')}`,
  }),
  sizeBytes: z.number().int().positive(),
});
export type CreateUploadRequest = z.infer<typeof createUploadSchema>;

export const signPartsSchema = z.object({
  partNumbers: z.array(z.number().int().min(1).max(MAX_PARTS)).min(1).max(100),
});
export type SignPartsRequest = z.infer<typeof signPartsSchema>;

export const completeUploadSchema = z.object({
  parts: z
    .array(z.object({partNumber: z.number().int().min(1).max(MAX_PARTS), etag: z.string().min(1)}))
    .min(1)
    .max(MAX_PARTS),
});
export type CompleteUploadRequest = z.infer<typeof completeUploadSchema>;

export const WEBHOOK_EVENT_NAMES = [
  'video.uploaded',
  'video.processing',
  'video.ready',
  'video.failed',
] as const;

export const createWebhookSchema = z.object({
  url: z.url({protocol: /^https?$/}).max(2000),
  events: z.array(z.enum(WEBHOOK_EVENT_NAMES)).min(1),
});
export type CreateWebhookRequest = z.infer<typeof createWebhookSchema>;

export const updateWebhookSchema = z.object({
  url: z.url({protocol: /^https?$/}).max(2000).optional(),
  events: z.array(z.enum(WEBHOOK_EVENT_NAMES)).min(1).optional(),
  active: z.boolean().optional(),
});
export type UpdateWebhookRequest = z.infer<typeof updateWebhookSchema>;

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(100),
});

/** Validates `body` against a Zod schema, throwing `ValidationError` on failure. */
export function parseBody<T extends z.ZodType>(body: unknown, schema: T): z.infer<T> {
  if (body === undefined || body === null || typeof body !== 'object') {
    throw new ValidationError('Body must be JSON');
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ValidationError(
      issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid body',
    );
  }
  return result.data;
}
