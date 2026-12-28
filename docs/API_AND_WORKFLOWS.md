# Klip API Reference & Workflows

Base API URL in local development: `http://localhost:4000` (`PORT=4000`).
All JSON error responses share a uniform envelope (`backend/src/lib/errors.ts`):

```json
{
  "error": {
    "code": "validation_failed",
    "message": "Body must be JSON"
  }
}
```

---

## 1. Authentication Methods

Klip supports two authentication mechanisms implemented in `backend/src/middleware/auth.ts`:

1. **Browser Session Cookie (`klip_session`)**:
   - Issued by `POST /api/auth/sign-up` and `POST /api/auth/sign-in`.
   - Cookie attributes: `httpOnly: true`, `sameSite: 'lax'`, `path: '/'`, `maxAge: 2592000000` (30 days), `secure: true` when `NODE_ENV=production`.
   - Required by all endpoints marked **Session Only** (`/v1/api-keys`, `/v1/webhooks`, `/admin/queues`).

2. **Server-to-Server API Key (`Authorization: Bearer klip_...`)**:
   - Keys start with `klip_` followed by 40 URL-safe base64 characters.
   - Accepted by `/v1/me`, `/v1/videos/*`, and `/v1/live`.
   - Rejected with `401` (`Sign in to manage this`) if used on `/v1/api-keys` or `/v1/webhooks`.

---

## 2. Endpoint Reference

### Health & Observability

#### `GET /health`
Checks PostgreSQL (`SELECT 1`), S3/R2 (`HeadBucket`), and Redis (`getJobCounts` with `1000 ms` timeout).
- **Auth**: Public
- **Responses**: `200 OK` (`ok`) or `503 Service Unavailable` (`degraded`)
```json
{
  "status": "ok",
  "version": "1.0.0",
  "checks": {
    "database": "ok",
    "storage": "ok",
    "redis": "ok"
  }
}
```

#### `GET /metrics`
Exports Prometheus text format metrics from `prom-client`.
- **Auth**: Public unless `METRICS_TOKEN` is set, in which case `Authorization: Bearer <METRICS_TOKEN>` is required (`401` otherwise).

---

### Authentication (`/api/auth` & `/v1/me`)

#### `POST /api/auth/sign-up`
- **Auth**: Public
- **Body (`signUpSchema`)**:
  ```json
  {
    "name": "Alex Rivera",
    "email": "alex@example.com",
    "password": "minimum-8-chars"
  }
  ```
  - `name`: trimmed string, `1..100` chars
  - `email`: trimmed, lowercased valid email
  - `password`: `8..128` chars
- **Responses**: `201 Created` `{ "user": PublicUser }` + `Set-Cookie: klip_session=...`; `409 Conflict` if email exists; `400` on validation failure.

#### `POST /api/auth/sign-in`
- **Auth**: Public
- **Body (`signInSchema`)**: `{ "email": "...", "password": "..." }`
- **Responses**: `200 OK` `{ "user": PublicUser }` + `Set-Cookie: klip_session=...`; `401 Unauthorized` on bad credentials.

#### `POST /api/auth/sign-out`
- **Auth**: Optional cookie
- **Responses**: `204 No Content` (deletes session row if cookie present and clears `klip_session`).

#### `GET /api/auth/session`
- **Auth**: Optional cookie
- **Responses**: `200 OK` `{ "user": PublicUser | null }`.

#### `GET /v1/me`
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `200 OK`
```json
{
  "id": "uuid",
  "name": "Alex Rivera",
  "email": "alex@example.com",
  "createdAt": "2026-12-28T18:00:00.000Z"
}
```

---

### Videos & Multipart Uploads (`/v1/videos`)

Accepted `contentType` values (`ACCEPTED_VIDEO_TYPES`):
`video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska`, `video/x-msvideo`, `video/mpeg`.

#### `GET /v1/videos`
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `200 OK` `{ "videos": VideoSummary[] }` (up to 50 most recent videos for the user, including `posterUrl`).

#### `POST /v1/videos`
Creates a video record, initializes an S3/R2 multipart upload, and enforces `MAX_UPLOAD_BYTES`, `UPLOADS_PER_HOUR`, and `MAX_ACTIVE_VIDEOS`.
- **Auth**: Cookie or `klip_` Bearer key
- **Body (`createUploadSchema`)**:
  ```json
  {
    "title": "Product Launch Demo",
    "fileName": "demo.mp4",
    "contentType": "video/mp4",
    "sizeBytes": 52428800
  }
  ```
- **Responses**: `201 Created`
  ```json
  {
    "video": {
      "id": "uuid",
      "title": "Product Launch Demo",
      "status": "uploading",
      "progress": 0,
      "error": null,
      "sourceSizeBytes": 52428800,
      "durationMs": null,
      "width": null,
      "height": null,
      "createdAt": "2026-12-28T18:00:00.000Z",
      "readyAt": null,
      "playbackUrl": null,
      "posterUrl": null
    },
    "upload": {
      "uploadId": "s3-multipart-id",
      "partSize": 16777216,
      "partCount": 4
    }
  }
  ```
- **Errors**: `400 validation_failed`, `413 payload_too_large`, `429 rate_limited` (with `Retry-After` header).

#### `GET /v1/videos/:id`
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `200 OK` `VideoDetail` (extends `VideoSummary` with `fps`, `videoCodec`, `hasAudio`, `renditions[]`, `previewsUrl`, `events[]`); `404 not_found`.

#### `GET /v1/videos/:id/upload`
Returns the upload session geometry and parts already received by S3/R2 so interrupted uploads can resume.
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `200 OK`
  ```json
  {
    "upload": { "uploadId": "...", "partSize": 16777216, "partCount": 4 },
    "uploadedParts": [{ "partNumber": 1, "etag": "\"abc...\"" }]
  }
  ```
- **Errors**: `404 not_found`, `409 conflict` if status is not `uploading`.

#### `POST /v1/videos/:id/upload/parts`
Generates presigned S3/R2 `UploadPart` URLs (`expiresIn: 3600` seconds).
- **Auth**: Cookie or `klip_` Bearer key
- **Body (`signPartsSchema`)**: `{ "partNumbers": [1, 2, 3] }` (`1..100` part numbers per call, max `10,000`)
- **Responses**: `200 OK` `{ "parts": [{ "partNumber": 1, "url": "https://..." }] }`

#### `POST /v1/videos/:id/upload/complete`
Finalizes the S3/R2 multipart upload, validates assembled object size via `HeadObject`, transitions status to `uploaded`, enqueues `probe`, and emits `video.uploaded`.
- **Auth**: Cookie or `klip_` Bearer key
- **Body (`completeUploadSchema`)**:
  ```json
  {
    "parts": [
      { "partNumber": 1, "etag": "\"etag1\"" },
      { "partNumber": 2, "etag": "\"etag2\"" }
    ]
  }
  ```
- **Responses**: `200 OK` `VideoSummary` (`status: "uploaded"`); `400 validation_failed` if part count or final object byte size mismatches; `409 conflict` if canceled.

#### `POST /v1/videos/:id/cancel`
Cancels any in-flight video (`created`, `uploading`, `uploaded`, `probing`, `processing`), aborts active S3 multipart uploads, removes queued BullMQ jobs, signals active FFmpeg processes to abort, and deletes all S3 objects.
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `200 OK` `VideoSummary` (`status: "canceled"`); `409 conflict` if already in a final state.

#### `DELETE /v1/videos/:id`
Cancels if in-flight, deletes all S3/R2 prefixes (`sources/`, `work/`, `public/videos/`), and deletes the video and cascading DB records.
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `204 No Content`.

#### `DELETE /v1/videos/:id/upload`
Aborts an active `uploading` multipart upload and transitions the video to `canceled`.
- **Auth**: Cookie or `klip_` Bearer key
- **Responses**: `200 OK` `VideoSummary`.

---

### Live Updates (`/v1/live`)

#### `GET /v1/live`
Server-Sent Events stream of real-time video status, progress, and timeline events.
- **Auth**: Cookie or `klip_` Bearer key
- **Headers**: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Events**:
  - `event: ready` with `data: {}` on connect
  - `event: video` with `id: <seq>` and JSON payload:
    ```json
    {
      "videoId": "uuid",
      "status": "processing",
      "progress": 45,
      "error": null,
      "event": {
        "stage": "transcode",
        "message": "720p encoded in 4.2s, 3.1 MB (2.4× realtime)"
      },
      "at": "2026-12-28T18:01:12.000Z"
    }
    ```
  - `: ping` SSE comment every `15,000 ms` to keep proxies alive.

---

### API Keys (`/v1/api-keys`)

#### `GET /v1/api-keys`
- **Auth**: Session Only
- **Responses**: `200 OK` `{ "apiKeys": ApiKeySummary[] }`

#### `POST /v1/api-keys`
- **Auth**: Session Only
- **Body (`createApiKeySchema`)**: `{ "name": "Production Server" }` (`1..100` chars)
- **Responses**: `201 Created`
  ```json
  {
    "id": "uuid",
    "name": "Production Server",
    "prefix": "klip_AbCdEfGhI",
    "lastUsedAt": null,
    "createdAt": "2026-12-28T18:00:00.000Z",
    "key": "klip_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"
  }
  ```

#### `DELETE /v1/api-keys/:id`
- **Auth**: Session Only
- **Responses**: `204 No Content`; `404 not_found` if not owned or already revoked.

---

### Webhooks (`/v1/webhooks`)

Supported event names (`WEBHOOK_EVENT_NAMES`):
`video.uploaded`, `video.processing`, `video.ready`, `video.failed`.

#### `GET /v1/webhooks`
- **Auth**: Session Only
- **Responses**: `200 OK` `{ "webhooks": WebhookSummary[] }` (`secretHint` is `whsec_…XXXX`).

#### `POST /v1/webhooks`
- **Auth**: Session Only
- **Body (`createWebhookSchema`)**:
  ```json
  {
    "url": "https://api.example.com/webhooks/klip",
    "events": ["video.ready", "video.failed"]
  }
  ```
  - In `NODE_ENV=production`, `url` must begin with `https://` (`400 validation_failed` otherwise).
- **Responses**: `201 Created` `CreatedWebhook` (includes full `secret: "whsec_..."` shown once).

#### `PATCH /v1/webhooks/:id`
- **Auth**: Session Only
- **Body (`updateWebhookSchema`)**: optional `url`, `events`, `active` (`boolean`).
- **Responses**: `200 OK` `WebhookSummary`.

#### `DELETE /v1/webhooks/:id`
- **Auth**: Session Only
- **Responses**: `204 No Content`.

#### `GET /v1/webhooks/:id/deliveries`
- **Auth**: Session Only
- **Responses**: `200 OK` `{ "deliveries": WebhookDeliverySummary[] }` (last 50 deliveries ordered newest first).

#### `POST /v1/webhooks/:id/test`
- **Auth**: Session Only
- **Responses**: `202 Accepted` `WebhookDeliverySummary` (enqueues a `webhook.test` event with payload `{ "message": "Hello from Klip" }`).

---

### Queue Administration (`/admin/queues`)

#### `ALL /admin/queues/*`
Serves Bull Board for all 8 queues (`probe`, `transcode`, `package`, `thumbnail`, `notify`, `deliver`, `maintenance`, `dead`).
- **Auth**: Session Only + `req.user.email` listed in `ADMIN_EMAILS` (`404 not_found` for everyone else).

---

## 3. Resumable Multipart Upload Workflow

![Upload Flow](assets/upload-flow.svg)

### End-to-End `curl` Example (Server-Side Upload with `klip_` Key)

```bash
export KLIP_API="http://localhost:4000"
export KLIP_KEY="klip_your_api_key_here"
FILE="sample.mp4"
SIZE=$(wc -c < "$FILE" | tr -d ' ')

# 1. Create video & initiate S3/R2 multipart upload
CREATE_RES=$(curl -sS -X POST "$KLIP_API/v1/videos" \
  -H "Authorization: Bearer $KLIP_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"title\":\"Demo\",\"fileName\":\"sample.mp4\",\"contentType\":\"video/mp4\",\"sizeBytes\":$SIZE}")

VIDEO_ID=$(echo "$CREATE_RES" | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).video.id")

# 2. Request presigned UploadPart URL for part 1
SIGN_RES=$(curl -sS -X POST "$KLIP_API/v1/videos/$VIDEO_ID/upload/parts" \
  -H "Authorization: Bearer $KLIP_KEY" \
  -H "Content-Type: application/json" \
  -d '{"partNumbers":[1]}')

PART_URL=$(echo "$SIGN_RES" | node -pe "JSON.parse(require('fs').readFileSync(0,'utf8')).parts[0].url")

# 3. Upload file part directly to S3/R2 and capture ETag header
ETAG=$(curl -sS -D - -o /dev/null -X PUT "$PART_URL" --data-binary "@$FILE" \
  | grep -i '^etag:' | awk '{print $2}' | tr -d '\r')

# 4. Complete multipart upload and start transcoding
curl -sS -X POST "$KLIP_API/v1/videos/$VIDEO_ID/upload/complete" \
  -H "Authorization: Bearer $KLIP_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"parts\":[{\"partNumber\":1,\"etag\":$ETAG}]}"
```

---

## 4. Webhook Integration Guide

![Webhook Delivery Flow](assets/webhook-security-flow.svg)

### HTTP Headers Sent on Every Delivery
- `Content-Type: application/json`
- `User-Agent: Klip-Webhooks/1.0`
- `Klip-Signature: t=<unix_seconds>,v1=<hex_hmac_sha256>`
- `Klip-Event: <event_name>`
- `Klip-Delivery: <delivery_uuid>`

### Envelope & Payload Formats

All deliveries send a JSON envelope (`backend/src/services/webhook-service.ts`):
```json
{
  "id": "delivery-uuid",
  "type": "video.ready",
  "createdAt": "2026-12-28T18:02:10.000Z",
  "data": {}
}
```

- **For `video.uploaded`, `video.processing`, `video.ready`, `video.failed`**:
  ```json
  {
    "video": {
      "id": "video-uuid",
      "title": "Product Launch Demo",
      "status": "ready",
      "error": null,
      "durationMs": 12500,
      "width": 1280,
      "height": 720,
      "playbackUrl": "https://cdn.example.com/public/videos/video-uuid/master.m3u8",
      "posterUrl": "https://cdn.example.com/public/videos/video-uuid/poster.jpg",
      "createdAt": "2026-12-28T18:00:00.000Z",
      "readyAt": "2026-12-28T18:02:09.000Z"
    }
  }
  ```
- **For `webhook.test` (triggered by `POST /v1/webhooks/:id/test`)**:
  ```json
  {
    "message": "Hello from Klip"
  }
  ```

### Receiver Signature Verification (Node.js / TypeScript)

Matches `verifySignature()` in `backend/src/lib/signature.ts`:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyKlipSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string,
  toleranceSec = 300,
): boolean {
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((p) => p.split('=') as [string, string]),
  );
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSec) return false;

  const expectedHex = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const expected = Buffer.from(expectedHex, 'hex');
  const given = Buffer.from(parts.v1, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}
```

---

## 5. Frontend Architecture & Player Mechanics

### Next.js 16 App Router Pages (`frontend/src/app/`)
- `/` (`page.tsx`): Server redirect to `/dashboard` when `klip_session` cookie exists, otherwise `/sign-in`.
- `/sign-in`, `/sign-up` (`(auth)/`): Client forms validated with Zod (`signInSchema`, `signUpSchema`).
- `/dashboard` (`(app)/dashboard/page.tsx`): Horizontal KPI strip (`Total`, `Ready`, `Processing`, `Failed`) and live-updating recent videos list inside `StudioShell`.
- `/library` (`(app)/library/page.tsx`): Client-side title search, status filter tabs (`All`, `Ready`, `Processing`, `Failed`), and 16:9 media card grid with live SSE progress bars.
- `/upload` (`(app)/upload/page.tsx`): Drag-and-drop uploader (`uploader.ts` + `browser-io.ts`) storing `klip:upload:{name}:{size}:{lastModified}` in `localStorage`, uploading up to `4` parts concurrently with `4` exponential-backoff retries per part (capped at `30s`), Pause/Resume/Cancel controls, and live SSE ingest feed.
- `/videos/[id]` (`(app)/videos/[id]/page.tsx`): Custom `hls.js` player, copyable HLS master URL bar, cancel/delete controls, adaptive rendition ladder table, source specs card, and live timeline.
- `/webhooks` (`(app)/webhooks/page.tsx`): Endpoint registration, event pill toggles, one-time `whsec_` display, test pings, and 3-second auto-polling delivery log table.
- `/api-keys` (`(app)/api-keys/page.tsx`): `klip_` key creation, one-time secret display with `curl` snippet, and revocation.

### Custom Player & Scrub Preview Mechanics (`frontend/src/components/player/video-player.tsx`, `frontend/src/lib/vtt.ts`)
- Dynamically imports `hls.js` (`capLevelToPlayerSize: true`, `maxBufferLength: 30`), extracts sorted HLS variants on `MANIFEST_PARSED`, tracks active ABR switches on `LEVEL_SWITCHED`, and falls back to native `application/vnd.apple.mpegurl` on Safari.
- Fetches `previewsUrl` (`sprite.vtt`), parses cues via `parsePreviewVtt(text, base)` resolving `sprite.jpg` relative to the VTT URL, and looks up the active `#xywh=x,y,w,h` tile on pointer hover using `cueAt()` binary search.
- Supports Play/Pause, Mute + volume range input, `0.5x` to `2x` playback speed selector, `Auto` or fixed-resolution quality selector, and Fullscreen toggle.
