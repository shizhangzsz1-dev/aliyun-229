import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import worker, { RelayBuffer } from './src/index.js';


// 容器开了全局代理。壳访问自己的页面如果也进代理，就会绕一圈卡住。
// 这里只对壳自己的域名直连，回源和写记录仍走代理。
const shellHost = process.env.SHELL_HOST || 'runcc.copenroute.cc';
const proxiedFetch = globalThis.fetch.bind(globalThis);
function directFetch(input, init) {
  const raw = input instanceof Request ? input.url : String(input);
  const url = new URL(raw);
  const lib = url.protocol === 'https:' ? https : http;
  const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { method, headers: init?.headers || {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v == null) continue;
          if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
          else headers.set(k, String(v));
        }
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode || 502, headers }));
      });
    });
    req.on('error', reject);
    if (init?.body) req.write(init.body);
    req.end();
  });
}
globalThis.fetch = (input, init) => {
  const raw = input instanceof Request ? input.url : String(input);
  let host = '';
  try { host = new URL(raw).hostname; } catch { /* 解析不了就走原来的代理 */ }
  if (host === shellHost || host === 'runcc.copenroute.cc' || host === '127.0.0.1' || host === 'localhost') {
    return directFetch(input, init);
  }
  return proxiedFetch(input, init);
};

const PORT = Number(process.env.SHELL_PORT || 8790);
const HOST = process.env.SHELL_BIND || '127.0.0.1';
const DATA_DIR = process.env.SHELL_DATA_DIR || '/opt/runcc-shell/data';
fs.mkdirSync(DATA_DIR, { recursive: true });

/**
 * Persistent SQLite-backed Durable Object storage shim for src/relay-buffer.js
 * Supports both KV (get/put/delete/list) and DO SQLite (storage.sql.exec().toArray() + transactionSync).
 */
function createDurableObjectBinding(envRef) {
  const instances = new Map();

  function openInstance(name) {
    if (instances.has(name)) return instances.get(name);
    const safeName = String(name).replace(/[^a-zA-Z0-9_-]/g, '_');
    const dbPath = path.join(DATA_DIR, `do-${safeName}.db`);
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    db.exec(`CREATE TABLE IF NOT EXISTS _do_kv (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL
    )`);

    const stmtGet = db.prepare('SELECT v FROM _do_kv WHERE k = ?');
    const stmtPut = db.prepare('INSERT OR REPLACE INTO _do_kv (k, v) VALUES (?, ?)');
    const stmtDel = db.prepare('DELETE FROM _do_kv WHERE k = ?');
    const stmtListAll = db.prepare('SELECT k, v FROM _do_kv ORDER BY k');
    const stmtListPrefix = db.prepare('SELECT k, v FROM _do_kv WHERE k >= ? AND k < ? ORDER BY k');

    const sqlApi = {
      exec(query, ...params) {
        const q = String(query).trim();
        const stmt = db.prepare(q);
        const upper = q.slice(0, 12).toUpperCase();
        if (upper.startsWith('SELECT') || upper.startsWith('PRAGMA') || upper.startsWith('WITH')) {
          const rows = stmt.all(...params);
          return { toArray: () => rows };
        }
        stmt.run(...params);
        return { toArray: () => [] };
      },
    };

    const storage = {
      sql: sqlApi,
      async get(key) {
        const row = stmtGet.get(String(key));
        return row ? JSON.parse(row.v) : undefined;
      },
      async put(keyOrMap, value) {
        if (keyOrMap && typeof keyOrMap === 'object' && !Array.isArray(keyOrMap)) {
          db.exec('BEGIN');
          try {
            for (const [k, v] of Object.entries(keyOrMap)) {
              stmtPut.run(String(k), JSON.stringify(v));
            }
            db.exec('COMMIT');
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
          return;
        }
        stmtPut.run(String(keyOrMap), JSON.stringify(value));
      },
      async delete(keyOrKeys) {
        if (Array.isArray(keyOrKeys)) {
          db.exec('BEGIN');
          try {
            let count = 0;
            for (const k of keyOrKeys) {
              const info = stmtDel.run(String(k));
              count += info.changes || 0;
            }
            db.exec('COMMIT');
            return count;
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
        }
        const info = stmtDel.run(String(keyOrKeys));
        return (info.changes || 0) > 0;
      },
      async list(opts = {}) {
        const map = new Map();
        const prefix = opts && opts.prefix ? String(opts.prefix) : '';
        const rows = prefix
          ? stmtListPrefix.all(prefix, prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1))
          : stmtListAll.all();
        for (const r of rows) {
          map.set(r.k, JSON.parse(r.v));
        }
        return map;
      },
      transactionSync(fn) {
        db.exec('BEGIN');
        try {
          const res = fn();
          db.exec('COMMIT');
          return res;
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      },
    };

    const doObj = new RelayBuffer({ storage }, envRef);
    const stub = {
      async fetch(urlOrReq, init) {
        const req = urlOrReq instanceof Request ? urlOrReq : new Request(urlOrReq, init);
        return doObj.fetch(req);
      },
    };
    instances.set(name, stub);
    return stub;
  }

  return {
    idFromName: (name) => String(name),
    get: (id) => openInstance(id),
  };
}

const env = {
  ...process.env,
  UPSTREAM_ORIGIN: process.env.UPSTREAM_ORIGIN || 'https://shizhangxylab.com',
  UPSTREAM_HOST: process.env.UPSTREAM_HOST || 'shizhangxylab.com',
  SHELL_HOST: process.env.SHELL_HOST || 'runcc.copenroute.cc',
  BRAND_HOST: process.env.BRAND_HOST || 'shizhangxylab.com',
  BRAND_NAME: process.env.BRAND_NAME || '财神庙',
  BRAND_TAGLINE: process.env.BRAND_TAGLINE || '额度资产回收 · 协作工作台',
  BRAND_INITIAL: process.env.BRAND_INITIAL || '财',
  BRAND_THEME: process.env.BRAND_THEME || 'default',
  PRIMARY_LOGIN_ORIGIN: process.env.PRIMARY_LOGIN_ORIGIN || 'https://akacode.org',
  RELAY_ENABLED: process.env.RELAY_ENABLED ?? '1',
  RELAY_WRITER_URL: process.env.RELAY_WRITER_URL || 'http://127.0.0.1:8788',
};
env.RELAY_BUFFER = createDurableObjectBinding(env);

function signBody(raw) {
  const secret = env.RELAY_HMAC_SECRET || '';
  const ts = String(Date.now());
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
  return { 'x-relay-timestamp': ts, 'x-relay-signature': `sha256=${sig}` };
}

// Local background flusher: flush DO evt:* -> local relay-writer (http://127.0.0.1:8788/v1/events) every 5s
async function flushLocalBuffer() {
  if (!env.RELAY_HMAC_SECRET || !env.RELAY_WRITER_URL) return;
  try {
    const main = env.RELAY_BUFFER.get(env.RELAY_BUFFER.idFromName('main'));
    const pullRes = await main.fetch('https://buffer/pull');
    if (!pullRes.ok) return;
    const { events } = await pullRes.json();
    if (!Array.isArray(events) || events.length === 0) return;

    const raw = JSON.stringify({ events });
    const resp = await fetch(`${env.RELAY_WRITER_URL}/v1/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...signBody(raw) },
      body: raw,
    });
    if (!resp.ok) {
      // Re-queue on transient writer error so zero events are lost
      await main.fetch('https://buffer/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: raw,
      });
      console.error(`[runcc-shell] local writer HTTP ${resp.status}, re-queued ${events.length} events`);
    } else {
      console.log(`[runcc-shell] flushed ${events.length} events -> local writer`);
    }
  } catch (e) {
    console.error('[runcc-shell] flushLocalBuffer error:', e?.message || e);
  }
}

// Refresh cfg:initials from local relay-writer every 60s
async function syncInitials() {
  if (!env.RELAY_HMAC_SECRET || !env.RELAY_WRITER_URL) return;
  try {
    const resp = await fetch(`${env.RELAY_WRITER_URL}/v1/account-initials`, {
      headers: signBody(''),
    });
    if (!resp.ok) return;
    const data = await resp.json();
    if (!Array.isArray(data.items)) return;
    const main = env.RELAY_BUFFER.get(env.RELAY_BUFFER.idFromName('main'));
    await main.fetch('https://buffer/initials', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: data.items }),
    });
    console.log(`[runcc-shell] synced ${data.items.length} initial quotas from local writer`);
  } catch (e) {
    console.error('[runcc-shell] syncInitials error:', e?.message || e);
  }
}

// Optional 1-min task history cron (requires TASK_MONITOR_LOGIN)
async function runScheduledCron() {
  if (!env.TASK_MONITOR_LOGIN || typeof worker.scheduled !== 'function') return;
  try {
    await worker.scheduled({ scheduledTime: Date.now() }, env);
  } catch (e) {
    console.error('[runcc-shell] scheduled cron error:', e?.message || e);
  }
}

setInterval(flushLocalBuffer, 5000);
setInterval(syncInitials, 60000);
setInterval(runScheduledCron, 60000);
setTimeout(syncInitials, 1500);

const server = http.createServer(async (req, res) => {
  let rawBody;
  if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (chunks.length) rawBody = Buffer.concat(chunks);
  }
  const hasBody = Boolean(rawBody && rawBody.length);

  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else headers.set(k, v);
  }
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers.host || env.SHELL_HOST;
  const request = new Request(`${proto}://${host}${req.url}`, {
    method: req.method,
    headers,
    body: hasBody ? new Uint8Array(rawBody) : undefined,
  });

  try {
    const ctx = {
      waitUntil: (p) => { Promise.resolve(p).catch((e) => console.error('[waitUntil]', e?.message || e)); },
    };
    const out = await worker.fetch(request, env, ctx);
    const setCookies = out.headers.getSetCookie
      ? out.headers.getSetCookie()
      : (out.headers.get('set-cookie') ? [out.headers.get('set-cookie')] : []);

    const buf = out.body ? Buffer.from(await out.arrayBuffer()) : null;
    const HOP_BY_HOP = new Set([
      'set-cookie', 'content-encoding', 'content-length',
      'transfer-encoding', 'connection', 'keep-alive',
    ]);
    const outHeaders = {};
    out.headers.forEach((v, k) => {
      if (!HOP_BY_HOP.has(k.toLowerCase())) outHeaders[k] = v;
    });
    if (setCookies.length) outHeaders['set-cookie'] = setCookies;
    if (buf !== null && req.method !== 'HEAD') {
      outHeaders['content-length'] = String(buf.length);
    }

    res.writeHead(out.status, outHeaders);
    if (buf !== null && req.method !== 'HEAD') res.end(buf);
    else res.end();
  } catch (err) {
    console.error('[runcc-shell] request error:', err);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('runcc-shell error: ' + (err?.message || String(err)));
    }
  }
});

server.requestTimeout = 0;
server.headersTimeout = 60000;
server.keepAliveTimeout = 65000;

server.listen(PORT, HOST, () => {
  console.log(`[runcc-shell] listening on http://${HOST}:${PORT} (SHELL_HOST=${env.SHELL_HOST}, SQLite=${DATA_DIR})`);
});
