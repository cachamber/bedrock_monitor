'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DATA_FILE = path.join(DATA_DIR, 'player-data.json');
const BUILD_INDEX = path.join(ROOT_DIR, 'build', 'index.html');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function request(port, method, urlPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
              }
            : {}),
          ...extraHeaders,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON response (e.g. HTML)
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

async function waitForServer(port, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await request(port, 'GET', '/api/health');
      if (res.status === 200) {
        return;
      }
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server did not become ready on port ${port} within ${timeoutMs}ms`);
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 5000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function main() {
  const dataDirExisted = fs.existsSync(DATA_DIR);
  const dataFileExisted = fs.existsSync(DATA_FILE);
  const originalData = dataFileExisted ? fs.readFileSync(DATA_FILE) : null;

  const port = await getFreePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  try {
    await waitForServer(port);

    // 1. Health endpoint
    const health = await request(port, 'GET', '/api/health');
    assert.equal(health.status, 200, 'GET /api/health should return 200');
    assert.equal(health.json?.status, 'ok', 'Health status should be ok');
    assert.equal(typeof health.json?.uptime, 'number', 'Health uptime should be a number');
    console.log('PASS: GET /api/health');

    // 1b. Reverse proxy X-Forwarded-For handling (no express-rate-limit validation error)
    const proxied = await request(port, 'GET', '/api/health', undefined, {
      'X-Forwarded-For': '203.0.113.10',
    });
    assert.equal(proxied.status, 200, 'GET /api/health with X-Forwarded-For should return 200');
    assert.ok(!stderr.includes('ERR_ERL_'), `Unexpected express-rate-limit error:\n${stderr}`);
    console.log('PASS: X-Forwarded-For accepted without rate-limit ValidationError');

    // 2. Config endpoint
    const cfg = await request(port, 'GET', '/api/config');
    assert.equal(cfg.status, 200, 'GET /api/config should return 200');
    assert.equal(typeof cfg.json?.pollingInterval, 'number', 'Config should include pollingInterval');
    console.log('PASS: GET /api/config');

    // 3. Reject invalid events
    const badType = await request(port, 'POST', '/api/events', { type: 'NOT_A_REAL_EVENT' });
    assert.equal(badType.status, 400, 'Invalid event type should return 400');

    const missingPlayer = await request(port, 'POST', '/api/events', { type: 'PLAYER_CONNECTED' });
    assert.equal(missingPlayer.status, 400, 'Player event without playerName should return 400');
    console.log('PASS: POST /api/events validation');

    // 4. Player connect event & player-data lookup
    const testPlayer = `SmokeTestPlayer_${Date.now()}`;
    const connected = await request(port, 'POST', '/api/events', {
      type: 'PLAYER_CONNECTED',
      playerName: testPlayer,
      worldName: 'Test World',
      containerName: '/test-mc',
      playerXuid: '12345',
    });
    assert.equal(connected.status, 200, 'Valid PLAYER_CONNECTED should return 200');
    assert.equal(connected.json?.success, true, 'Event response should set success: true');

    const afterConnect = await request(port, 'GET', '/api/player-data');
    assert.equal(afterConnect.status, 200, 'GET /api/player-data should return 200');
    assert.ok(Array.isArray(afterConnect.json?.players), 'players should be an array');

    const playerOnline = afterConnect.json.players.find((p) => p.name === testPlayer);
    assert.ok(playerOnline, 'Connected player should appear in /api/player-data');
    assert.equal(playerOnline.status, 'online', 'Connected player should have status online');
    assert.equal(playerOnline.world, 'Test World', 'Player world should match');
    assert.equal(playerOnline.container, 'test-mc', 'Leading slash should be stripped from container');
    assert.equal(playerOnline.xuid, '12345', 'Player xuid should match');
    console.log('PASS: PLAYER_CONNECTED ingestion and /api/player-data');

    // 5. Player disconnect event
    const disconnected = await request(port, 'POST', '/api/events', {
      type: 'PLAYER_DISCONNECTED',
      playerName: testPlayer,
    });
    assert.equal(disconnected.status, 200, 'Valid PLAYER_DISCONNECTED should return 200');

    const afterDisconnect = await request(port, 'GET', '/api/player-data');
    const playerOffline = afterDisconnect.json.players.find((p) => p.name === testPlayer);
    assert.ok(playerOffline, 'Disconnected player should still appear in /api/player-data');
    assert.equal(playerOffline.status, 'disconnected', 'Disconnected player should have status disconnected');
    console.log('PASS: PLAYER_DISCONNECTED ingestion and /api/player-data');

    // 6. Non-player lifecycle events
    for (const type of ['SERVER_STARTED', 'BACKUP_COMPLETE', 'SERVER_STOPPED']) {
      const res = await request(port, 'POST', '/api/events', { type, worldName: 'Test World' });
      assert.equal(res.status, 200, `${type} should return 200`);
    }
    console.log('PASS: server lifecycle events');

    // 6b. Unknown API route returns JSON 404 instead of index.html
    const notFound = await request(port, 'GET', '/api/does-not-exist');
    assert.equal(notFound.status, 404, 'Unknown /api route should return 404');
    assert.ok(
      (notFound.headers['content-type'] || '').includes('application/json'),
      'Unknown /api route should return JSON'
    );
    assert.equal(notFound.json?.error, 'API endpoint not found');
    console.log('PASS: unknown /api route returns JSON 404');

    // 7. Static frontend serving (when built, or required in CI)
    if (fs.existsSync(BUILD_INDEX) || process.env.REQUIRE_BUILD === 'true') {
      assert.ok(fs.existsSync(BUILD_INDEX), 'build/index.html must exist when REQUIRE_BUILD=true');
      const rootPage = await request(port, 'GET', '/');
      assert.equal(rootPage.status, 200, 'GET / should return 200');
      assert.ok(rootPage.text.includes('id="root"'), 'GET / should serve React index.html');
      console.log('PASS: GET / serves built frontend');
    } else {
      console.log('SKIP: GET / static build check (run npm run build first)');
    }

    console.log('All smoke tests passed.');
  } catch (err) {
    if (stderr) {
      console.error('Server stderr:\n' + stderr);
    }
    throw err;
  } finally {
    await stopServer(child);

    // Restore original data directory state
    if (dataFileExisted && originalData !== null) {
      fs.writeFileSync(DATA_FILE, originalData);
    } else if (fs.existsSync(DATA_FILE)) {
      fs.unlinkSync(DATA_FILE);
    }
    if (!dataDirExisted && fs.existsSync(DATA_DIR)) {
      fs.rmSync(DATA_DIR, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
