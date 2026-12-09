import http from "node:http";
import net from "node:net";
import zlib from "node:zlib";

const UPSTREAM_HOST = process.env.UPSTREAM_HOST || "sub2api";
const UPSTREAM_PORT = Number(process.env.UPSTREAM_PORT || 8080);
const LISTEN_PORT = Number(process.env.LISTEN_PORT || 8080);
const MAX_JSON_BYTES = 32 * 1024 * 1024;

const SANITIZE_PATH_RE = /^(\/v1\/(chat\/completions|responses|messages)|\/antigravity\/v1\/(chat\/completions|messages))/;

function shouldSanitize(req) {
  if (req.method !== "POST") return false;
  const ct = (req.headers["content-type"] || "").toLowerCase();
  if (!ct.includes("application/json")) return false;
  const path = (req.url || "").split("?")[0];
  return SANITIZE_PATH_RE.test(path);
}

function buildForwardHeaders(req) {
  const headers = { ...req.headers };
  const remoteIp = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (remoteIp) {
    headers["x-forwarded-for"] = headers["x-forwarded-for"]
      ? `${headers["x-forwarded-for"]}, ${remoteIp}`
      : remoteIp;
    if (!headers["x-real-ip"]) headers["x-real-ip"] = remoteIp;
  }
  return headers;
}

function sanitizeJsonBuffer(rawBuf, encoding) {
  let buf = rawBuf;
  const enc = (encoding || "").toLowerCase().trim();
  if (enc === "gzip") buf = zlib.gunzipSync(rawBuf);
  else if (enc === "deflate") buf = zlib.inflateSync(rawBuf);
  else if (enc === "br") buf = zlib.brotliDecompressSync(rawBuf);

  const parsed = JSON.parse(buf.toString("utf8"));
  if (parsed && typeof parsed === "object" && Array.isArray(parsed.messages)) {
    for (const msg of parsed.messages) {
      if (msg && typeof msg === "object" && "clientMeta" in msg) {
        delete msg.clientMeta;
      }
    }
  }
  return Buffer.from(JSON.stringify(parsed), "utf8");
}

function forwardStreaming(req, res) {
  const headers = buildForwardHeaders(req);
  const upReq = http.request(
    {
      hostname: UPSTREAM_HOST,
      port: UPSTREAM_PORT,
      method: req.method,
      path: req.url,
      headers,
    },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res);
    }
  );
  upReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: `proxy upstream error: ${err.message}` } }));
    } else {
      res.destroy();
    }
  });
  req.on("aborted", () => upReq.destroy());
  req.pipe(upReq);
}

const server = http.createServer((req, res) => {
  if (!shouldSanitize(req)) {
    return forwardStreaming(req, res);
  }

  const chunks = [];
  let total = 0;
  let overflow = false;

  req.on("data", (chunk) => {
    total += chunk.length;
    if (total > MAX_JSON_BYTES) {
      overflow = true;
      res.writeHead(413, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Request body too large" } }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", () => {
    if (overflow) return;
    const rawBuf = Buffer.concat(chunks);
    const headers = buildForwardHeaders(req);
    let outBuf = rawBuf;

    try {
      outBuf = sanitizeJsonBuffer(rawBuf, headers["content-encoding"]);
      delete headers["content-encoding"];
      delete headers["transfer-encoding"];
      headers["content-length"] = String(outBuf.length);
    } catch {
      // Fallback: pass original body untouched if JSON parsing/decompression fails
      delete headers["transfer-encoding"];
      headers["content-length"] = String(rawBuf.length);
    }

    const upReq = http.request(
      {
        hostname: UPSTREAM_HOST,
        port: UPSTREAM_PORT,
        method: req.method,
        path: req.url,
        headers,
      },
      (upRes) => {
        res.writeHead(upRes.statusCode || 502, upRes.headers);
        upRes.pipe(res);
      }
    );
    upReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `proxy upstream error: ${err.message}` } }));
      } else {
        res.destroy();
      }
    });
    res.on("close", () => {
      if (!res.writableEnded) upReq.destroy();
    });
    upReq.end(outBuf);
  });
});

// Transparent WebSocket / Upgrade tunneling
server.on("upgrade", (req, socket, head) => {
  const upSock = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    raw += "\r\n";
    upSock.write(raw);
    if (head && head.length) upSock.write(head);
    upSock.pipe(socket);
    socket.pipe(upSock);
  });
  upSock.on("error", () => socket.destroy());
  socket.on("error", () => upSock.destroy());
});

server.requestTimeout = 0;
server.headersTimeout = 60000;
server.keepAliveTimeout = 65000;

server.listen(LISTEN_PORT, "0.0.0.0", () => {
  console.log(`[sub2api-proxy] listening on 0.0.0.0:${LISTEN_PORT} -> ${UPSTREAM_HOST}:${UPSTREAM_PORT}`);
});
