import http from "node:http";
import net from "node:net";

const HOST = process.env.BIND_HOST || "10.88.0.2";
const PORT = Number(process.env.BIND_PORT || 18088);

const server = http.createServer((req, res) => {
  // Simple health check for local/tunnel probes
  if (req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end("ok");
  }
  res.writeHead(405, { "content-type": "text/plain" });
  res.end("CONNECT only");
});

server.on("connect", (req, clientSocket, head) => {
  const [host, portStr] = (req.url || "").split(":");
  const port = Number(portStr || 443);
  if (!host || !port || port < 1 || port > 65535) {
    clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return;
  }
  const upstream = net.connect({ host, port, timeout: 15000 }, () => {
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.setTimeout(30000, () => upstream.destroy());
  clientSocket.setTimeout(30000, () => clientSocket.destroy());
  upstream.on("error", () => {
    try { clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); } catch {}
  });
  clientSocket.on("error", () => {
    try { upstream.destroy(); } catch {}
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[sg-egress-proxy] listening on ${HOST}:${PORT}`);
});
