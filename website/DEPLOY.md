# 官网镜像部署（ghcr + Caddy）

镜像已就绪：`ghcr.io/yiwufen/dsh-orchestra-web`（私有 package，CI 随 main 自动构建）。

| 标签 | 语义 |
|---|---|
| `latest` | 跟随 main 最新 |
| `sha-<短哈希>` | main 某次推送的精确版本（当前 `sha-5d742e9`） |
| `<版本号>`（如 `0.0.1`） | push `v*` tag 时额外打的锚点（与 npm-release 对齐） |

## 1. 部署机前置

- docker（含 compose 插件）
- 一个可读 ghcr 的 PAT（GitHub → Settings → Developer settings → Personal access tokens，勾 `read:packages`）

登录（一次性）：

```bash
echo <PAT> | docker login ghcr.io -u yiwufen --password-stdin
```

## 2. 起容器（与 Caddy 共网络，推荐）

Caddy 是容器 → 官网容器加入同一 docker 网络，不发布端口，Caddy 按容器名直达：

```yaml
# docker-compose.yml
services:
  dsh-orchestra-web:
    image: ghcr.io/yiwufen/dsh-orchestra-web:latest
    container_name: dsh-orchestra-web
    restart: unless-stopped
    networks: [caddy]        # ← 改成你环境里 Caddy 所在的网络名

networks:
  caddy:
    external: true
```

```bash
docker compose up -d
```

网络名不确定时：`docker inspect <Caddy容器名> | grep -A3 NetworkMode`，或 `docker network ls`。

## 3. Caddy 绑定域名

Caddyfile 追加站点（TLS 自动签续，无需任何证书配置）：

```caddyfile
your-domain.example {
    reverse_proxy dsh-orchestra-web:80
}
```

重载（按你的 Caddy 容器名与挂载路径调整）：

```bash
docker exec <Caddy容器名> caddy reload --config /etc/caddy/Caddyfile
```

## 4. 备选：回环端口形态

不想共网络时，发布回环端口、Caddy 按地址代理（端口不暴露公网）：

```yaml
services:
  dsh-orchestra-web:
    image: ghcr.io/yiwufen/dsh-orchestra-web:latest
    restart: unless-stopped
    ports: ["127.0.0.1:8080:80"]
```

```caddyfile
your-domain.example {
    reverse_proxy 127.0.0.1:8080
}
```

## 5. 验证

```bash
curl -sI https://your-domain.example | head -1                    # HTTP/2 200
curl -s https://your-domain.example | grep -o '<title>[^<]*</title>'
curl -sI https://your-domain.example/docs/usage.html | head -1    # 200（使用手册）
```

## 6. 更新与回滚

CI 每次 push main 自动推新 `latest` + `sha-<短哈希>`：

```bash
docker compose pull && docker compose up -d     # 跟随 latest（静态站重启为亚秒级闪断，可忽略）
```

回滚 / 锁定：把镜像标签改成目标 `sha-<短哈希>`（main 提交历史对应）或版本号标签，`docker compose up -d`。

## 7. 缓存语义

镜像策略为**协商缓存**（`Cache-Control: no-cache` + ETag/304）：资产 URL 不带指纹，靠 ETag 校验——内容更新即对访客生效，无需任何清缓存动作，未变更请求以 304 空响应往返、代价极小。

## 8. 排查

| 症状 | 处置 |
|---|---|
| pull 报 `denied` / 401 | PAT 缺 `read:packages` 或未登录，重做第 1 步 |
| 502 Bad Gateway | Caddy 与容器不在同一网络（网络名不符）或容器名拼错：`docker network inspect <网络名>` 核对两端 |
| 域名打不开、Caddy 日志无请求 | DNS 未指到本机 / Caddyfile 站点块未 reload |
| 拉到旧版本 | `docker compose pull` 未执行，或镜像标签锁在旧 `sha-`/版本号上 |
