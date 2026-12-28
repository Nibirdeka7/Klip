# Klip Technical Design Document (TDD)

## 1. Purpose & Scope

This Technical Design Document specifies the architecture, data model, HTTP API surface, BullMQ pipeline, FFmpeg media processing, security controls, configuration, and observability implementation for **Klip**. It serves as the engineering specification companion to [PRD.md](./PRD.md) and reflects the exact implementation inside `Klip/backend/` and `Klip/frontend/`.

---

## 2. Technology Stack

Verified against `backend/package.json` and `frontend/package.json`:

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Runtime & Language** | Node.js `>=22`, TypeScript `~5.8` / `5.9` (`NodeNext` ESM) | Native `node:crypto` (`scrypt`, `timingSafeEqual`), `node:stream/promises`, strict null/indexed checks (`noUncheckedIndexedAccess: true`), and native `--env-file-if-exists` support. |
| **HTTP Control Plane** | Express `^5.1.0`, `cors`, `cookie-parser` | Express 5 natively forwards rejected promises from `async` route handlers to the centralized error middleware without wrapper boilerplate. |
| **Database & ORM** | PostgreSQL + Prisma (`@prisma/client` `^6.19.0`) | Strongly typed schema, SQL migrations (`prisma migrate deploy`), `createManyAndReturn({ skipDuplicates: true })`, and raw SQL atomic progress updates. |
| **Queue & Cache** | Redis (`ioredis` `^6.0.0`) + BullMQ (`^6.7.6`) | Provides persistent job retries, `FlowProducer` parent-child DAGs, priority scheduling, job schedulers, fixed-window rate limiting, and Pub/Sub for SSE. |
| **Object Storage** | AWS SDK v3 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` `^3.1169.0`) | Unified S3-compatible provider (`S3StorageProvider`) supporting Cloudflare R2, AWS S3, and MinIO via configurable endpoint and `forcePathStyle`. |
| **Media Processing** | FFmpeg & FFprobe (`child_process.spawn` / `execFile`) | Direct binary execution with `pipe:1` progress parsing, `AbortSignal` kill support, and zero native C++ addon ABI coupling. |
| **Validation, Logging & Metrics** | Zod `^4.3.6`, Pino `^10.4.0`, `prom-client` `^15.1.3` | Runtime validation of env vars, job payloads, and HTTP bodies; structured JSON logs; Prometheus counters, gauges, and histograms. |
| **Admin Queue UI** | `@bull-board/api` + `@bull-board/express` `9.13.1` | Embedded queue inspection and job retry dashboard at `/admin/queues`. |
| **Frontend Framework** | Next.js `^16.1.0` (`16.5.3` Turbopack), React `^19.2.0` | App Router UI, `next/font/google` (`Geist`, `Geist_Mono`), Tailwind CSS v4 (`@tailwindcss/postcss`), `lucide-react`, and `hls.js` `^1.7.4`. |
| **Testing** | Vitest `^3.2.4` | Fast TypeScript-native unit tests across `backend/test/` and `frontend/src/`. |

### Design Rationale Callouts

> **Why Direct-to-R2/S3 Multipart Uploads over Proxying through Express?**
> Routing multi-gigabyte uploads through Node.js consumes server bandwidth, memory buffers, and event-loop capacity. By issuing presigned `UploadPart` URLs from `UploadService`, browsers transfer 16 MiB chunks directly to S3/R2 in parallel while the API only handles lightweight metadata calls and final `HeadObject` size verification.

> **Why 5 Separate BullMQ Worker Entrypoints over In-Process Encoding?**
> Probing (`probe.ts`), CPU-bound H.264 encoding (`transcode.ts`), muxing (`package.ts`), image/VTT generation (`thumbnail.ts`), and network-bound HTTP webhooks (`notify.ts`) have fundamentally different CPU, memory, and retry profiles. Separate entrypoints allow independent concurrency limits and independent scaling.

> **Why fMP4 HLS over Legacy MPEG-TS?**
> Fragmented MP4 (`-hls_segment_type fmp4`) aligns keyframes with 2-second segments (`init.mp4` + `seg_%05d.m4s`), produces cleaner byte boundaries, supports modern `EXT-X-VERSION:7` / `EXT-X-INDEPENDENT-SEGMENTS`, and works seamlessly across `hls.js` and Safari native playback.

> **Why Custom `scrypt` Sessions + `klip_` API Keys over Third-Party Auth SaaS?**
> Keeping `User`, `Session`, and `ApiKey` inside Prisma eliminates external auth dependencies, gives full control over `klip_session` cookies and `klip_` SHA-256 key verification, and keeps session lookup latency inside a single PostgreSQL join.

> **Why Managed Cloud Services (Neon, Upstash, R2) over Local Docker Stacks?**
> Removing Docker, Compose, and Kubernetes manifests keeps the repository strictly focused on application code (`backend/` and `frontend/`) while running identically against cloud Postgres, TLS Redis (`rediss://`), and Cloudflare R2.

---

## 3. High-Level Architecture

![System Architecture](assets/architecture-overview.svg)

```mermaid
flowchart TD
    Browser["Next.js 16 Studio (:3000)"] -->|REST + Cookie Auth| API["Express 5 API (:4000)"]
    APIClient["External Client (Bearer klip_...)"] -->|REST API| API
    API -->|SSE /v1/live| Browser
    Browser -->|Direct Presigned PUT Parts| R2["S3 / Cloudflare R2 + CDN"]
    R2 -->|Public HLS & Posters| Browser
    API -->|Prisma ORM| PG["PostgreSQL"]
    API -->|BullMQ + RateLimiter + LiveHub| Redis["Redis"]
    Redis -->|Jobs| Probe["probe-worker"]
    Redis -->|Flow Children| Transcode["transcode-worker"]
    Redis -->|Parallel Job| Thumb["thumbnail-worker"]
    Redis -->|Flow Parent| Package["package-worker"]
    Redis -->|Notify + Deliver + Maintenance| Notify["notify-worker"]
    Probe -->|Presigned Read| R2
    Transcode -->|Presigned Read / MP4 Write| R2
    Thumb -->|Poster / Sprite / VTT Write| R2
    Package -->|fMP4 HLS Segments & Master| R2
    Probe & Transcode & Thumb & Package & Notify -->|Prisma + LivePublisher| PG
    Notify -->|Signed HTTPS POST + SSRF Guard| Webhook["Webhook Receivers"]
```

### Core Architectural Principles
1. **Strict Layer Separation**: Express routes (`src/routes/`) only parse input, enforce auth, and delegate to services (`src/services/`) or repositories (`src/db/repositories/`).
2. **Data Plane vs. Control Plane Split**: Raw video bytes and public HLS segments never traverse Express; only presigned URLs and public CDN URLs are exchanged.
3. **State-Machine Guarded Transitions**: `VideoRepository.transition()` updates `status` conditionally (`WHERE id = ? AND status IN (...)`), preventing stale workers from overwriting `canceled` or `failed` states.
4. **Idempotent Jobs & Deliveries**: Deterministic BullMQ `jobId` formats and PostgreSQL unique constraints guarantee at-most-once logical execution under job retries.
5. **Best-Effort Live Telemetry**: `VideoRepository` fires `onChange` callbacks to `LivePublisher`, catching errors so Redis Pub/Sub hiccups never abort database writes.

---

## 4. Repository Structure

Exact directory layout verified on disk:

```text
Klip/
  README.md
  docs/
    PRD.md
    TDD.md
    API_AND_WORKFLOWS.md
    assets/
      architecture-overview.svg
      upload-flow.svg
      transcoding-pipeline.svg
      video-state-machine.svg
      webhook-security-flow.svg
  backend/
    .env.example
    package.json
    tsconfig.json
    vitest.config.ts
    prisma/
      schema.prisma
      migrations/
        migration_lock.toml
        20260101000000_init/
          migration.sql
    src/
      app.ts
      index.ts
      config/
        env.ts
        logger.ts
        metrics.ts
      db/
        prisma.ts
        video-state.ts
        repositories/
          api-key-repository.ts
          user-repository.ts
          video-repository.ts
          webhook-repository.ts
      lib/
        dto.ts
        errors.ts
        password.ts
        signature.ts
        ssrf.ts
        validation.ts
      media/
        encode.ts
        ffmpeg.ts
        hls.ts
        ladder.ts
        probe.ts
        thumbnails.ts
      middleware/
        auth.ts
        error-handler.ts
        rate-limiter.ts
      queues/
        connection.ts
        contracts.ts
        live.ts
        pipeline.ts
        rate-limit.ts
        worker.ts
      routes/
        admin.ts
        api-keys.ts
        auth.ts
        health.ts
        live.ts
        me.ts
        videos.ts
        webhooks.ts
      services/
        upload-service.ts
        video-lifecycle.ts
        webhook-service.ts
      storage/
        keys.ts
        s3-storage-provider.ts
        storage-provider.ts
      workers/
        notify.ts
        package.ts
        probe.ts
        runtime.ts
        thumbnail.ts
        transcode.ts
    test/
      media.test.ts
      security.test.ts
      validation.test.ts
  frontend/
    .env.example
    next.config.ts
    package.json
    postcss.config.mjs
    tsconfig.json
    vitest.config.ts
    src/
      app/
        globals.css
        icon.svg
        layout.tsx
        page.tsx
        (auth)/
          layout.tsx
          sign-in/page.tsx
          sign-up/page.tsx
        (app)/
          layout.tsx
          api-keys/page.tsx
          dashboard/page.tsx
          library/page.tsx
          upload/page.tsx
          videos/[id]/page.tsx
          webhooks/page.tsx
      components/
        logo.tsx
        app/
          status-badge.tsx
          studio-shell.tsx
        auth/
          auth-form.tsx
        player/
          video-player.tsx
        ui/
          button.tsx
          card.tsx
          input.tsx
          label.tsx
          skeleton.tsx
      lib/
        api.ts
        auth-client.ts
        cn.ts
        format.ts
        types.ts
        use-live-videos.ts
        vtt.test.ts
        vtt.ts
        upload/
          browser-io.ts
          uploader.ts
```

---

## 5. Data Model & Storage Layout

### Prisma Enums (`backend/prisma/schema.prisma`)

- `VideoStatus` (`@@map("video_status")`): `created`, `uploading`, `uploaded`, `probing`, `processing`, `ready`, `failed`, `canceled`
- `RenditionStatus` (`@@map("rendition_status")`): `pending`, `transcoding`, `transcoded`, `packaged`, `failed`
- `AssetKind` (`@@map("asset_kind")`): `poster`, `thumbnail`, `sprite`, `sprite_vtt`
- `WebhookDeliveryStatus` (`@@map("webhook_delivery_status")`): `pending`, `delivered`, `failed`

### Prisma Models, Relations, Constraints & Indexes

| Table (`Model`) | Primary Key | Key Columns | Relations & Cascade | Indexes & Unique Constraints |
| :--- | :--- | :--- | :--- | :--- |
| `users` (`User`) | `id` (UUID) | `name`, `email`, `passwordHash`, `createdAt`, `updatedAt` | Has many `sessions`, `apiKeys`, `videos`, `webhooks` | `@unique` on `email` |
| `sessions` (`Session`) | `id` (UUID) | `token`, `userId`, `expiresAt`, `ipAddress`, `userAgent`, `createdAt` | Belongs to `User` (`onDelete: Cascade`) | `@unique` on `token`, `@@index([userId])` |
| `api_keys` (`ApiKey`) | `id` (UUID) | `userId`, `name`, `prefix`, `hash`, `lastUsedAt`, `revokedAt`, `createdAt` | Belongs to `User` (`onDelete: Cascade`) | `@unique` on `hash`, `@@index([userId])` |
| `videos` (`Video`) | `id` (UUID) | `userId`, `title`, `status`, `progress`, `error`, `sourceKey`, `sourceSizeBytes` (`BigInt`), `sourceContentType`, `uploadId`, `durationMs`, `width`, `height`, `fps`, `videoCodec`, `audioCodec`, `hasAudio`, `createdAt`, `uploadedAt`, `readyAt` | Belongs to `User` (`Cascade`); has many `renditions`, `assets`, `events`, `webhookDeliveries` | `@@index([userId, createdAt])`, `@@index([status])` |
| `renditions` (`Rendition`) | `id` (UUID) | `videoId`, `name`, `width`, `height`, `videoBitrateKbps`, `audioBitrateKbps`, `status`, `progress`, `mp4Key`, `playlistKey`, `sizeBytes` (`BigInt`), `encodeMs`, `createdAt` | Belongs to `Video` (`onDelete: Cascade`) | `@@unique([videoId, name])` |
| `assets` (`Asset`) | `id` (UUID) | `videoId`, `kind`, `key`, `contentType`, `width`, `height`, `sizeBytes` (`BigInt`), `createdAt` | Belongs to `Video` (`onDelete: Cascade`) | `@unique` on `key`, `@@index([videoId])` |
| `video_events` (`VideoEvent`) | `id` (UUID) | `videoId`, `stage`, `message`, `createdAt` | Belongs to `Video` (`onDelete: Cascade`) | `@@index([videoId, createdAt])` |
| `webhooks` (`Webhook`) | `id` (UUID) | `userId`, `url`, `secret`, `events` (`String[]`), `active`, `createdAt` | Belongs to `User` (`Cascade`); has many `deliveries` | `@@index([userId])` |
| `webhook_deliveries` (`WebhookDelivery`) | `id` (UUID) | `webhookId`, `videoId`, `event`, `payload` (`Json`), `status`, `attempts`, `lastStatusCode`, `lastError`, `deliveredAt`, `createdAt` | Belongs to `Webhook` (`Cascade`) and optional `Video` (`SetNull`) | `@@unique([webhookId, videoId, event])`, `@@index([webhookId, createdAt])` |

### S3 / Cloudflare R2 Object Key Layout (`backend/src/storage/keys.ts`)

| Object Key Pattern | Visibility | `Content-Type` | `Cache-Control` Header | Lifecycle |
| :--- | :--- | :--- | :--- | :--- |
| `sources/{videoId}/original.{ext}` | Private | Source video MIME | Presigned PUT/GET only | Retained until video deleted or canceled |
| `work/{videoId}/{rendition}.mp4` | Private | `video/mp4` | `private, no-store` | Deleted after packaging unless `KEEP_RENDITION_MP4=true` |
| `public/videos/{videoId}/master.m3u8` | Public / CDN | `application/vnd.apple.mpegurl` | `public, max-age=60` | Served to `hls.js` / Safari |
| `public/videos/{videoId}/{rendition}/index.m3u8` | Public / CDN | `application/vnd.apple.mpegurl` | `public, max-age=60` | Variant playlist |
| `public/videos/{videoId}/{rendition}/init.mp4` | Public / CDN | `video/mp4` | `public, max-age=31536000, immutable` | fMP4 initialization segment |
| `public/videos/{videoId}/{rendition}/seg_%05d.m4s` | Public / CDN | `video/iso.segment` | `public, max-age=31536000, immutable` | fMP4 media segment |
| `public/videos/{videoId}/poster.jpg` | Public / CDN | `image/jpeg` | `public, max-age=31536000, immutable` | Representative poster frame |
| `public/videos/{videoId}/sprite.jpg` | Public / CDN | `image/jpeg` | `public, max-age=31536000, immutable` | Scrubbing sprite grid |
| `public/videos/{videoId}/sprite.vtt` | Public / CDN | `text/vtt` | `public, max-age=31536000, immutable` | WebVTT `#xywh=` index |

Note: `keys.thumbnail(videoId, index)` also defines `public/videos/{videoId}/thumbs/{index}.jpg` (zero-padded 4 digits) as an available helper in `keys.ts`. `S3StorageProvider.publicUrl(key)` enforces `key.startsWith('public/')` and resolves `${S3_PUBLIC_BASE_URL}/${key}`.

---

## 6. Backend API & Worker Surface

### Express HTTP Routes (`backend/src/app.ts`, `backend/src/routes/*`)

| Method | Path | Auth | Purpose | Source File |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Probes Postgres (`SELECT 1`), S3/R2 (`HeadBucket`), and Redis (`getJobCounts`) | `routes/health.ts` |
| `GET` | `/metrics` | Optional `METRICS_TOKEN` | Exports Prometheus metrics (`prom-client`) | `app.ts` |
| `POST` | `/api/auth/sign-up` | Public | Creates user (`scrypt`), creates 30d session, sets `klip_session` cookie | `routes/auth.ts` |
| `POST` | `/api/auth/sign-in` | Public | Verifies `scrypt` password, creates session, sets `klip_session` cookie | `routes/auth.ts` |
| `POST` | `/api/auth/sign-out` | Optional | Deletes session row from DB and clears `klip_session` cookie | `routes/auth.ts` |
| `GET` | `/api/auth/session` | Optional | Returns `{ user: PublicUser \| null }` | `routes/auth.ts` |
| `GET` | `/v1/me` | Cookie or `klip_` Key | Returns current `PublicUser` | `routes/me.ts` |
| `GET` | `/v1/videos` | Cookie or `klip_` Key | Lists up to 50 user videos ordered by `createdAt DESC` with poster URLs | `routes/videos.ts` |
| `POST` | `/v1/videos` | Cookie or `klip_` Key | Enforces limits, creates `Video` + S3 multipart upload, returns upload session | `routes/videos.ts` |
| `GET` | `/v1/videos/:id` | Cookie or `klip_` Key | Returns `VideoDetail` (renditions, `previewsUrl`, `events`) | `routes/videos.ts` |
| `GET` | `/v1/videos/:id/upload` | Cookie or `klip_` Key | Lists uploaded parts from S3/R2 for upload resumption | `routes/videos.ts` |
| `POST` | `/v1/videos/:id/upload/parts` | Cookie or `klip_` Key | Signs `1..100` part PUT URLs (TTL `3600s`) | `routes/videos.ts` |
| `POST` | `/v1/videos/:id/upload/complete` | Cookie or `klip_` Key | Completes multipart upload, verifies exact byte size, enqueues `probe` + `video.uploaded` | `routes/videos.ts` |
| `POST` | `/v1/videos/:id/cancel` | Cookie or `klip_` Key | Aborts in-flight upload/transcode, removes queued jobs, deletes S3 files | `routes/videos.ts` |
| `DELETE` | `/v1/videos/:id` | Cookie or `klip_` Key | Cancels if active, deletes S3 prefixes, deletes DB row | `routes/videos.ts` |
| `DELETE` | `/v1/videos/:id/upload` | Cookie or `klip_` Key | Aborts an active multipart upload and marks video `canceled` | `routes/videos.ts` |
| `GET` | `/v1/live` | Cookie or `klip_` Key | SSE stream (`event: ready`, `event: video`, `: ping` every `15s`) | `routes/live.ts` |
| `GET` | `/v1/api-keys` | Session Cookie Only | Lists active (non-revoked) API keys | `routes/api-keys.ts` |
| `POST` | `/v1/api-keys` | Session Cookie Only | Generates a new `klip_` API key (returns plaintext once) | `routes/api-keys.ts` |
| `DELETE` | `/v1/api-keys/:id` | Session Cookie Only | Sets `revokedAt` on the user's API key | `routes/api-keys.ts` |
| `GET` | `/v1/webhooks` | Session Cookie Only | Lists user webhook endpoints with `secretHint` (`whsec_...XXXX`) | `routes/webhooks.ts` |
| `POST` | `/v1/webhooks` | Session Cookie Only | Creates webhook with generated `whsec_` secret (HTTPS required in prod) | `routes/webhooks.ts` |
| `PATCH` | `/v1/webhooks/:id` | Session Cookie Only | Updates `url`, `events`, or `active` | `routes/webhooks.ts` |
| `DELETE` | `/v1/webhooks/:id` | Session Cookie Only | Deletes webhook endpoint | `routes/webhooks.ts` |
| `GET` | `/v1/webhooks/:id/deliveries` | Session Cookie Only | Lists last 50 delivery attempts | `routes/webhooks.ts` |
| `POST` | `/v1/webhooks/:id/test` | Session Cookie Only | Enqueues a `webhook.test` delivery job (`202`) | `routes/webhooks.ts` |
| `ALL` | `/admin/queues/*` | Session + `ADMIN_EMAILS` | Bull Board web dashboard (`404` for non-admin users) | `routes/admin.ts` |

### BullMQ Queues & Workers (`backend/src/queues/contracts.ts`, `backend/src/workers/*`)

| Queue | Worker Entrypoint | Concurrency Env (Default) | Input Job Data | Output / Next Stage |
| :--- | :--- | :--- | :--- | :--- |
| `probe` | `workers/probe.ts` | `PROBE_CONCURRENCY` (`4`) | `{ videoId }` | Writes media facts, creates `renditions`, starts `FlowProducer` (`transcode` -> `package`) + `thumbnail`, triggers `video.processing` |
| `transcode` | `workers/transcode.ts` | `TRANSCODE_CONCURRENCY` (`2`) | `{ videoId, renditionId, rendition, gopFrames }` | Encodes MP4 to `work/{videoId}/{name}.mp4`, updates `progress` (`5..85%`), unlocks parent `package` |
| `package` | `workers/package.ts` | `PACKAGE_CONCURRENCY` (`2`) | `{ videoId }` | Cuts fMP4 HLS segments, uploads `master.m3u8`, transitions to `ready` (`100%`), enqueues `video.ready`, cleans `work/` |
| `thumbnail` | `workers/thumbnail.ts` | `THUMBNAIL_CONCURRENCY` (`4`) | `{ videoId }` | Uploads `poster.jpg`, `sprite.jpg`, `sprite.vtt` and upserts `Asset` records |
| `notify` | `workers/notify.ts` | `NOTIFY_CONCURRENCY` (`8`) | `{ videoId, userId, event }` | Creates deduplicated `WebhookDelivery` rows and bulk-enqueues `deliver` jobs |
| `deliver` | `workers/notify.ts` | `NOTIFY_CONCURRENCY` (`8`) | `{ deliveryId }` | Runs SSRF check + signed HTTP POST (8 attempts, 10s exponential backoff) |
| `maintenance` | `workers/notify.ts` | `1` (scheduled every 15m) | `{ task: 'stale-uploads' }` | Aborts and cancels `uploading` videos older than 24 hours |
| `dead` | None (inspection only) | N/A | `{ queue, jobId, name, data, failedReason, attemptsMade, failedAt }` | Stores permanently failed jobs from `onFinalFailure` for inspection in Bull Board |

---

## 7. Video Lifecycle & Pipeline State Machines

![Video State Machine](assets/video-state-machine.svg)

```mermaid
stateDiagram-v2
    [*] --> created
    created --> uploading
    created --> uploaded
    uploading --> uploaded
    uploaded --> probing
    probing --> processing
    processing --> ready
    created --> failed
    uploading --> failed
    uploaded --> failed
    probing --> failed
    processing --> failed
    created --> canceled
    uploading --> canceled
    uploaded --> canceled
    probing --> canceled
    processing --> canceled
    ready --> [*]
    failed --> [*]
    canceled --> [*]
```

![Transcoding Pipeline](assets/transcoding-pipeline.svg)

### Allowed Transitions (`backend/src/db/video-state.ts`)
- `created` -> `uploading`, `uploaded`, `canceled`, `failed`
- `uploading` -> `uploaded`, `canceled`, `failed`
- `uploaded` -> `probing`, `canceled`, `failed`
- `probing` -> `processing`, `failed`, `canceled`
- `processing` -> `ready`, `failed`, `canceled`
- Final statuses (`FINAL_VIDEO_STATUSES`): `ready`, `failed`, `canceled` (no transitions allowed out).

### Rendition Lifecycle & Progress Formula
- `RenditionStatus`: `pending` -> `transcoding` -> `transcoded` -> `packaged` (or `failed`).
- Overall `video.progress` progression:
  - `1%` when `probe-worker` starts probing.
  - `5%` when `probe-worker` transitions to `processing`.
  - `5%` to `85%` computed atomically in PostgreSQL via `VideoRepository.refreshProgress()`:
    `GREATEST(progress, 5 + COALESCE(ROUND(AVG(progress) * 0.8), 0)::int)` while `status = 'processing'`.
  - `85%` to `95%` incrementally as `package-worker` packages each rendition (`85 + Math.floor((10 * (i + 1)) / renditions.length)`).
  - `100%` when `package-worker` writes `master.m3u8` and transitions to `ready`.

### Mid-Flight Cancellation, Deletion & Maintenance
- `cancelVideo()` (`backend/src/services/video-lifecycle.ts`): Aborts active S3 multipart uploads if `uploading`, transitions status to `canceled`, removes queued BullMQ jobs via `Pipeline.cancelVideo()`, and deletes all S3 prefixes (`sources/`, `work/`, `public/videos/`). Any currently executing `transcode` worker polls video status during its `2000 ms` progress interval and triggers `AbortController` to `SIGKILL` FFmpeg.
- `deleteVideo()`: Executes `cancelVideo()` if in-flight, deletes all S3 objects under the three prefixes, and cascades row deletion in PostgreSQL.
- `sweepStaleUploads()` (`backend/src/workers/notify.ts`): Scheduled via BullMQ `upsertJobScheduler` every `15 minutes`, aborting and canceling `uploading` videos older than `24 hours`.

---

## 8. Media Pipeline & Anti-Fragility Design

### 1. Probing & Validation (`backend/src/media/probe.ts`)
- `probe(input)` executes `ffprobe -v error -print_format json -show_format -show_streams` directly against a 15-minute presigned GET URL (`timeoutMs = 60_000`, `maxBuffer = 10 MiB`).
- Cover art streams (`disposition.attached_pic`) are ignored.
- Container rotation from `side_data_list[].rotation` or `tags.rotate` is normalized to `0 | 90 | 180 | 270`; for `90`/`270`, display `width` and `height` are swapped.
- Network-like stderr failures (`/Connection|timed out|Server returned 5|resolve/i`) throw retryable `ProbeError(..., false)`; missing video stream, non-positive duration, duration `> MAX_DURATION_MS`, or `min(width, height) < 64` throw `UnrecoverableError`.

### 2. Rendition Ladder (`backend/src/media/ladder.ts`)
Default 16:9 rungs (`DEFAULT_LADDER`, max `4` rungs selected):

| Rung (`short` px) | Base Video Bitrate | Audio Bitrate (when `hasAudio=true`) |
| :--- | :--- | :--- |
| `1080p` | `5000 kbps` | `128 kbps` |
| `720p` | `2800 kbps` | `128 kbps` |
| `480p` | `1400 kbps` | `96 kbps` |
| `360p` | `800 kbps` | `96 kbps` |
| `240p` | `400 kbps` | `64 kbps` |

Rules:
- Only rungs with `rung.short <= min(width, height)` are included (no upscaling); tiny videos below `240p` receive one rung at source short dimension (rounded to even pixels).
- Aspect ratio and portrait orientation are preserved (`even(s * aspect)`).
- Bitrate scales by pixel area ratio relative to 16:9, multiplied by `1.5` when `fps > 40`, and capped at `max(300, round(sourceBitrateKbps * 1.2))`.
- Keyframe interval: `gopFrames(fps, 2) = max(1, round(fps * 2))`.

### 3. H.264/AAC Encoding (`backend/src/media/encode.ts`)
`h264Args()` configures:
- HTTP reconnect flags for presigned URLs: `-reconnect 1 -reconnect_on_network_error 1 -reconnect_delay_max 10`
- Video filter: `scale={width}:{height}:flags=lanczos,setsar=1`
- Video codec: `-c:v libx264 -preset {TRANSCODE_PRESET} -profile:v high -pix_fmt yuv420p`
- Capped VBR: `-b:v {v}k -maxrate {round(v * 1.07)}k -bufsize {round(v * 1.5)}k`
- Aligned GOP: `-g {gopFrames} -keyint_min {gopFrames} -sc_threshold 0`
- Audio: `-map 0:a:0? -c:a aac -b:a {audioBitrateKbps}k -ac 2 -ar 48000` (or `-an` if silent)
- Progressive MP4 header: `-movflags +faststart`
- Progress parsed from `-progress pipe:1` (`out_time_us`, `speed`, `fps`).

### 4. fMP4 HLS Packaging (`backend/src/media/hls.ts`, `backend/src/workers/package.ts`)
- `hlsArgs()` normalizes directory paths (`outDir.replaceAll('\\', '/')`) so FFmpeg runs reliably on both Windows and Linux without backslash separator errors.
- Muxes without re-encoding (`-map 0 -c copy -f hls -hls_time {segmentSeconds} -hls_playlist_type vod -hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4 -hls_segment_filename {dir}/seg_%05d.m4s -hls_flags independent_segments {dir}/index.m3u8`).
- `measureBandwidth()` parses `index.m3u8` and stats every `.m4s` segment to calculate real `peak` (`BANDWIDTH`, clamping final segments to `>= 1s` duration) and `average` (`AVERAGE-BANDWIDTH`).
- `packageRendition()` probes the presigned MP4 URL (`probe(input)`) for `videoProfile`, `videoLevel`, and `fps`, formats RFC 6381 codecs via `avcCodec()`, uploads files concurrently (`mapLimit(..., 8)`), and writes `#EXT-X-VERSION:7` `master.m3u8` sorted descending by bandwidth.

### 5. Posters, Sprite Sheets & WebVTT (`backend/src/media/thumbnails.ts`)
- `posterTimeSec(durationMs)`: `max(0, min(duration - 0.1, max(1, duration * 0.1)))`.
- `posterArgs()`: `-vf thumbnail=30,scale='min(1280,iw)':-2 -frames:v 1 -q:v 3`.
- `planSprite()`: targets `maxTiles = 100`, `tileWidth = 160`, `columns = 10`, computing `interval = max(1, ceil(duration / maxTiles))` and even `tileHeight`. For videos longer than 10 minutes, `spriteArgs()` adds `-skip_frame nokey` for fast keyframe-only decoding.
- `spriteVtt()` writes `WEBVTT` cues pointing to `sprite.jpg#xywh=x,y,w,h`.

### 6. BullMQ FlowProducer, Retries, Priority & Redis TLS (`backend/src/queues/*`)
- Default job options (`DEFAULT_JOB_OPTIONS`): `attempts: 3`, `backoff: { type: 'exponential', delay: 5_000 }`, `removeOnComplete: { age: 86400, count: 1000 }`, `removeOnFail: { age: 604800 }`.
- Duration-based priority (`priorityFor(durationMs)`): `1 + min(20, floor(durationMs / 300_000))` so shorter clips schedule ahead of long videos.
- `FlowProducer` links `transcode` children to parent `package` with `failParentOnFailure: true`.
- `onFinalFailure()` copies permanently failed jobs into the `dead` queue (`dead-{queue}-{jobId}`).
- `redisConnection(url)` parses `redis://` and `rediss://` (enabling `tls: {}` for cloud providers like Upstash) and sets `maxRetriesPerRequest: null` for BullMQ workers (stripped on `RateLimiter`, `LivePublisher`, and `LiveHub` Redis clients so API requests fail fast instead of hanging).

---

## 9. Configuration Reference

### Backend Environment Variables (`backend/src/config/env.ts` & `backend/.env.example`)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` (enforces `secure` cookies and HTTPS webhooks in `production`) |
| `PORT` | No | `4000` | Express HTTP server port |
| `WEB_URL` | No | `http://localhost:3000` | Allowed CORS origin (`credentials: true`) |
| `DATABASE_URL` | No | `postgresql://postgres:postgres@localhost:5432/klip?schema=public` | PostgreSQL connection string for Prisma |
| `REDIS_URL` | No | `redis://localhost:6379` | Redis URL (`redis://` or `rediss://` with TLS) |
| `QUEUE_PREFIX` | No | `klip` | BullMQ, RateLimiter, and Live Pub/Sub key prefix |
| `S3_ENDPOINT` | No | `undefined` (`.env.example`: `http://localhost:9000`) | Internal S3/R2/MinIO endpoint |
| `S3_PRESIGN_ENDPOINT` | No | `undefined` (`.env.example`: `http://localhost:9000`) | Browser-facing endpoint used to sign `UploadPart` URLs |
| `S3_REGION` | No | `us-east-1` | Bucket region (`auto` for Cloudflare R2) |
| `S3_BUCKET` | No | `klip` | Target object storage bucket name |
| `S3_ACCESS_KEY_ID` | No | `minioadmin` | S3/R2 access key ID |
| `S3_SECRET_ACCESS_KEY` | No | `minioadmin` | S3/R2 secret access key |
| `S3_FORCE_PATH_STYLE` | No | `true` | Use path-style S3 URLs (`true` for MinIO, `false` for AWS S3/R2 virtual host) |
| `S3_PUBLIC_BASE_URL` | No | `http://localhost:9000/klip` | Public bucket/CDN base URL serving `public/videos/...` |
| `MAX_UPLOAD_BYTES` | No | `5368709120` (5 GiB) | Maximum allowed source file size |
| `UPLOADS_PER_HOUR` | No | `20` | Per-user hourly upload creation limit |
| `MAX_ACTIVE_VIDEOS` | No | `5` | Max concurrent `uploaded`/`probing`/`processing` videos per user |
| `MAX_DURATION_MS` | No | `3600000` (1 hour) | Max source video duration accepted by `probe-worker` |
| `FFMPEG_PATH` | No | `ffmpeg` | Path to FFmpeg binary |
| `FFPROBE_PATH` | No | `ffprobe` | Path to FFprobe binary |
| `TRANSCODE_PRESET` | No | `veryfast` | `libx264` encoding preset |
| `TRANSCODE_THREADS` | No | `0` | FFmpeg thread count (`0` = auto) |
| `TRANSCODE_TIMEOUT_MS` | No | `3600000` | Hard kill timeout per transcode job |
| `TRANSCODE_CONCURRENCY` | No | `2` | `transcode-worker` BullMQ concurrency |
| `PROBE_CONCURRENCY` | No | `4` | `probe-worker` BullMQ concurrency |
| `PACKAGE_CONCURRENCY` | No | `2` | `package-worker` BullMQ concurrency |
| `THUMBNAIL_CONCURRENCY` | No | `4` | `thumbnail-worker` BullMQ concurrency |
| `NOTIFY_CONCURRENCY` | No | `8` | `notify-worker` concurrency (`notify` and `deliver`) |
| `KEEP_RENDITION_MP4` | No | `false` | Keep `work/{videoId}/*.mp4` after HLS packaging when `true` |
| `HLS_SEGMENT_SECONDS` | No | `2` | Target HLS segment duration in seconds |
| `WORK_TMP_DIR` | No | `/tmp/klip` | Scratch folder for FFmpeg outputs |
| `WEBHOOK_ALLOW_PRIVATE` | No | `false` (`.env.example`: `true`) | Allow loopback/private webhook URLs in dev |
| `WEBHOOK_TIMEOUT_MS` | No | `10000` | Webhook HTTP request timeout in milliseconds |
| `METRICS_PORT` | No | `0` | Worker `/health` and `/metrics` HTTP port (`0` disables) |
| `METRICS_TOKEN` | No | `undefined` | Optional Bearer token protecting API `GET /metrics` |
| `ADMIN_EMAILS` | No | `""` (`.env.example`: `admin@example.com`) | Comma-separated emails allowed to access `/admin/queues` |

### Frontend Environment Variables (`frontend/.env.example`)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | No | `http://localhost:4000` | Base URL of the Express API |

### Cloud Setup Notes (Cloudflare R2 CORS, Neon, Upstash)
- **Cloudflare R2 Bucket CORS**: Direct browser `PUT` part uploads require `PUT` and `GET` origins plus exposed `ETag` header:
  ```json
  [
    {
      "AllowedOrigins": ["http://localhost:3000", "https://your-studio-domain.com"],
      "AllowedMethods": ["GET", "PUT", "HEAD"],
      "AllowedHeaders": ["*"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3600
    }
  ]
  ```
- **Neon / Managed PostgreSQL**: Supply the pooled connection string with `?sslmode=require` in `DATABASE_URL`. Run `pnpm db:migrate` (`prisma migrate deploy`) against the direct connection string when applying migrations.
- **Upstash Redis**: Use the `rediss://default:<password>@<host>:<port>` URL in `REDIS_URL`; `redisConnection()` automatically configures TLS.

---

## 10. Error Taxonomy

Mapped directly from `backend/src/lib/errors.ts`, `backend/src/middleware/error-handler.ts`, and worker `UnrecoverableError` usage:

| Error Class / Source | `error.code` | HTTP Status | Retryable? | Meaning & Handling |
| :--- | :--- | :--- | :--- | :--- |
| `ValidationError` | `validation_failed` | `400` | No (fix input) | Invalid JSON, Zod schema failure, part index out of range, part count mismatch, HTTP webhook in prod, or uploaded byte size mismatch. |
| `UnauthorizedError` | `unauthorized` | `401` | No (re-auth) | Missing/expired `klip_session` cookie, invalid/revoked `klip_` token, invalid login credentials, or API key used on session-only routes. |
| `ForbiddenError` | `forbidden` | `403` | No | Available base error class for forbidden operations (`errors.ts`). |
| `NotFoundError` | `not_found` | `404` | No | Missing resource, non-owner resource access, unmatched route, or non-admin access to `/admin/queues`. |
| `ConflictError` | `conflict` | `409` | Conditional | Duplicate email on sign-up, video not in `uploading` state, or race condition during status transition / cancel. |
| `PayloadTooLargeError` | `payload_too_large` | `413` | No | `sizeBytes > MAX_UPLOAD_BYTES`. |
| `TooManyRequestsError` | `rate_limited` | `429` | Yes (`Retry-After`) | Exceeded `UPLOADS_PER_HOUR` or `MAX_ACTIVE_VIDEOS`; sets `Retry-After` header. |
| Unhandled Error | `internal` | `500` | Yes | Unexpected exception logged via Pino; generic error body returned without stack leaks. |
| Worker `UnrecoverableError` | N/A | N/A | **No** | Invalid job payload, missing video/rendition, invalid media (`ProbeError.invalidMedia`), duration/resolution violations, canceled encode, corrupt codec stderr, disabled webhook, SSRF violation, or non-retryable 4xx webhook response. Moves to `dead` queue. |
| Worker Standard `Error` | N/A | N/A | **Yes** (BullMQ) | Transient storage/network/FFmpeg errors or `408`/`409`/`425`/`429`/`5xx`/timeout webhook responses. Retried up to 3x (`5s` backoff) for media jobs or 8x (`10s` backoff) for `deliver`. |

---

## 11. Security & Privacy Controls

1. **Password & Session Security**: `hashPassword()` generates a 16-byte random salt and derives a 64-byte `scrypt` hash (`salt:hex`). `verifyPassword()` compares digests with `crypto.timingSafeEqual`. Sessions use 32-byte `base64url` tokens stored in `sessions` with `httpOnly`, `sameSite: 'lax'`, `path: '/'`, and `secure: true` in production (`NODE_ENV === 'production'`).
2. **API Key Isolation**: `ApiKeyRepository` generates `klip_` + 30 random `base64url` bytes (240 bits), stores only `SHA-256(key)` and a 14-char display prefix (`klip_XXXXXXXXX`), and rejects `klip_` tokens on `/v1/api-keys` and `/v1/webhooks` via `requireSession`.
3. **Rate Limiting & Abuse Caps**: `RateLimiter` executes atomic `INCR` + `EXPIRE` in Redis (`{prefix}:ratelimit:uploads:{userId}:{window}`) capped by `UPLOADS_PER_HOUR`, plus DB `countActive()` capped by `MAX_ACTIVE_VIDEOS`.
4. **Webhook HMAC-SHA256 Signing**: `signPayload()` signs `${timestamp}.${body}` with the endpoint's `whsec_` secret and sends `Klip-Signature: t=<sec>,v1=<hex>`. Receivers validate with `verifySignature()` using constant-time comparison and a default `300s` replay tolerance.
5. **Dual-Phase SSRF Defense**: `assertPublicUrl()` and `guardedLookup()` reject IPv4 loopback (`127.0.0.0/8`), unspecified (`0.0.0.0/8`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local / cloud metadata (`169.254/16`), and IPv6 `::1`, `::`, `fc00::/7`, `fe80::/10`, and IPv4-mapped `::ffff:` equivalents unless `WEBHOOK_ALLOW_PRIVATE=true`. Redirects are never followed.
6. **Admin, Metrics & CORS**: `/admin/queues` verifies email membership in `ADMIN_EMAILS` (returning `404` otherwise). `/metrics` checks `METRICS_TOKEN` when set. CORS restricts origins to `WEB_URL` with `credentials: true`.

---

## 12. Observability, Operations & Testing Strategy

### Health & Prometheus Metrics (`backend/src/config/metrics.ts`, `backend/src/routes/health.ts`)
- `GET /health` returns `200` (`{ status: 'ok', version: '1.0.0', checks }`) when Postgres, S3/R2, and Redis all pass within timeout, or `503` (`degraded`) if any dependency is down.
- API `/metrics` and worker `METRICS_PORT` (`/health`, `/metrics`) expose:
  - Default Node.js process metrics (`collectDefaultMetrics`)
  - `klip_http_requests_total` (`method`, `route`, `status`)
  - `klip_http_request_duration_seconds` (`method`, `route`)
  - `klip_uploads_total` (`outcome`: `completed` | `rejected`)
  - `klip_queue_jobs` (`queue`, `state`)
  - `klip_live_sse_connections`
  - `klip_jobs_total` (`queue`, `status`: `completed` | `failed`)
  - `klip_job_duration_seconds` (`queue`)

### Structured Logging & Bull Board
- `createLogger(service)` outputs ISO-timestamped JSON logs via Pino (`silent` during `NODE_ENV=test`).
- Request middleware logs `{ method, path, route, status, ms }` for all routes except `/health` and `/metrics`.
- Bull Board at `/admin/queues` monitors all 8 queues (`probe`, `transcode`, `package`, `thumbnail`, `notify`, `deliver`, `maintenance`, `dead`).

### Test Suites (`Vitest`)

| Suite File | Coverage |
| :--- | :--- |
| `backend/test/media.test.ts` | `parseRate`, `parseProbe` (rotation swap, missing stream `ProbeError`), `planRenditions`, `gopFrames`, `h264Args`, `parseProgressBlock`, `avcCodec`, `buildMasterPlaylist`, `parseMediaPlaylist`, `posterTimeSec`, `planSprite`, `spriteVtt` |
| `backend/test/security.test.ts` | `signPayload` / `verifySignature` (tolerance & invalid secret), `isPrivateAddress`, `assertPublicUrl` (`allowPrivate` true/false), `hashPassword` / `verifyPassword` |
| `backend/test/validation.test.ts` | `planParts` (10,000 part S3 limit scaling), `createUploadSchema`, `canTransitionVideo`, `isFinalVideoStatus`, `allowedFrom` |
| `frontend/src/lib/vtt.test.ts` | `parsePreviewVtt` (relative URL resolution against `base` + `#xywh=` extraction) and `cueAt` binary search |
