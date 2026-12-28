import {z} from 'zod';

export const QUEUES = {
  probe: 'probe',
  transcode: 'transcode',
  package: 'package',
  thumbnail: 'thumbnail',
  notify: 'notify',
  deliver: 'deliver',
  maintenance: 'maintenance',
  dead: 'dead',
} as const;
export type QueueName = keyof typeof QUEUES;
export const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];

export const renditionSpecSchema = z.object({
  name: z.string().regex(/^\d+p$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  videoBitrateKbps: z.number().int().positive(),
  audioBitrateKbps: z.number().int().nonnegative(),
});
export type RenditionSpec = z.infer<typeof renditionSpecSchema>;

export const WEBHOOK_EVENTS = [
  'video.uploaded',
  'video.processing',
  'video.ready',
  'video.failed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const jobSchemas = {
  probe: z.object({videoId: z.uuid()}),
  transcode: z.object({
    videoId: z.uuid(),
    renditionId: z.uuid(),
    rendition: renditionSpecSchema,
    gopFrames: z.number().int().positive(),
  }),
  package: z.object({videoId: z.uuid()}),
  thumbnail: z.object({videoId: z.uuid()}),
  notify: z.object({
    videoId: z.uuid(),
    userId: z.string().min(1),
    event: z.enum(WEBHOOK_EVENTS),
  }),
  deliver: z.object({deliveryId: z.uuid()}),
  maintenance: z.object({task: z.enum(['stale-uploads'])}),
  dead: z.object({
    queue: z.string(),
    jobId: z.string(),
    name: z.string(),
    data: z.unknown(),
    failedReason: z.string(),
    attemptsMade: z.number(),
    failedAt: z.string(),
  }),
} satisfies Record<QueueName, z.ZodType>;

export type JobData<Q extends QueueName> = z.infer<(typeof jobSchemas)[Q]>;

export interface ProbeResult {
  durationMs: number;
  renditions: string[];
}

export interface TranscodeResult {
  renditionId: string;
  name: string;
  mp4Key: string;
  sizeBytes: number;
  encodeMs: number;
}

export interface PackageResult {
  masterKey: string;
  renditions: string[];
}

export interface ThumbnailResult {
  posterKey: string;
  spriteKey: string | null;
}

export interface NotifyResult {
  deliveries: number;
}

export interface DeliverResult {
  statusCode: number;
  durationMs: number;
}

export interface JobResults {
  probe: ProbeResult;
  transcode: TranscodeResult;
  package: PackageResult;
  thumbnail: ThumbnailResult;
  notify: NotifyResult;
  deliver: DeliverResult;
  maintenance: {changed: number};
  dead: never;
}

export const jobIds = {
  probe: (videoId: string) => `probe-${videoId}`,
  transcode: (videoId: string, rendition: string) => `transcode-${videoId}-${rendition}`,
  package: (videoId: string) => `package-${videoId}`,
  thumbnail: (videoId: string) => `thumbnail-${videoId}`,
  notify: (videoId: string, event: WebhookEvent) => `notify-${videoId}-${event}`,
  deliver: (deliveryId: string) => `deliver-${deliveryId}`,
};

export function priorityFor(durationMs: number): number {
  return 1 + Math.min(20, Math.floor(durationMs / 300_000));
}
