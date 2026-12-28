# Klip

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js_16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express_5-222222?style=for-the-badge&logo=express&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=for-the-badge&logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)
![BullMQ](https://img.shields.io/badge/BullMQ-E11D48?style=for-the-badge&logo=bull&logoColor=white)
![FFmpeg](https://img.shields.io/badge/FFmpeg-007808?style=for-the-badge&logo=ffmpeg&logoColor=white)
![Cloudflare R2](https://img.shields.io/badge/Cloudflare_R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)
![hls.js](https://img.shields.io/badge/hls.js-0EA5E9?style=for-the-badge&logo=youtube&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-3E67B1?style=for-the-badge&logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)

Klip is a cloud-first video transcoding and adaptive HLS streaming platform built with Express 5, Prisma, BullMQ, FFmpeg, S3/Cloudflare R2, and Next.js 16. Browsers and API clients upload multi-gigabyte source files directly to object storage via presigned multipart URLs while five distributed workers probe, encode, thumbnail, package into fMP4 HLS, and emit HMAC-signed webhooks.

## Studio Preview

![Klip Studio Player Preview](docs/assets/image.png)

*Klip Video Inspector showcasing the custom `hls.js` player: hovering the scrub bar renders frame-accurate WebVTT sprite previews (`0:04`) alongside the adaptive bitrate quality selector (`Auto`, `720p`, `480p`, `360p`, `240p`), playback speed controls (`1x`), and live pipeline status.*

## Architecture Overview

![Klip Architecture](docs/assets/architecture-overview.svg)

---

## Features & Key Files

| Feature | Implementation Details | Key Files |
| :--- | :--- | :--- |
| **Resumable Multipart Upload** | Presigned 16 MiB S3/R2 parts, 4x browser concurrency, `localStorage` resume, `HeadObject` size verification | [upload-service.ts](backend/src/services/upload-service.ts), [uploader.ts](frontend/src/lib/upload/uploader.ts) |
| **Adaptive HLS Pipeline** | FFprobe rotation detection, no-upscale rendition ladder, aligned-GOP H.264/AAC, fMP4 HLS (`init.mp4` + `.m4s`) | [probe.ts](backend/src/workers/probe.ts), [transcode.ts](backend/src/workers/transcode.ts), [package.ts](backend/src/workers/package.ts) |
| **Thumbnails & Scrub Previews** | Representative `poster.jpg`, tiled `sprite.jpg`, and WebVTT `#xywh=` index | [thumbnail.ts](backend/src/workers/thumbnail.ts), [thumbnails.ts](backend/src/media/thumbnails.ts), [vtt.ts](frontend/src/lib/vtt.ts) |
| **Live Pipeline Updates** | Coalesced Redis Pub/Sub updates fanned out over Server-Sent Events (`GET /v1/live`) | [live.ts](backend/src/queues/live.ts), [use-live-videos.ts](frontend/src/lib/use-live-videos.ts) |
| **Signed SSRF-Safe Webhooks** | `Klip-Signature` HMAC-SHA256 headers, private IP / DNS rebinding guards, 8x exponential retries | [webhook-service.ts](backend/src/services/webhook-service.ts), [ssrf.ts](backend/src/lib/ssrf.ts), [signature.ts](backend/src/lib/signature.ts) |
| **Auth & API Keys** | `scrypt` password sessions (`klip_session` cookie) and SHA-256 `klip_` bearer tokens | [auth.ts](backend/src/middleware/auth.ts), [api-key-repository.ts](backend/src/db/repositories/api-key-repository.ts) |
| **Custom HLS Player** | `hls.js` adaptive player with quality switcher, playback speed (`0.5x`-`2x`), and VTT scrub previews | [video-player.tsx](frontend/src/components/player/video-player.tsx) |

---

## Documentation Index

- **[Project Requirements Document (PRD)](docs/PRD.md)**: Overview, goals, non-goals, user journeys, functional/non-functional requirements, risks, and acceptance criteria.
- **[Technical Design Document (TDD)](docs/TDD.md)**: Architecture, exact Prisma schema, storage layout, state machines, media pipeline parameters, env var reference, error taxonomy, security, and testing.
- **[API & Workflows Reference](docs/API_AND_WORKFLOWS.md)**: Complete REST API contracts, SSE protocol, resumable `curl` upload guide, webhook payload schemas, HMAC verification snippet, and frontend mechanics.

---

## Quickstart (Cloud-First Setup)

Klip requires PostgreSQL (e.g., Neon or Supabase), Redis (e.g., Upstash), S3-compatible object storage (e.g., Cloudflare R2 or MinIO), and `ffmpeg` / `ffprobe` on `PATH` (or configured via `FFMPEG_PATH` / `FFPROBE_PATH`).

### 1. Configure Cloudflare R2 CORS

Add this CORS policy to your R2 bucket so browser multipart `PUT` uploads and `hls.js` playback work cleanly:

```json
[
  {
    "AllowedOrigins": ["http://localhost:3000"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

### 2. Backend Setup

```bash
cd backend
cp .env.example .env
# Populate DATABASE_URL (Neon), REDIS_URL (Upstash rediss://), and S3_* (R2)

pnpm install
pnpm db:generate
pnpm db:migrate
```

Start the Express API and all 5 workers:

```bash
# Terminal 1: HTTP API (:4000)
pnpm dev

# Terminal 2: All 5 BullMQ workers via concurrently
pnpm dev:workers
```

### 3. Frontend Setup

```bash
cd frontend
cp .env.example .env
# NEXT_PUBLIC_API_URL=http://localhost:4000

pnpm install
pnpm dev
```

Open `http://localhost:3000`, create an account at `/sign-up`, and upload a video.

---

## Scripts Reference

### Backend (`backend/package.json`)

| Script | Command | Description |
| :--- | :--- | :--- |
| `dev` | `tsx watch --env-file-if-exists=.env src/index.ts` | Start Express API in watch mode |
| `dev:workers` | `concurrently ...` | Run all 5 workers (`probe`, `transcode`, `package`, `thumbnail`, `notify`) in parallel |
| `dev:probe` | `tsx watch ... src/workers/probe.ts` | Run probe worker only |
| `dev:transcode` | `tsx watch ... src/workers/transcode.ts` | Run transcode worker only |
| `dev:package` | `tsx watch ... src/workers/package.ts` | Run HLS package worker only |
| `dev:thumbnail` | `tsx watch ... src/workers/thumbnail.ts` | Run thumbnail/sprite worker only |
| `dev:notify` | `tsx watch ... src/workers/notify.ts` | Run webhook & stale-upload maintenance worker only |
| `build` | `tsc -p tsconfig.json` | Compile TypeScript to `dist/` |
| `start` | `node --env-file-if-exists=.env dist/index.js` | Run compiled API server |
| `start:probe` / `transcode` / `package` / `thumbnail` / `notify` | `node ... dist/workers/<name>.js` | Run compiled worker entrypoint |
| `db:generate` | `prisma generate` | Generate Prisma Client |
| `db:migrate` | `prisma migrate deploy` | Apply pending SQL migrations |
| `db:push` | `prisma db push` | Push schema directly (dev prototyping) |
| `typecheck` | `tsc -p tsconfig.json --noEmit` | Run strict TypeScript check |
| `test` | `vitest run` | Run backend unit test suites |

### Frontend (`frontend/package.json`)

| Script | Command | Description |
| :--- | :--- | :--- |
| `dev` | `next dev --port 3000` | Start Next.js 16 dev server |
| `build` | `next build` | Build production bundle |
| `start` | `next start --port 3000` | Start production server |
| `typecheck` | `tsc -p tsconfig.json --noEmit` | Run strict TypeScript check |
| `test` | `vitest run` | Run frontend unit tests |

---

## 1-Minute API Walkthrough

Create a `klip_` key on `/api-keys`, then inspect your library and health status:

```bash
# Check API + Postgres + R2 + Redis health
curl http://localhost:4000/health

# List your videos using Bearer API key auth
curl http://localhost:4000/v1/videos \
  -H "Authorization: Bearer klip_your_api_key_here"
```

See [API_AND_WORKFLOWS.md](docs/API_AND_WORKFLOWS.md) for the complete multipart upload and webhook verification walkthrough.
