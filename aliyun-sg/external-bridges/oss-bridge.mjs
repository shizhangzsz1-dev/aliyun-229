import http from 'node:http';
import https from 'node:https';

// 集群里的对象存储对接口。自己不存文件，只把隧道内网的请求转到外部 OSS。
const listenHost = process.env.BIND_HOST || '10.88.0.2';
const listenPort = Number(process.env.BIND_PORT || 9000);
const targetHost = process.env.TARGET_HOST;
const targetPort = Number(process.env.TARGET_PORT || 443);
const useTls = (process.env.TARGET_TLS || 'true') !== 'false';

if (!targetHost) {
  console.error('TARGET_HOST is required');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const headers = { ...req.headers, host: targetHost };
  const lib = useTls ? https : http;
  const upstream = lib.request({
    host: targetHost,
    port: targetPort,
    method: req.method,
    path: req.url,
    headers,
  }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    }
    res.end(`oss bridge upstream error: ${err.message}`);
  });
  req.pipe(upstream);
});

server.listen(listenPort, listenHost, () => {
  console.log(`oss bridge ${listenHost}:${listenPort} -> ${targetHost}:${targetPort} tls=${useTls}`);
});
