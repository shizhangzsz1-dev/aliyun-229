# 7-Node Cross-Cloud Cluster Operations Manual (`copenroute.cc`)

本手册面向人类运维与 AI 编程助手（Claude Code / Codex / Antigravity / WorkBuddy 等），提供可直接执行的多机操作、服务定位与排障约定。机器可读的完整节点元数据见 [inventory/nodes.json](./inventory/nodes.json)。

> 安全原则：本仓库仅记录拓扑、域名、内网隧道 IP、目录路径与脱敏模板；**不包含任何密码、API Key、HMAC 密钥、数据库口令或 SSH 私钥**。所有敏感凭据仅存在于服务器对应 `/opt/<service>/.env` 或本机 `~/.ssh/`。

---

## 1. SSH 接入方式

所有节点统一使用私钥 `~/.ssh/id_ed25519_herdr` 与用户 `root` 免密登录。完整 SSH 配置模板见 [local/ssh/config.example](./local/ssh/config.example)。

```bash
ssh -o BatchMode=yes byteplus-id   # 雅加达 Master (69.5.0.209)
ssh -o BatchMode=yes aliyun-sg     # 新加坡 Worker (47.236.36.166)
ssh -o BatchMode=yes aliyun-sh     # 上海 Worker   (47.103.105.126)
ssh -o BatchMode=yes aliyun-hz     # 杭州 Worker   (47.98.17.245)
ssh -o BatchMode=yes aliyun-229    # 杭州229 Worker (121.43.152.229, 兼跳板机)
ssh -o BatchMode=yes aliyun-236    # 杭州236 Worker (114.215.203.236, 经 aliyun-229 ProxyJump 到 172.28.198.84)
ssh -o BatchMode=yes aliyun-136    # 杭州136 Worker (121.199.175.136, 经 aliyun-229 ProxyJump 到 172.28.198.86)
```

---

## 2. 节点清单与分级调度

| SSH 别名 | 显示名 | 公网 IP | VPC 内网 IP | 隧道网卡 / IP | 规格 | OS / Docker | Swarm 角色与标签 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `byteplus-id` | 雅加达-Master | `69.5.0.209` | — | `tun0..tun5` (`10.88.0.1`) | 8C / 15G / 40G | CentOS 7 (3.10) / `26.1.4` | **Leader** `tier=heavy, network=overseas, purpose=core-gateway, region=id, role=master` |
| `aliyun-sg` | 新加坡-Worker | `47.236.36.166` | — | `tun0` (`10.88.0.2`) | 2C / 3.6G + 4G Swap | CentOS 7 (3.10) / `26.1.4` | Worker `tier=medium, network=overseas, purpose=ai-proxy-edge, region=sg, role=worker` |
| `aliyun-sh` | 上海-Worker | `47.103.105.126` | — | `tun1` (`10.88.0.6`) | 2C / 1.6G + 4G Swap | Ubuntu 24.04 (6.8) / `29.1.3` | Worker `tier=light, network=china, purpose=cn-general, region=cn-sh, role=worker` |
| `aliyun-hz` | 杭州-Worker | `47.98.17.245` | — | `tun2` (`10.88.0.10`) | 2C / 1.8G + 2G Swap | Alibaba Cloud Linux 3 / `26.1.3` | Worker `tier=light, network=china, purpose=cn-oss-edge, region=cn-hz, role=worker` |
| `aliyun-229` | 杭州229-Worker | `121.43.152.229` | `172.28.198.85` | `tun3` (`10.88.0.14`) | 4C / 7.2G / 40G | Ubuntu 26.04 (7.0) / `29.1.3` | Worker `tier=medium, network=china, purpose=cn-capacity, region=cn-hz, role=worker`（同时是 236/136 的 SSH 跳板） |
| `aliyun-236` | 杭州236-Worker | `114.215.203.236` | `172.28.198.84` | `tun4` (`10.88.0.18`) | 2C / 3.5G / 40G | Ubuntu 26.04 (7.0) / `29.1.3` | Worker `tier=light, network=china, purpose=cn-capacity, region=cn-hz, role=worker` |
| `aliyun-136` | 杭州136-Worker | `121.199.175.136` | `172.28.198.86` | `tun5` (`10.88.0.22`) | 2C / 3.5G / 40G | Ubuntu 26.04 (7.0) / `29.1.3` | Worker `tier=light, network=china, purpose=cn-capacity, region=cn-hz, role=worker` |

### 业务落位建议（Placement Constraints）
- **重型海外核心 / 网关 / 数据库 / 面板** → `node.labels.tier == heavy`（`byteplus-id`）
- **AI 网关 / 代理 / 香港新加坡低延迟回源** → `node.labels.purpose == ai-proxy-edge`（`aliyun-sg`）
- **国内通用轻量任务 / 爬虫 / Webhook** → `node.labels.purpose == cn-general`（`aliyun-sh`）
- **国内杭州 OSS 内网 / 边缘转发** → `node.labels.purpose == cn-oss-edge`（`aliyun-hz`）
- **国内通用容量池（批处理 / 国内计算 / 近场 OSS 读写）** → `node.labels.purpose == cn-capacity`（`aliyun-229/236/136`）。旧 K8s 已清空，2026-12-11 起线上标签由过时的 `cn-legacy-worker` 改为 `cn-capacity`。

### 为什么服务不往国内机搬（实测 2026-12-11）

内网是**星型**：7 台机各自只和雅加达有一条 /30 隧道，国内机之间、国内到新加坡都要绕雅加达，而雅加达↔国内那段 350–1500ms 且抖动大。所有对外域名又都锁在雅加达 Caddy（`A -> 69.5.0.209`）。所以把对外服务搬到国内机，用户访问会绕两跳公网+慢隧道，反而更差。

直连实测延迟（本机 → 目标，毫秒）：

| 位置 | 新加坡 RDS :3306 | 杭州 OSS :443 |
| :--- | :--- | :--- |
| 雅加达 `byteplus-id` | 24 | **369** |
| 新加坡 `aliyun-sg` | **5** | 67 |
| 杭州 `aliyun-229/236/136` | 76–85 | **4–5** |
| 上海 `aliyun-sh` | 82 | 18 |
| 杭州 `aliyun-hz` | 70 | 4 |

结论：
- **对外入口 / 管理后台留在雅加达**，贴着 Caddy 和域名，不搬。
- **数据库桥 / OSS 桥留在新加坡**，离 RDS 只有 5ms，是数据出口的最优位。
- **国内 5 台定位成容量池**，专门承接"要频繁读写杭州 OSS 的批处理/计算"——这类任务放国内比雅加达快约 70 倍。但今天它们没有对外服务，只是备用容量，不硬塞业务上去。

---

## 3. 域名与服务总表

所有对外 HTTPS 统一由雅加达主节点 Caddy（`/opt/caddy/Caddyfile`，Cloudflare DNS `A -> 69.5.0.209`，`proxied: false`）终结 TLS 并自动签发 Let's Encrypt 证书：

| 域名 | 宿主机 | 内部反代目标 | 目录 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `https://agent.copenroute.cc` | `byteplus-id` | `127.0.0.1:3065` | `/opt/agent2api` | Agent2API |
| `https://vm.copenroute.cc` | `byteplus-id` | `127.0.0.1:8787` | `/opt/vm2api` | VM2API + PG18 + 双 Redis 8 |
| `https://sub.copenroute.cc` | `byteplus-id` | `127.0.0.1:8080` | `/opt/sub2api` | Sub2API + `sub2api-proxy`（2026-12-15 从 `aliyun-sg` 迁至本机；自带 PG18 + Redis 8，`sub2api` 只绑 `127.0.0.1:18080`） |
| `https://panel.copenroute.cc` | `byteplus-id` | `127.0.0.1:8807` | `/opt/dpanel` | 中文 DPanel（已接全部 7 台节点） |
| `https://panel.copenroute.cc/monitor/` | `byteplus-id` | `127.0.0.1:8090` | `/opt/beszel` | Beszel 监控面板（已接全部 7 台节点） |
| `https://runcc.copenroute.cc` | `byteplus-id` | `127.0.0.1:8790` | `/opt/runcc-shell` | 财神庙反代壳（Node 22 + SQLite，经 `10.88.0.2:18088` 回源上游；配套 `/opt/runcc-relay` `127.0.0.1:8788` 写入新加坡 RDS） |

后台定时任务：
- `byteplus-id`: `*/15 * * * * /opt/vendor-sync/run.sh >> /var/log/vendor-sync.log 2>&1`（环境文件 `/etc/vendor-sync.env`）。

---

## 4. 关键环境注意事项（踩坑必读）

1. **CentOS 7 内核 3.10（`byteplus-id` 与 `aliyun-sg`）**：
   - 运行新版 Alpine/Debian 容器（`postgres:18-alpine`、`redis:8-alpine`、`node:22-alpine`、`caddy:2-alpine`、`dpanel`、`beszel`、`vm2api`、`agent2api`）必须添加：
     ```yaml
     security_opt:
       - seccomp=unconfined
     ```
2. **跨云加密内网 Mesh（`10.88.0.0/24`）**：
   - BytePlus 放行 TCP 22/80/443 但封禁 UDP 51820，因此所有 Worker 通过 SSH `-w X:X` 建立加密 L3 `tun` 隧道连回 `69.5.0.209`。
   - 雅加达端持久化服务为 `/etc/systemd/system/mesh-tun{0..5}.service`；各 Worker 端为 `/etc/systemd/system/mesh-tunnel.service` + `/usr/local/bin/mesh-tunnel.sh`。
   - 所有节点的 `docker-tcp-bridge`（`:2375`）、`beszel-agent`（`:45876`）、`sg-egress-proxy`（`:18088`）均**严格绑定私网 `10.88.0.x` 地址**，严禁绑定 `0.0.0.0`。
3. **RunCC 上游回源必须走新加坡代理**：
   - 上游 `shizhangxylab.com` / `akacode.org`（阿里云香港 `8.217.233.151`）会拦截雅加达 IP 返回 `403`。
   - `runcc-shell` 通过 `HTTPS_PROXY=http://10.88.0.2:18088` + `NO_PROXY=127.0.0.1,localhost` + `node --use-env-proxy` 经新加坡 `sg-egress-proxy` 回源。
4. **Tailscale 与本机 DNS（2026-12-15 踩坑，`byteplus-id` 已修）**：
   - Tailscale 会在宿主机加 iptables 规则 `-s 100.64.0.0/10 ! -i tailscale0 -j DROP`。BytePlus 内网 DHCP 下发的 DNS（`100.96.0.2` / `100.96.0.3`）正好落在 `100.64.0.0/10`，回包被整段丢弃；同时装 Tailscale 时若未关 `--accept-dns`，`/etc/resolv.conf` 会被改成 `100.100.100.100`，同样解析不了外部域名。
   - 后果：主节点上所有外部域名解析失败（`vendor-sync` 推 workers.dev 失败、Caddy 续 Let's Encrypt 超时）。
   - 修复：`tailscale set --accept-dns=false`；把 `/etc/resolv.conf` 指向 `223.5.5.5` / `119.29.29.29`；在 `/etc/sysconfig/network-scripts/ifcfg-eth0` 写 `PEERDNS=no` + `DNS1` / `DNS2` 持久化（否则 dhclient 重启会改回去）。**其他节点装 Tailscale 时同样要关 `--accept-dns`。**
5. **Caddyfile 是单文件 bind mount（改配置避坑）**：
   - 不要用 `sed -i` 改 `/opt/caddy/Caddyfile`：`sed -i` 会替换 inode，容器里挂载的仍是旧 inode 的旧内容，reload 看似成功实际加载旧配置。
   - 用原地写（如 `cp /tmp/new /opt/caddy/Caddyfile` 前先确认 inode 不变，或 `cat /tmp/new > /opt/caddy/Caddyfile`），或改完 `docker restart caddy` 重新解析挂载。
6. **杭州三台（`aliyun-229` / `aliyun-236` / `aliyun-136`）**：
   - 2026-12-11 实测：旧 K8s 已清空，`kubelet` 为 inactive，容器只剩监控和隧道桥。仓库里对应的 `aliyun-cn/` 旧配置已删除。
   - 这三台仍是 Swarm Worker，隧道还在。`aliyun-229` 仍是 `236/136` 的 SSH 跳板，不要当空机器拆掉。

---

## 5. 常用运维命令

### 查看全集群 Swarm 状态与节点标签
```bash
ssh byteplus-id 'docker node ls && for id in $(docker node ls -q); do docker node inspect "$id" --format "{{.Description.Hostname}} ({{.Status.Addr}}) -> {{.Spec.Labels}}"; done'
```

### 从雅加达主节点直接操作任意 Worker 的 Docker
```bash
ssh byteplus-id 'docker -H tcp://10.88.0.2:2375 ps'   # 新加坡
ssh byteplus-id 'docker -H tcp://10.88.0.6:2375 ps'   # 上海
ssh byteplus-id 'docker -H tcp://10.88.0.10:2375 ps'  # 杭州
ssh byteplus-id 'docker -H tcp://10.88.0.14:2375 ps'  # 杭州229
ssh byteplus-id 'docker -H tcp://10.88.0.18:2375 ps'  # 杭州236
ssh byteplus-id 'docker -H tcp://10.88.0.22:2375 ps'  # 杭州136
```

### 热重载 Caddy（修改 `/opt/caddy/Caddyfile` 后）
```bash
ssh byteplus-id 'docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile'
```

### 排查隧道与 Beszel 监控状态
```bash
ssh byteplus-id 'ip -br addr | grep tun'
# 任意 Worker 上重启隧道：
ssh <alias> 'systemctl restart mesh-tunnel.service'
```

### 新增 Worker 节点标准流程（分配下一组 `/30`，例如 `tun6`: `10.88.0.25/30 <-> 10.88.0.26/30`）
1. 在 `byteplus-id` 创建并启动 `/etc/systemd/system/mesh-tun6.service`（参考 [byteplus-id/mesh/mesh-tun.service.example](./byteplus-id/mesh/mesh-tun.service.example)）。
2. 在新节点生成 `/root/.ssh/id_ed25519_mesh`，公钥追加到 `byteplus-id:/root/.ssh/authorized_keys`，部署 `/usr/local/bin/mesh-tunnel.sh` 与 `/etc/systemd/system/mesh-tunnel.service`（参考 [aliyun-sg/mesh/](./aliyun-sg/mesh/)）。
3. 在新节点执行 `docker swarm join --token <WORKER_TOKEN> --advertise-addr 10.88.0.26 --listen-addr 10.88.0.26:2377 10.88.0.1:2377`。
4. 在新节点启动仅绑定隧道 IP 的 `docker-tcp-bridge`（`10.88.0.26:2375`）与 `beszel-agent`（`10.88.0.26:45876`）。
5. 在雅加达主节点为新节点打 Swarm 标签，并在 DPanel 与 Beszel 中注册。
