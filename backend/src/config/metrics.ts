import http from 'node:http';
import type {Worker} from 'bullmq';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';

export interface Metrics {
  registry: Registry;
  jobsTotal: Counter<'queue' | 'status'>;
  jobDuration: Histogram<'queue'>;
}

export function createMetrics(service: string): Metrics {
  const registry = new Registry();
  registry.setDefaultLabels({service});
  collectDefaultMetrics({register: registry});

  const jobsTotal = new Counter({
    name: 'klip_jobs_total',
    help: 'Total BullMQ jobs processed',
    labelNames: ['queue', 'status'],
    registers: [registry],
  });

  const jobDuration = new Histogram({
    name: 'klip_job_duration_seconds',
    help: 'BullMQ job duration in seconds',
    labelNames: ['queue'],
    buckets: [0.1, 0.5, 1, 5, 15, 30, 60, 300, 900],
    registers: [registry],
  });

  return {registry, jobsTotal, jobDuration};
}

export function createApiMetrics(
  metrics: Metrics,
  queueDepthProvider?: {counts(): Promise<Record<string, Record<string, number>>>},
  liveConnectionsProvider?: {readonly connections: number},
) {
  const requests = new Counter({
    name: 'klip_http_requests_total',
    help: 'Total HTTP requests',
    labelNames: ['method', 'route', 'status'],
    registers: [metrics.registry],
  });

  const duration = new Histogram({
    name: 'klip_http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route'],
    buckets: [0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [metrics.registry],
  });

  const uploads = new Counter({
    name: 'klip_uploads_total',
    help: 'Total video uploads by outcome',
    labelNames: ['outcome'],
    registers: [metrics.registry],
  });

  if (queueDepthProvider) {
    new Gauge({
      name: 'klip_queue_jobs',
      help: 'Number of jobs per queue and state',
      labelNames: ['queue', 'state'],
      registers: [metrics.registry],
      async collect() {
        const counts = await queueDepthProvider.counts().catch(() => ({}));
        for (const [queue, states] of Object.entries(counts)) {
          for (const [state, value] of Object.entries(states)) {
            this.set({queue, state}, value);
          }
        }
      },
    });
  }

  if (liveConnectionsProvider) {
    new Gauge({
      name: 'klip_live_sse_connections',
      help: 'Active SSE connections',
      registers: [metrics.registry],
      collect() {
        this.set(liveConnectionsProvider.connections);
      },
    });
  }

  return {requests, duration, uploads};
}

export function instrumentWorker<D, R>(worker: Worker<D, R>, metrics: Metrics): void {
  worker.on('completed', (job) => {
    metrics.jobsTotal.inc({queue: worker.name, status: 'completed'});
    if (job.finishedOn && job.processedOn) {
      metrics.jobDuration.observe({queue: worker.name}, (job.finishedOn - job.processedOn) / 1000);
    }
  });
  worker.on('failed', () => {
    metrics.jobsTotal.inc({queue: worker.name, status: 'failed'});
  });
}

export function startMetricsServer(
  port: number,
  registry: Registry,
  isHealthy: () => Promise<boolean>,
  onError?: (err: Error) => void,
): http.Server {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/health') {
      const ok = await isHealthy().catch(() => false);
      res.writeHead(ok ? 200 : 503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: ok ? 'ok' : 'degraded'}));
      return;
    }
    if (req.url === '/metrics') {
      res.writeHead(200, {'Content-Type': registry.contentType});
      res.end(await registry.metrics());
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on('error', (err) => onError?.(err));
  server.listen(port);
  return server;
}
