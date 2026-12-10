import net from 'node:net';

// 集群里的 MySQL 对接口。自己不存数据，只把隧道内网的 3306 转到新加坡外部云数据库。
const listenHost = process.env.BIND_HOST || '10.88.0.2';
const listenPort = Number(process.env.BIND_PORT || 3306);
const targetHost = process.env.TARGET_HOST;
const targetPort = Number(process.env.TARGET_PORT || 3306);

if (!targetHost) {
  console.error('TARGET_HOST is required');
  process.exit(1);
}

const server = net.createServer((client) => {
  const remote = net.connect(targetPort, targetHost);
  const closeBoth = () => {
    client.destroy();
    remote.destroy();
  };
  remote.on('connect', () => {
    client.pipe(remote);
    remote.pipe(client);
  });
  client.on('error', closeBoth);
  remote.on('error', closeBoth);
  client.on('close', () => remote.destroy());
  remote.on('close', () => client.destroy());
});

server.listen(listenPort, listenHost, () => {
  console.log(`mysql bridge ${listenHost}:${listenPort} -> ${targetHost}:${targetPort}`);
});
