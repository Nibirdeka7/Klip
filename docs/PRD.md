# Klip Project Requirements Document (PRD)

## 1. Overview

Klip is a decoupled, cloud-first video transcoding and adaptive HLS streaming platform. It provides a web studio (`frontend/`) and an HTTP control plane plus distributed worker pipeline (`backend/`) that accept multi-gigabyte video uploads directly into S3-compatible object storage (such as Cloudflare R2, AWS S3, or MinIO), transcode them into multi-bitrate fMP4 HLS renditions via FFmpeg, generate poster frames and scrub-preview sprite sheets, stream real-time progress over Server-Sent Events (SSE), and emit HMAC-signed webhook events.

The core problem Klip solves is offloading heavy media ingest and CPU-intensive video processing from the application API server. By separating the control plane (Express 5, Prisma/PostgreSQL, Redis/BullMQ) from the storage data plane (presigned multipart S3/R2 transfers and public CDN playback) and five horizontally scalable worker processes (`probe`, `transcode`, `package`, `thumbnail`, `notify`), the HTTP API stays responsive under concurrent upload and playback workloads without requiring local Docker orchestration in the repository.

---

## 2. Goals

1. **Direct-to-Storage Resumable Uploads**: Allow browsers and API clients to upload files up to `5 GiB` (`MAX_UPLOAD_BYTES`) directly to object storage using presigned S3 multipart URLs, with client-side part resumption across tab closes or network drops (`backend/src/services/upload-service.ts`, `frontend/src/lib/upload/uploader.ts`).
2. **Adaptive fMP4 HLS Streaming**: Automatically probe uploaded source files, compute an aspect-ratio-preserving rendition ladder up to `1080p` without upscaling, encode GOP-aligned H.264/AAC MP4s, and mux them into fMP4 HLS segments with a master playlist (`backend/src/media/`).
3. **Real-Time Pipeline Visibility**: Deliver sub-second status, progress percentage, and timeline milestone updates to connected clients using Redis Pub/Sub coalesced over SSE (`GET /v1/live`).
4. **Reliable, SSRF-Safe Webhooks**: Fan out lifecycle events (`video.uploaded`, `video.processing`, `video.ready`, `video.failed`) with HMAC-SHA256 `Klip-Signature` headers, private-IP/DNS-rebinding protection, and 8-attempt exponential backoff retries (`backend/src/services/webhook-service.ts`).
5. **Programmatic Server-to-Server Access**: Support `klip_` bearer API keys alongside browser cookie sessions so external applications can upload, inspect, cancel, and delete videos programmatically (`backend/src/middleware/auth.ts`).
6. **Cloud-First Simplicity**: Run cleanly on managed Postgres (Neon/Supabase), managed Redis (Upstash), and Cloudflare R2 or AWS S3 with zero container orchestration dependencies.

---

## 3. Non-Goals

- **Live Streaming Ingest**: Klip processes uploaded VOD assets (`video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`, `video/x-msvideo`, `video/mpeg`); it does not accept RTMP, SRT, or WebRTC live streams.
- **DRM / Content Encryption**: Outputs are unencrypted fMP4 HLS (`init.mp4` + `.m4s`) suitable for public or CDN-fronted playback; Widevine, FairPlay, and PlayReady DRM are out of scope.
- **Built-in Billing or Multi-Tenant Quotas UI**: Usage abuse is bounded by per-user hourly upload rate limits (`UPLOADS_PER_HOUR`) and concurrent active job caps (`MAX_ACTIVE_VIDEOS`), without Stripe billing or plan management.
- **Container / Infrastructure Manifests**: Dockerfiles, Docker Compose, Kubernetes YAML, Caddy, Prometheus server, and Grafana dashboards are explicitly excluded from this repository.

---

## 4. Target Users & Core User Journeys

Primary personas are **Application Developers** integrating video workflows via API keys and webhooks, **Studio Operators / Content Creators** uploading and inspecting videos through the Next.js UI, and **Platform Administrators** monitoring BullMQ queues via Bull Board.

| ID | Journey | Description |
| :--- | :--- | :--- |
| **UJ-1** | Account Registration & Session Auth | A user signs up at `/sign-up` or signs in at `/sign-in`. The backend hashes passwords with `crypto.scrypt` and sets an `httpOnly` `klip_session` cookie valid for 30 days. |
| **UJ-2** | Resumable Multipart Upload | A user drops a video on `/upload`. The browser fingerprints the file in `localStorage`, creates a multipart upload via `POST /v1/videos`, requests presigned URLs per 16 MiB part, uploads up to 4 parts concurrently directly to S3/R2, and resumes missing parts if interrupted. |
| **UJ-3** | Live Pipeline Monitoring | After `POST /v1/videos/:id/upload/complete`, the user watches real-time progress (`1%` probing, `5%` to `85%` transcoding, `85%` to `100%` packaging) and timeline events stream into `/upload`, `/library`, and `/videos/[id]` via `GET /v1/live`. |
| **UJ-4** | Adaptive HLS Playback & Scrubbing | Once `status` reaches `ready`, the user plays the video on `/videos/[id]` via `hls.js` (or native HLS on Safari), switches quality (`Auto` or fixed rungs) and playback speed (`0.5x` to `2x`), and hovers the scrub bar to preview frames from `sprite.vtt`. |
| **UJ-5** | Mid-Flight Cancellation & Deletion | On `/videos/[id]`, a user cancels an in-flight upload/transcode (`POST /v1/videos/:id/cancel`) to abort FFmpeg and delete queued jobs and objects, or permanently deletes a video (`DELETE /v1/videos/:id`). |
| **UJ-6** | Webhook Subscription & Inspection | On `/webhooks`, a session user registers an endpoint URL and event list, copies the one-time `whsec_` signing secret, sends a test event (`POST /v1/webhooks/:id/test`), and inspects attempt counts, HTTP status codes, and errors in the delivery log. |
| **UJ-7** | Programmatic API Key Workflow | On `/api-keys`, a session user creates a `klip_` token, copies it once, and calls `POST /v1/videos` and `GET /v1/videos/:id` from an external server with `Authorization: Bearer klip_...`. |
| **UJ-8** | Queue Operations & Dead-Letter Replay | An operator whose email is listed in `ADMIN_EMAILS` accesses `/admin/queues` (Bull Board) to inspect queue depths, active jobs, failed jobs, and dead-letter records across all 8 BullMQ queues. |

---

## 5. Functional Requirements

### Authentication, Sessions & `klip_` API Keys
- **FR-1**: Users must be able to register (`POST /api/auth/sign-up`), authenticate (`POST /api/auth/sign-in`), log out (`POST /api/auth/sign-out`), and fetch the current session (`GET /api/auth/session`, `GET /v1/me`) using `scrypt` password hashes and 30-day opaque session tokens stored in PostgreSQL (`backend/src/routes/auth.ts`, `backend/src/db/repositories/user-repository.ts`).
- **FR-2**: Authenticated session users must be able to create, list, and revoke API keys (`GET/POST /v1/api-keys`, `DELETE /v1/api-keys/:id`). Keys must use the `klip_` prefix, store only a SHA-256 hash and visible 14-character prefix in `api_keys`, and expose the plaintext secret only once at creation (`backend/src/db/repositories/api-key-repository.ts`).
- **FR-3**: Protected endpoints under `/v1/*` must accept either the `klip_session` cookie or `Authorization: Bearer klip_...`, while sensitive account management endpoints (`/v1/api-keys`, `/v1/webhooks`) must enforce browser session auth via `requireSession` (`backend/src/middleware/auth.ts`).

### Resumable Direct-to-S3/R2 Multipart Uploads
- **FR-4**: `POST /v1/videos` must validate accepted container MIME types (`ACCEPTED_VIDEO_TYPES`), enforce `MAX_UPLOAD_BYTES`, check per-user hourly upload rate limits (`UPLOADS_PER_HOUR`) and active video concurrency (`MAX_ACTIVE_VIDEOS`), compute S3-compliant part sizing (`16 MiB` default, `5 MiB` minimum, max `10,000` parts via `planParts`), initiate an S3 multipart upload, and transition the video to `uploading` (`backend/src/services/upload-service.ts`).
- **FR-5**: Clients must be able to query already-uploaded parts (`GET /v1/videos/:id/upload`), request presigned `UploadPart` URLs in batches of 1 to 100 (`POST /v1/videos/:id/upload/parts`), abort an active upload (`DELETE /v1/videos/:id/upload`), and finalize upload completion (`POST /v1/videos/:id/upload/complete`).
- **FR-6**: On upload completion, the backend must verify the assembled object size in storage via `HeadObject` against `sourceSizeBytes`. On mismatch, it must delete the stored object, mark the video `failed`, and return HTTP `400` (`validation_failed`).

### Media Probing & Adaptive Rendition Ladder
- **FR-7**: Upon upload completion, the API must enqueue an idempotent `probe` job (`probe-{videoId}`), record a `queue` event, and trigger a `video.uploaded` webhook notification (`backend/src/app.ts`).
- **FR-8**: `probe-worker` (`backend/src/workers/probe.ts`) must inspect the presigned source URL with `ffprobe`, normalize container rotation (`0`, `90`, `180`, `270`), reject missing video streams, zero/invalid durations, durations exceeding `MAX_DURATION_MS`, or minimum dimensions below `64px` with `UnrecoverableError`.
- **FR-9**: `probe-worker` must generate a rendition ladder (`planRenditions` in `backend/src/media/ladder.ts`) from `[1080p, 720p, 480p, 360p, 240p]` without upscaling, preserving orientation (portrait vs. landscape), scaling bitrate by pixel area and high-FPS factor (`1.5x` when `fps > 40`), capping bitrate at `1.2x` source bitrate (floor `300 kbps`), and limiting to at most `4` rungs.

### Video Transcoding, fMP4 HLS Packaging & Thumbnails/VTT
- **FR-10**: `probe-worker` must launch a BullMQ `FlowProducer` DAG where `package` is the parent job and each rendition is a parallel `transcode` child (`failParentOnFailure: true`), prioritized by video duration (`priorityFor` in `backend/src/queues/contracts.ts`), plus an independent parallel `thumbnail` job (`backend/src/queues/pipeline.ts`).
- **FR-11**: `transcode-worker` (`backend/src/workers/transcode.ts`) must encode each rendition to `libx264` (`high` profile, `yuv420p`, capped VBR, fixed GOP `gopFrames(fps, 2)`, `-sc_threshold 0`, `+faststart`) and optional stereo `48 kHz` AAC audio, write progress to Redis/Postgres every `2000 ms`, abort FFmpeg immediately if the video is canceled or failed, and upload to `work/{videoId}/{rendition}.mp4`.
- **FR-12**: `thumbnail-worker` (`backend/src/workers/thumbnail.ts`) must generate a representative `poster.jpg` (at `10%` duration, minimum `1s`, via `thumbnail=30`), a `160px`-wide tiled `sprite.jpg` (up to `100` tiles), and a WebVTT index `sprite.vtt` with `#xywh=` cues, storing metadata in `assets`.
- **FR-13**: `package-worker` (`backend/src/workers/package.ts`) must run once all `transcode` children finish, remux each MP4 (`-c copy`) into fMP4 HLS (`init.mp4`, `seg_%05d.m4s`, `index.m3u8`), measure real peak/average bitrates (`measureBandwidth`), upload playlists (`max-age=60`) and immutable segments (`max-age=31536000, immutable`), write `master.m3u8`, transition the video to `ready`, emit `video.ready`, and remove `work/{videoId}/` unless `KEEP_RENDITION_MP4=true`.

### Video Library, Playback & Lifecycle Control
- **FR-14**: Authenticated users must be able to list their videos (`GET /v1/videos`), inspect full details including renditions, assets, and timeline events (`GET /v1/videos/:id`), cancel in-flight videos (`POST /v1/videos/:id/cancel`), and delete videos along with all S3/R2 prefixes (`DELETE /v1/videos/:id`, `backend/src/services/video-lifecycle.ts`).
- **FR-15**: The frontend `/library` and `/videos/[id]` views must support instant client-side title search, status filtering, `hls.js` adaptive playback (with Safari native fallback), quality selection, `0.5x` to `2x` playback speed, and WebVTT sprite hover previews (`frontend/src/components/player/video-player.tsx`).

### Live Progress Streaming (SSE) & Event Timeline
- **FR-16**: `VideoRepository` writes must invoke `LivePublisher` (`backend/src/queues/live.ts`), coalescing bursts within `250 ms` per video without dropping timeline events, publishing to Redis channel `{prefix}:live:user:{userId}`, and fanning out via `LiveHub` over `GET /v1/live` with `15s` `: ping` heartbeats.

### Webhooks, HMAC Signing, Retries & Delivery Logs
- **FR-17**: Session users must be able to create, update, delete, test (`POST /v1/webhooks/:id/test`), and inspect deliveries (`GET /v1/webhooks/:id/deliveries`) on `/v1/webhooks` (`backend/src/routes/webhooks.ts`). In production (`NODE_ENV=production`), webhook URLs must use `https://`.
- **FR-18**: `notify-worker` (`backend/src/workers/notify.ts`) must fan out events deduplicated by `(webhookId, videoId, event)` and deliver each payload via `deliver` jobs (8 attempts, `10s` exponential backoff), signing requests with `Klip-Signature: t=<ts>,v1=<hmac>` and validating public IP addresses both before connect (`assertPublicUrl`) and during socket DNS lookup (`guardedLookup`).

### Queue Administration & Maintenance
- **FR-19**: `notify-worker` must schedule a `maintenance` repeatable job (`stale-uploads`) every `15 minutes` that aborts and cancels `uploading` videos older than `24 hours` (`sweepStaleUploads`).
- **FR-20**: Bull Board must be mounted at `/admin/queues` and return `404` (`not_found`) to any caller whose signed-in email is not in `ADMIN_EMAILS` (`backend/src/routes/admin.ts`).

---

## 6. Non-Functional Requirements

| Category | Requirement |
| :--- | :--- |
| **Security** | Passwords hashed with 16-byte random salt `scrypt` (64-byte derived key) verified via `timingSafeEqual`. API keys hashed with SHA-256 (`klip_` prefix). Webhooks verified against SSRF private IPv4/IPv6 ranges at DNS resolution and TCP connect time, with redirects disabled. |
| **Reliability** | Deterministic BullMQ job IDs (`probe-{id}`, `transcode-{id}-{name}`, `package-{id}`, `thumbnail-{id}`, `notify-{id}-{event}`, `deliver-{id}`) prevent duplicate work on retries. Atomic SQL `WHERE status IN (...)` transitions prevent race conditions across concurrent workers and user cancellations. |
| **Concurrency & Resource Safety** | Worker concurrency is independently tunable per stage (`PROBE_CONCURRENCY`, `TRANSCODE_CONCURRENCY`, `PACKAGE_CONCURRENCY`, `THUMBNAIL_CONCURRENCY`, `NOTIFY_CONCURRENCY`). `transcode-worker` sweeps orphaned `klip-transcode-*` temp directories older than 6 hours at startup and removes per-job temp directories in `finally` blocks. |
| **Storage & CDN Caching** | Private raw sources and intermediate MP4s reside under `sources/` and `work/` (presigned URLs only, `Cache-Control: private, no-store`). Public HLS segments, init MP4s, posters, and sprites use `public, max-age=31536000, immutable`; playlists use `public, max-age=60`. |
| **Performance** | Multi-part uploads stream directly from browser to S3/R2 in 4 concurrent 16 MiB parts, bypassing the Node.js API event loop. `ffprobe` and `ffmpeg` read sources via presigned HTTP GET URLs without downloading full originals before probing or encoding. |
| **Maintainability** | Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Zod schema validation at environment and request boundaries, repository/service separation, and unit test coverage via Vitest. |
| **Observability** | Structured JSON logs via `pino` with service labels and request timings. Prometheus metrics via `prom-client` on API `/metrics` (optional `METRICS_TOKEN` bearer auth) and optional worker `METRICS_PORT` (`/health`, `/metrics`). |

---

## 7. System Modules & Delivery Scope

1. **Control Plane (`backend/src/app.ts`, `routes/`, `services/`, `middleware/`)**: Express 5 HTTP server managing auth, rate limiting, multipart upload orchestration, video lifecycle actions, webhook CRUD, API keys, SSE live streaming, health checks, Prometheus metrics, and Bull Board admin UI.
2. **Persistence & Storage (`backend/prisma/`, `src/db/`, `src/storage/`)**: PostgreSQL schema managed via Prisma ORM with repository abstractions (`UserRepository`, `VideoRepository`, `WebhookRepository`, `ApiKeyRepository`) and `S3StorageProvider` supporting AWS S3, Cloudflare R2, and MinIO.
3. **Media & Queue Runtime (`backend/src/media/`, `src/queues/`, `src/workers/`)**: FFmpeg/FFprobe wrappers, rendition ladder planner, HLS packager, thumbnail/sprite/VTT builder, BullMQ `Pipeline` / `LivePublisher` / `LiveHub` / `RateLimiter`, and 5 independent worker entrypoints (`probe.ts`, `transcode.ts`, `package.ts`, `thumbnail.ts`, `notify.ts`).
4. **Web Studio (`frontend/src/`)**: Next.js 16 App Router UI with monochrome dark design system, session auth pages, KPI dashboard, searchable media library, resumable multipart uploader, custom `hls.js` player with WebVTT scrubbing, webhook delivery inspector, and API key console.

---

## 8. Risks & Constraints

| Risk / Constraint | Code-Level Mitigation |
| :--- | :--- |
| **FFmpeg CPU & Disk Saturation** | `transcode-worker` caps concurrent jobs via `TRANSCODE_CONCURRENCY` (default `2`), enforces `TRANSCODE_TIMEOUT_MS` (default `3600000 ms`), deletes temp directories in `finally`, and runs `sweepTempDirs()` on startup for folders older than 6 hours. |
| **Windows vs. Linux Path Separators in FFmpeg HLS Muxer** | FFmpeg's HLS segment/playlist path arguments reject unnormalized Windows backslashes in some muxer contexts. `hlsArgs()` (`backend/src/media/hls.ts`) and `packageRendition()` (`backend/src/workers/package.ts`) normalize `outDir.replaceAll('\\', '/')` and probe the presigned MP4 URL (`probe(input)`) rather than a local playlist path. |
| **Browser-to-R2/S3 Presigned PUT Failures** | AWS SDK v3 default request checksum headers break presigned browser PUTs on R2/MinIO. `S3StorageProvider` sets `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'`, and supports separate `S3_PRESIGN_ENDPOINT` for browser-facing URLs. |
| **SSRF via User-Submitted Webhook URLs** | `assertPublicUrl()` resolves hostnames before dialing and `guardedLookup()` checks resolved IPs at TCP socket connect time to block DNS rebinding into loopback, RFC1918, CGNAT, or cloud metadata (`169.254.169.254`) ranges unless `WEBHOOK_ALLOW_PRIVATE=true`. |
| **Orphaned Multipart Uploads** | Abandoned browser tabs leave `uploading` DB rows and incomplete S3 multipart parts. `notify-worker` runs `sweepStaleUploads` every 15 minutes to abort multipart uploads older than 24 hours and transition those rows to `canceled`. |
| **Duplicate Job Enqueueing or Double Webhook Delivery** | Deterministic BullMQ `jobId` keys prevent duplicate queue entries, and `webhook_deliveries` enforces `@@unique([webhookId, videoId, event])` with `skipDuplicates: true` so retried `notify` jobs cannot emit duplicate deliveries. |

---

## 9. Acceptance Criteria

- [ ] A user can register at `/sign-up`, receive an `httpOnly` `klip_session` cookie, and stay authenticated across reloads via `GET /api/auth/session`.
- [ ] Uploading a video via `/upload` executes direct-to-S3/R2 multipart `PUT`s, supports pausing and resuming from `localStorage` + `GET /v1/videos/:id/upload`, and triggers `probe` upon `POST /v1/videos/:id/upload/complete`.
- [ ] `probe-worker` extracts metadata, populates `renditions`, transitions status to `processing`, and enqueues the `FlowProducer` transcode/package DAG alongside the `thumbnail` job.
- [ ] `transcode-worker` reports incremental progress (`5%` to `85%`) visible in real time on `/videos/[id]` via `GET /v1/live` SSE without page refreshes.
- [ ] `package-worker` produces fMP4 HLS segments (`init.mp4`, `seg_%05d.m4s`), rendition playlists, and `master.m3u8`, marking the video `ready` (`100%`).
- [ ] The custom `hls.js` player on `/videos/[id]` plays `master.m3u8`, switches quality levels and playback speed, and renders `sprite.vtt` thumbnail previews when hovering the scrub bar.
- [ ] Canceling a `processing` video aborts running FFmpeg encodes on the next `2000 ms` progress tick, clears queued BullMQ jobs, and removes stored S3/R2 prefixes.
- [ ] Creating a webhook on `/webhooks` reveals a `whsec_` secret once, delivers signed `Klip-Signature` POSTs for subscribed events (and rejects private IPs when `WEBHOOK_ALLOW_PRIVATE=false`), and logs attempts in `webhook_deliveries`.
- [ ] Creating an API key on `/api-keys` reveals a `klip_` token once and authenticates `Authorization: Bearer klip_...` calls to `/v1/videos`.
- [ ] Backend unit tests (`19` tests in `backend/test/`) and frontend unit tests (`1` test in `frontend/src/lib/vtt.test.ts`), TypeScript typechecks, and production builds pass cleanly.
