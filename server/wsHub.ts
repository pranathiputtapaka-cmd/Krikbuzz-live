import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { getBallsSince, getMatch } from './db.ts';
import { pubsub, type HubEventPayload } from './pubsub.ts';

interface TrackedSocket {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  buffer: HubEventPayload[];
  isAlive: boolean;
}

/**
 * WebSocket Hub mounted at /ws?matchId=<id>&since=<seq>.
 *
 * Guarantees for reconnecting fans:
 * 1. While replaying missed balls from SQLite (`seq > since`), incoming live broadcasts
 *    are buffered per socket instead of interleaving out of order.
 * 2. Missed balls are flushed strictly ascending (`seq ASC`), updating `lastSentSeq`.
 * 3. Buffered live events with `seq > lastSentSeq` are drained in order before switching
 *    to direct live fan-out. Zero gaps, zero duplicates.
 */
export class MatchWebSocketHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<TrackedSocket>>();
  private unsubscribePubSub: (() => void) | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(server: Server) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req: IncomingMessage, socket, head) => {
      try {
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        if (url.pathname !== '/ws') {
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.handleConnection(ws, url);
        });
      } catch {
        socket.destroy();
      }
    });

    this.unsubscribePubSub = pubsub.subscribe((event) => {
      this.broadcast(event);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (!client.isAlive) {
            client.ws.terminate();
            room.delete(client);
            continue;
          }
          client.isAlive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 25_000);
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  private safeSend(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  private addClientToRoom(client: TrackedSocket): void {
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private removeClient(client: TrackedSocket): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }

  private handleConnection(ws: WebSocket, url: URL): void {
    const matchId = url.searchParams.get('matchId')?.trim() || 'demo';
    const sinceParam = url.searchParams.get('since');
    const parsedSince = sinceParam !== null ? Number.parseInt(sinceParam, 10) : null;
    const since = parsedSince !== null && Number.isFinite(parsedSince) && parsedSince >= 0 ? parsedSince : null;

    if (!getMatch(matchId)) {
      this.safeSend(ws, { type: 'error', message: `Match "${matchId}" not found` });
      ws.close(1008, 'Match not found');
      return;
    }

    const client: TrackedSocket = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: since ?? 0,
      buffer: [],
      isAlive: true,
    };

    this.addClientToRoom(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'ping') {
          this.safeSend(ws, { type: 'pong', ts: Date.now() });
        }
      } catch {
        // Ignore non-JSON client frames
      }
    });

    ws.on('close', () => {
      this.removeClient(client);
    });

    ws.on('error', () => {
      this.removeClient(client);
    });

    // Notify connection established
    this.safeSend(ws, {
      type: 'connected',
      matchId,
      since: since ?? 0,
      bus: pubsub.getMode(),
    });

    // Replay every missed ball strictly in ascending order when `since` is supplied
    if (since !== null) {
      const missed = getBallsSince(matchId, since);
      for (const ball of missed) {
        this.safeSend(ws, {
          type: 'ball',
          matchId,
          seq: ball.seq,
          replayed: true,
          ball,
        });
        if (ball.seq > client.lastSentSeq) {
          client.lastSentSeq = ball.seq;
        }
      }
    }

    // Drain any buffered live events arriving during replay without duplicating seqs
    client.buffer.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    for (const event of client.buffer) {
      if (event.type === 'ball' && typeof event.seq === 'number' && event.seq <= client.lastSentSeq) {
        continue;
      }
      this.safeSend(ws, event);
      if (event.type === 'ball' && typeof event.seq === 'number' && event.seq > client.lastSentSeq) {
        client.lastSentSeq = event.seq;
      }
    }
    client.buffer = [];
    client.replaying = false;
  }

  private broadcast(event: HubEventPayload): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) return;
    const serialized = JSON.stringify(event);
    for (const client of room) {
      if (client.replaying) {
        client.buffer.push(event);
        continue;
      }
      if (event.type === 'ball' && typeof event.seq === 'number') {
        if (event.seq <= client.lastSentSeq) continue;
        client.lastSentSeq = event.seq;
      }
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(serialized);
      }
    }
  }

  close(): void {
    if (this.unsubscribePubSub) {
      this.unsubscribePubSub();
      this.unsubscribePubSub = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.wss.close();
  }
}
