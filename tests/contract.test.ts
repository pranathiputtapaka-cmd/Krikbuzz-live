import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function json(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function run() {
  // 1. Health check
  const health = await json('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');
  console.log('✓ GET /api/health');

  // 2. Auth signup + login
  const email = `contract_${Date.now()}@example.com`;
  const signup = await json('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'password123', name: 'Contract Fan' }),
  });
  assert.equal(signup.status, 201);
  assert.ok(signup.body.token);
  assert.equal(signup.body.user.role, 'fan');
  const fanToken = signup.body.token as string;
  console.log('✓ POST /api/auth/signup (assigns fan role)');

  const login = await json('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'password123' }),
  });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);
  console.log('✓ POST /api/auth/login');

  // 3. RBAC: fan MUST be forbidden from /simulate
  const forbidden = await json('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ action: 'ball' }),
  });
  assert.equal(forbidden.status, 403);
  console.log('✓ POST /api/matches/demo/simulate rejects fan (403)');

  // 4. Matches & balls replay endpoint
  const matches = await json('/api/matches');
  assert.equal(matches.status, 200);
  assert.ok(matches.body.matches.some((m: { id: string }) => m.id === 'demo'));
  const balls0 = await json('/api/matches/demo/balls?since=0');
  assert.equal(balls0.status, 200);
  assert.ok(balls0.body.balls.length > 0);
  const midSeq = Math.max(0, balls0.body.balls[balls0.body.balls.length - 1].seq - 5);
  const ballsSince = await json(`/api/matches/demo/balls?since=${midSeq}`);
  assert.equal(ballsSince.status, 200);
  assert.ok(ballsSince.body.balls.every((b: { seq: number }) => b.seq > midSeq));
  console.log('✓ GET /api/matches & /api/matches/demo/balls?since=<seq>');

  // 5. Prediction double-submission & leaderboard
  const demoDetail = await json('/api/matches/demo');
  const nextOver = demoDetail.body.scoreboard.nextOpenPredictionOver;
  const currentInn = demoDetail.body.scoreboard.currentInnings;
  if (nextOver <= demoDetail.body.match.oversLimit) {
    const p1 = await json('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: currentInn, over: nextOver, bucket: '6-10' }),
    });
    assert.equal(p1.status, 201);
    const p2 = await json('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: currentInn, over: nextOver, bucket: '11+' }),
    });
    assert.equal(p2.status, 409);
    console.log('✓ Predictions lock/dedupe (409 on double prediction)');
  }
  const lb = await json('/api/matches/demo/leaderboard');
  assert.equal(lb.status, 200);
  assert.ok(Array.isArray(lb.body.leaderboard));
  console.log('✓ GET /api/matches/demo/leaderboard');

  // 6. Chat moderation (422)
  const abusive = await json('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'you are trash and an idiot' }),
  });
  assert.equal(abusive.status, 422);
  console.log('✓ POST /api/matches/demo/chat blocks abuse (HTTP 422)');

  // 7. Reconnect replay via WebSocket
  const replayedSeqs: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${midSeq}`);
    const timer = setTimeout(() => {
      ws.close();
      resolve();
    }, 800);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball' && msg.replayed) replayedSeqs.push(msg.seq);
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  assert.ok(replayedSeqs.length >= 5);
  for (let i = 1; i < replayedSeqs.length; i++) {
    assert.ok(replayedSeqs[i] > replayedSeqs[i - 1], 'Replayed seq must be strictly ascending');
  }
  console.log(`✓ WS reconnect replay delivered ${replayedSeqs.length} missed balls in order`);

  // 8. 50 concurrent WebSocket fan-out latency check (<1s)
  const CLIENT_COUNT = 50;
  const lastSeq = balls0.body.balls[balls0.body.balls.length - 1].seq;
  const sockets: WebSocket[] = [];
  const arrivalTimes = new Map<number, number>();
  let firstSeqSeen: number | null = null;
  let firstTime = 0;

  await new Promise<void>((resolve, reject) => {
    let opened = 0;
    let timeout: NodeJS.Timeout;

    const cleanup = () => {
      clearTimeout(timeout);
      sockets.forEach((s) => s.close());
    };

    timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Only ${arrivalTimes.size}/${CLIENT_COUNT} clients received live ball in time`));
    }, 10_000);

    for (let i = 0; i < CLIENT_COUNT; i++) {
      const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${lastSeq}`);
      sockets.push(ws);
      ws.on('open', () => {
        opened += 1;
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball' && msg.seq > lastSeq) {
          if (firstSeqSeen === null) {
            firstSeqSeen = msg.seq;
            firstTime = Date.now();
          }
          if (msg.seq === firstSeqSeen && !arrivalTimes.has(i)) {
            arrivalTimes.set(i, Date.now());
            if (arrivalTimes.size === CLIENT_COUNT) {
              const maxSpread = Math.max(...arrivalTimes.values()) - firstTime;
              cleanup();
              console.log(
                `✓ 50-client WS fan-out delivered seq=${firstSeqSeen} to all ${opened} clients (spread: ${maxSpread}ms)`,
              );
              assert.ok(maxSpread < 1000, `Fan-out spread ${maxSpread}ms exceeded 1000ms`);
              resolve();
            }
          }
        }
      });
      ws.on('error', (err) => {
        cleanup();
        reject(err);
      });
    }
  });

  console.log('\nAll Krikbuzz Live contract & load checks passed!');
}

run().catch((err) => {
  console.error('Contract test failed:', err);
  process.exit(1);
});
