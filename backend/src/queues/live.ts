import {Redis} from 'ioredis';

import {redisConnection} from './connection.js';

export interface LiveVideoUpdate {
  videoId: string;
  status: string;
  progress: number;
  error: string | null;
  event?: {stage: string; message: string};
  at: string;
}

export interface LiveVideoState {
  userId: string;
  status: string;
  progress: number;
  error: string | null;
}

const channel = (prefix: string, userId: string) => `${prefix}:live:user:${userId}`;

function client(redisUrl: string, onError: (err: Error) => void): Redis {
  const options = {...(redisConnection(redisUrl) as Record<string, unknown>)};
  delete options.maxRetriesPerRequest;
  const redis = new Redis(options);
  redis.on('error', onError);
  return redis;
}

export interface LivePublisherOptions {
  redisUrl: string;
  prefix?: string;
  load: (videoId: string) => Promise<LiveVideoState | undefined>;
  throttleMs?: number;
  onError?: (err: Error) => void;
}

export class LivePublisher {
  private readonly redis: Redis;
  private readonly prefix: string;
  private readonly pending = new Map<
    string,
    {timer: NodeJS.Timeout; events: LiveVideoUpdate['event'][]}
  >();

  constructor(private readonly options: LivePublisherOptions) {
    this.prefix = options.prefix ?? 'klip';
    this.redis = client(
      options.redisUrl,
      options.onError ?? ((err) => console.error(`live publisher: ${err.message}`)),
    );
  }

  videoChanged = ({videoId, event}: {videoId: string; event?: LiveVideoUpdate['event']}): void => {
    const existing = this.pending.get(videoId);
    if (existing) {
      if (event) existing.events.push(event);
      return;
    }
    const entry = {
      events: event ? [event] : [],
      timer: setTimeout(() => void this.flush(videoId), this.options.throttleMs ?? 250),
    };
    this.pending.set(videoId, entry);
  };

  private async flush(videoId: string): Promise<void> {
    const entry = this.pending.get(videoId);
    this.pending.delete(videoId);
    try {
      const state = await this.options.load(videoId);
      if (!state) return;
      const base = {
        videoId,
        status: state.status,
        progress: state.progress,
        error: state.error,
        at: new Date().toISOString(),
      };
      const messages: LiveVideoUpdate[] =
        entry && entry.events.length > 0 ? entry.events.map((event) => ({...base, event})) : [base];
      const target = channel(this.prefix, state.userId);
      for (const m of messages) await this.redis.publish(target, JSON.stringify(m));
    } catch (err) {
      this.options.onError?.(err as Error);
    }
  }

  async close(): Promise<void> {
    const ids = [...this.pending.keys()];
    for (const id of ids) clearTimeout(this.pending.get(id)?.timer);
    await Promise.all(ids.map((id) => this.flush(id)));
    await this.redis.quit().catch(() => undefined);
  }
}

type Listener = (update: LiveVideoUpdate) => void;

export class LiveHub {
  private readonly redis: Redis;
  private readonly prefix: string;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor({
    redisUrl,
    prefix = 'klip',
    onError = (err: Error) => console.error(`live hub: ${err.message}`),
  }: {
    redisUrl: string;
    prefix?: string;
    onError?: (err: Error) => void;
  }) {
    this.prefix = prefix;
    this.redis = client(redisUrl, onError);
    this.redis.on('message', (ch: string, message: string) => {
      const userId = ch.slice(channel(this.prefix, '').length);
      const set = this.listeners.get(userId);
      if (!set) return;
      let update: LiveVideoUpdate;
      try {
        update = JSON.parse(message) as LiveVideoUpdate;
      } catch {
        return;
      }
      for (const listener of set) listener(update);
    });
  }

  async subscribe(userId: string, listener: Listener): Promise<() => Promise<void>> {
    let set = this.listeners.get(userId);
    if (!set) {
      set = new Set();
      this.listeners.set(userId, set);
      await this.redis.subscribe(channel(this.prefix, userId));
    }
    set.add(listener);
    return async () => {
      const current = this.listeners.get(userId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(userId);
        await this.redis.unsubscribe(channel(this.prefix, userId)).catch(() => undefined);
      }
    };
  }

  get connections(): number {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }

  async close(): Promise<void> {
    this.listeners.clear();
    await this.redis.quit().catch(() => undefined);
  }
}
