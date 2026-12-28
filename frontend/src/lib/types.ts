import {z} from 'zod';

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

export const signInSchema = z.object({
  email,
  password: z.string().min(1, {message: 'Enter your password'}),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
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

export const WEBHOOK_EVENT_NAMES = [
  'video.uploaded',
  'video.processing',
  'video.ready',
  'video.failed',
] as const;

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface VideoSummary {
  id: string;
  title: string;
  status: VideoStatusName;
  progress: number;
  error: string | null;
  sourceSizeBytes: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  createdAt: string;
  readyAt: string | null;
  playbackUrl: string | null;
  posterUrl: string | null;
}

export interface UploadSession {
  uploadId: string;
  partSize: number;
  partCount: number;
}

export interface CreateUploadResponse {
  video: VideoSummary;
  upload: UploadSession;
}

export interface SignPartsResponse {
  parts: {partNumber: number; url: string}[];
}

export interface UploadStatusResponse {
  upload: UploadSession;
  uploadedParts: {partNumber: number; etag: string}[];
}

export interface RenditionSummary {
  name: string;
  width: number;
  height: number;
  videoBitrateKbps: number;
  status: 'pending' | 'transcoding' | 'transcoded' | 'packaged' | 'failed';
  progress: number;
  sizeBytes: number | null;
  encodeMs: number | null;
}

export interface TimelineEvent {
  stage: string;
  message: string;
  createdAt: string;
}

export interface VideoDetail extends VideoSummary {
  fps: number | null;
  videoCodec: string | null;
  hasAudio: boolean | null;
  renditions: RenditionSummary[];
  previewsUrl: string | null;
  events: TimelineEvent[];
}

export interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CreatedApiKey extends ApiKeySummary {
  key: string;
}

export interface WebhookSummary {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  secretHint: string;
  createdAt: string;
}

export interface CreatedWebhook extends WebhookSummary {
  secret: string;
}

export interface WebhookDeliverySummary {
  id: string;
  event: string;
  videoId: string | null;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface LiveVideoMessage {
  videoId: string;
  status: string;
  progress: number;
  error: string | null;
  event?: {stage: string; message: string};
  at: string;
}
