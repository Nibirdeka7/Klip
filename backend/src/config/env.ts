import {z} from 'zod';

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined ? fallback : v === 'true' || v === '1'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_URL: z.string().url().default('http://localhost:3000'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://postgres:postgres@localhost:5432/klip?schema=public'),

  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  QUEUE_PREFIX: z.string().min(1).default('klip'),

  S3_ENDPOINT: z.string().optional(),
  S3_PRESIGN_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('klip'),
  S3_ACCESS_KEY_ID: z.string().min(1).default('minioadmin'),
  S3_SECRET_ACCESS_KEY: z.string().min(1).default('minioadmin'),
  S3_FORCE_PATH_STYLE: bool(true),
  S3_PUBLIC_BASE_URL: z.string().url().default('http://localhost:9000/klip'),

  MAX_UPLOAD_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 1024 * 1024 * 1024),
  UPLOADS_PER_HOUR: z.coerce.number().int().positive().default(20),
  MAX_ACTIVE_VIDEOS: z.coerce.number().int().positive().default(5),
  MAX_DURATION_MS: z.coerce.number().int().positive().default(3_600_000),

  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  TRANSCODE_PRESET: z.string().default('veryfast'),
  TRANSCODE_THREADS: z.coerce.number().int().nonnegative().default(0),
  TRANSCODE_TIMEOUT_MS: z.coerce.number().int().positive().default(3_600_000),
  TRANSCODE_CONCURRENCY: z.coerce.number().int().positive().default(2),
  PROBE_CONCURRENCY: z.coerce.number().int().positive().default(4),
  PACKAGE_CONCURRENCY: z.coerce.number().int().positive().default(2),
  THUMBNAIL_CONCURRENCY: z.coerce.number().int().positive().default(4),
  NOTIFY_CONCURRENCY: z.coerce.number().int().positive().default(8),
  KEEP_RENDITION_MP4: bool(false),
  HLS_SEGMENT_SECONDS: z.coerce.number().int().positive().default(2),
  WORK_TMP_DIR: z.string().default('/tmp/klip'),

  WEBHOOK_ALLOW_PRIVATE: bool(false),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  METRICS_PORT: z.coerce.number().int().nonnegative().default(0),
  METRICS_TOKEN: z.string().optional(),
  ADMIN_EMAILS: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
