# copenroute.cc 4-Node Cross-Cloud Cluster & AI Gateway Configs

脱敏后的 4 节点跨云集群（雅加达 Master + 新加坡 / 上海 / 杭州各 1 台 Worker）完整拓扑清单、运维操作手册、核心服务部署配置与本地客户端模板。杭州 229 / 236 / 136 已于 2026-12-18 退役。

> **AI 助手 / 自动化工具入口**：请直接读取 [inventory/nodes.json](./inventory/nodes.json)（结构化节点元数据与路由表）和 [CLUSTER.md](./CLUSTER.md)（SSH 接入、运维命令、踩坑说明与扩缩容流程）。所有真实密码、API Key、HMAC 密钥、VPN 私钥与 Token 均已脱敏移除。`status=retired` 的节点已下线，不要再连接。

## 目录结构

```text
.
├── README.md
├── CLUSTER.md                                  # 4 节点运维手册与 AI 操作指南
├── inventory/
│   └── nodes.json                              # 机器可读的节点清单、隧道拓扑、域名与服务映射
├── byteplus-id/                                # 雅加达 Master (69.5.0.209, 8C/15G, Swarm Leader)
│   ├── caddy/
│   │   ├── Caddyfile                           # 全站 HTTPS 反代路由表 (copenroute.cc)
│   │   └── docker-compose.yml
│   ├── dpanel/docker-compose.yml               # 中文 DPanel 容器管理面板 (127.0.0.1:8807)
│   ├── beszel/docker-compose.yml               # Beszel 监控中心与本机 Agent (127.0.0.1:8090)
│   ├── agent2api/docker-compose.yml            # Agent2API (127.0.0.1:3065)
│   ├── vm2api/docker-compose.yml               # VM2API + 双 Redis 8，业务库用新加坡 RDS PostgreSQL (127.0.0.1:8787)
│   ├── runcc-shell/
│   │   ├── docker-compose.yml                  # 财神庙反代壳 (127.0.0.1:8790, 经新加坡代理回源)
│   │   ├── server.mjs                          # Node 22 + node:sqlite Durable Object 运行时
│   │   └── .env.example
│   ├── runcc-relay/
│   │   ├── docker-compose.yml                  # 中继写入服务 (127.0.0.1:8788 -> 新加坡 RDS)
│   │   └── .dev.vars.example
│   ├── copenclaw/                              # 旧管理后台（连新加坡已有库，不导入）
│   └── mesh/mesh-tun.service.example           # Master 侧持久 L3 tun 接口模板
├── aliyun-sg/                                  # 新加坡 Worker (47.236.36.166, 2C/3.6G)
│   ├── sub2api/                                # Sub2API + WorkBuddy JSON 清洗流式代理
│   ├── singbox-vpn/                            # VLESS + Reality 服务端模板 (TCP 443)
│   ├── sg-egress-proxy/                        # 私网 HTTP CONNECT 出口代理 (10.88.0.2:18088)
│   ├── external-bridges/                       # 外部 MySQL / OSS 对接口（只绑 10.88.0.2）
│   ├── beszel-agent/docker-compose.yml         # Worker 监控 Agent 模板
│   └── mesh/                                   # Worker 侧加密 SSH L3 隧道脚本与 systemd 模板
└── local/
    ├── ssh/config.example                      # 在线节点 ~/.ssh/config 免密模板（229/236/136 已退役）
    └── workbuddy/models.example.json           # WorkBuddy 22 模型接入模板 (https://sub.copenroute.cc)
```

> **数据库规则（2026-12-20）**：所有 MySQL / PostgreSQL 业务库统一放阿里云新加坡 RDS 托管实例，**禁止在容器内自建 MySQL / PostgreSQL**。托管实例地址与账号见 [CLUSTER.md](./CLUSTER.md)「托管数据库」一节。`vm2api`、`sub2api` 已完成迁移，模板中的本地 `postgres` 服务已移除（旧数据卷保留在雅加达）。

## 快速入口

- **管理面板（DPanel）**：`https://panel.copenroute.cc`
- **节点监控（Beszel）**：`https://panel.copenroute.cc/monitor/`
- **AI 网关**：`https://sub.copenroute.cc` / `https://agent.copenroute.cc` / `https://vm.copenroute.cc`
- **业务反代壳**：`https://runcc.copenroute.cc`
- **旧管理后台**：`https://admin.copenroute.cc`（域名需指向雅加达 `69.5.0.209`）
