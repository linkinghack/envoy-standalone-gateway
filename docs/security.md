# 安全清单与 1.0 边界

## 上线清单

- 裸机保持管理 API `127.0.0.1:8080`；容器示例只把 8080 发布到宿主 loopback。远程访问应置于有 TLS、身份认证和访问控制的反向代理/VPN 后。
- 自动化部署通过 secret 注入至少 12 字符的 `ESGW_INITIAL_ADMIN_PASSWORD`，不要写进镜像、仓库或 shell 历史。未注入时，首次管理员引导只开放 30 分钟。
- ADS 默认只绑定 loopback；非 loopback 监听必须配置 TLS，跨主机部署应同时配置 `clientCAFile` 启用 mTLS。跨主机明文 xDS 始终被拒绝。
- Envoy admin 优先 Unix socket，绝不直接暴露到公网；它没有应用层鉴权。
- 管理 HTTP 请求头最多 64 KiB，JSON 请求体最多 1 MiB，单个 YAML/JSON 配置对象最多 2 MiB；Envoy admin JSON 与 Prometheus 响应最多 16 MiB，超限返回错误而不接受截断内容。
- `/var/lib/esgw` 使用 0700，配置使用 0640，托管私钥 `tls.key` 使用 0600；备份按密钥材料加密和限权。
- systemd unit 启用 `NoNewPrivileges`、`ProtectSystem=strict`、`ProtectHome`，仅保留 `CAP_NET_BIND_SERVICE`。不需要低端口时可在本地 unit override 中移除 capability。
- 容器以 uid/gid 65532 运行；宿主 bind directory 必须预先赋予该 UID/GID，禁止为了省事使用 0777 或 root 容器。
- 只使用受支持的 Envoy 1.37–1.39，并执行发布校验和/SBOM 检查。

## 已实现的保护

本地密码使用 Argon2id；会话为服务端可撤销 token，状态修改要求同源 cookie 与 `X-ESGW-Request: 1`；登录有速率限制。认证限流最多保留 4096 个 IP 和 4096 个账户 key，超额请求进入共享保守限流桶，10 分钟无活动后回收。配置经严格解析、语义编译和 Envoy validate，失败不会替换 last-good。证书 API 永不返回私钥，证书/私钥写入采用临时目录与原子 rename。

xDS 支持可选 TLS/mTLS。`tls` 存在时 ADS 不再接受明文；设置
`clientCAFile` 后服务端强制校验客户端证书，接入 bootstrap 同时携带
`clientCertFile` / `clientKeyFile`。最小跨主机 mTLS 配置：

```yaml
deliver:
  mode: xds
  xds:
    listen: 0.0.0.0:18000
    tls:
      certFile: /etc/esgw/xds/server.crt
      keyFile: /etc/esgw/xds/server.key
      clientCAFile: /etc/esgw/xds/ca.crt
      caFile: /etc/esgw/xds/ca.crt
      clientCertFile: /etc/esgw/xds/client.crt
      clientKeyFile: /etc/esgw/xds/client.key
```

`caFile` 是 Envoy 校验 ADS 服务端的信任锚；为空时回退到
`clientCAFile`。仅配置服务端 TLS 可以防窃听，但不能阻止未授权 Envoy
接入，跨主机应使用上面的 mTLS 形态。v1 不热加载 xDS 证书：替换服务端身份
或客户端 CA 后重启 esgw；替换 bootstrap 客户端身份或信任锚后还要重启对应
Envoy，使双方重新读盘并建立新连接。

统计缓存最多 5000 条 series、每条 2160 个采样点；`/stats/series` 每次最多返回 200 条，并在过滤后才复制命中序列。Kubernetes discovery 最多配置 32 个 namespace，缓存最多 5000 个 Service、10000 个 EndpointSlice 和 100000 个 endpoint address；单 Service/EndpointSlice 最多处理 64 个端口，单 EndpointSlice/详情最多处理 5000 个 endpoint address。初始 LIST 或 watch 更新超限时 discovery 进入 `CACHE_CAPACITY_EXCEEDED` degraded 状态，不静默扩张缓存。

## 1.0 明确边界

- 管理 HTTP 服务本身不终止 TLS；跨主机暴露必须由可信反向代理/VPN 保护。
- xDS TLS/mTLS 已支持；HA、多管理节点与按多个 node id 装配独立 snapshot
  仍不在 1.0。in-cluster Service/EndpointSlice 候选发现只需只读最小
  RBAC，并由 Helm/NetworkPolicy 限制暴露面。
- 托管证书私钥以明文 PEM 落在 `dataDir`，xDS 客户端私钥也由 Envoy 按
  bootstrap 中的文件路径明文读盘；当前未接入 KMS、静态加密或 SDS
  内联密钥。必须保持 `dataDir` 0700、`tls.key` 和外部私钥 0600，生产
  `dataDir` 优先使用加密磁盘；仅在允许丢失持久状态的场景使用 tmpfs。
  备份应排除不需要恢复的私钥，或对完整备份额外加密并严格限权。
- Kubernetes 可把预创建 Secret 只读挂载为证书文件，并让 esgw/Envoy
  引用挂载路径，以避免私钥进入 `dataDir`。当前官方 Helm chart/raw
  manifests **没有** `extraVolumes` / `extraVolumeMounts` 开关；采用此
  逃生通道需维护 post-renderer、Kustomize overlay 或私有 chart 补丁，
  同时挂载到实际读文件的容器，不能宣称为 chart 内建能力。
- all-in-one 容器的管理面和数据面共享容器生命周期；严格故障域隔离使用 separated 或 systemd。
- 统计历史、自动备份调度、在线签名/镜像推送不在 1.0。

发现安全问题时请避免在公开 issue 中附带密钥、完整配置、数据库或日志中的会话信息。
