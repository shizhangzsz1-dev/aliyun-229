# 本地客户端订阅

本目录只提交脱敏模板 `sg.example.yaml`。真实订阅文件 `sg.yaml` 含 VLESS UUID、Reality 公钥与 short-id，**已在 `.gitignore` 中排除，禁止提交到本公开仓库**。

## 真实文件的生成方式

1. 从 `aliyun-sg:/opt/singbox/config.json` 读取用户 UUID、SNI、short-id 和 Reality 私钥。
2. 用 X25519 从私钥推导公钥（OpenSSL 3：`openssl pkey -inform DER -pubout -outform DER`）。
3. 按 `sg.example.yaml` 的结构填入，生成 `subscription/sg.yaml`（权限 600）。
4. 本机可通过 `python3 -m http.server 7899 --bind 127.0.0.1 --directory <目录>` 提供订阅地址 `http://127.0.0.1:7899/sg.yaml`，供 YYSSR / Clash 客户端导入。

## 节点信息

- 服务器：`aliyun-sg` / `47.236.36.166:443`
- 协议：VLESS + Reality + TCP，`flow: xtls-rprx-vision`
- 新加坡服务器未开 SOCKS5 入站；如需 SOCKS5 需另行部署。
