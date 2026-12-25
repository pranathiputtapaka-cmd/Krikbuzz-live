import { EventEmitter } from 'node:events';

export type HubEventPayload = {
  type:
    | 'ball'
    | 'commentary'
    | 'chat'
    | 'leaderboard'
    | 'innings_summary'
    | 'score_reset'
    | 'match_status';
  matchId: string;
  seq?: number;
  [key: string]: unknown;
};

/**
 * Pub/Sub abstraction for scaling the WebSocket hub across multiple Node instances (G1).
 *
 * Default: in-process EventEmitter (zero external dependency, sub-millisecond fan-out).
 * Multi-instance: if REDIS_URL is set and `redis` package is installed, publishes every
 * event to a Redis channel (`krikbuzz:events`) so all connected instances broadcast to
 * their local WebSocket clients.
 */
class MatchPubSub {
  private emitter = new EventEmitter();
  private mode: 'memory' | 'redis' = 'memory';
  private redisChannel = 'krikbuzz:events';
  private publisher: { publish: (channel: string, message: string) => Promise<unknown> } | null = null;

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  getMode(): 'memory' | 'redis' {
    return this.mode;
  }

  async initRedisIfConfigured(): Promise<void> {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) return;

    try {
      // Dynamic import so Redis remains optional in single-instance deployments
      const dynamicImport = new Function('mod', 'return import(mod)') as (
        mod: string,
      ) => Promise<{ createClient: (opts: { url: string }) => {
        connect: () => Promise<void>;
        duplicate: () => {
          connect: () => Promise<void>;
          subscribe: (channel: string, cb: (msg: string) => void) => Promise<void>;
        };
        publish: (channel: string, message: string) => Promise<unknown>;
      } }>;
      const redis = await dynamicImport('redis');
      const pub = redis.createClient({ url: redisUrl });
      const sub = pub.duplicate();
      await pub.connect();
      await sub.connect();
      await sub.subscribe(this.redisChannel, (raw) => {
        try {
          const parsed = JSON.parse(raw) as HubEventPayload;
          this.emitter.emit('event', parsed);
        } catch {
          // Ignore malformed pub/sub frames
        }
      });
      this.publisher = pub;
      this.mode = 'redis';
    } catch {
      this.mode = 'memory';
      this.publisher = null;
    }
  }

  publish(event: HubEventPayload): void {
    if (this.mode === 'redis' && this.publisher) {
      this.publisher.publish(this.redisChannel, JSON.stringify(event)).catch(() => {
        this.emitter.emit('event', event);
      });
      return;
    }
    this.emitter.emit('event', event);
  }

  subscribe(handler: (event: HubEventPayload) => void): () => void {
    this.emitter.on('event', handler);
    return () => {
      this.emitter.off('event', handler);
    };
  }
}

export const pubsub = new MatchPubSub();
