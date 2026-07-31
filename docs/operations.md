# 日常运维与故障定位

## 健康与日志

```sh
esgw healthcheck --url http://127.0.0.1:8080/readyz --timeout 2s
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/readyz
sudo journalctl -u esgw -f
```

`/healthz` 表示管理 HTTP 进程存活；`/readyz` 只在初始配置加载、交付器、监听器和托管 Envoy（若启用）就绪后返回 2xx。容器 HEALTHCHECK 直接调用同一个无 shell 的 `esgw healthcheck`。

## systemd 常用操作

```sh
sudo systemctl status esgw
sudo systemctl restart esgw
sudo journalctl -u esgw --since '30 minutes ago'
sudo -u esgw /usr/local/bin/esgw version
```

unit 使用 `KillMode=process`。停止或重启只向管理 MainPID 发信号，托管 launcher/Envoy 继续承载最后有效配置；新管理进程根据 `proc.json` 和 Envoy admin 实际状态接管。不要用 `systemctl kill --kill-who=all` 代替正常重启。

## Docker 常用操作

```sh
docker compose -f packaging/compose/all-in-one.yaml ps
docker compose -f packaging/compose/all-in-one.yaml logs -f gateway
docker compose -f packaging/compose/all-in-one.yaml exec gateway esgw healthcheck
```

all-in-one 容器重启会同时重建容器内数据面网络环境；需要严格管理面/数据面故障隔离时使用 separated 拓扑或 systemd。

## 定位顺序

1. `/healthz` 失败：检查进程、端口占用、文件权限和日志。
2. `/healthz` 成功但 `/readyz` 失败：检查配置 strict decode、Envoy 可执行文件/版本、admin socket 和 `proc.json`。
3. 发布失败：先看控制台诊断的 load/link/build/validate/envoy 阶段；失败发布不会替换 last-good。
4. 管理面正常但代理失败：检查 Listener 端口、Host/SNI、Upstream DNS/端点和 Envoy admin 的 listener/cluster 状态。
5. xDS 未生效：以 ACK/NACK、`config_dump` 的版本和状态页为准；不要只看文件时间。
6. external static 未生效：确认外部服务管理器已显式重启 Envoy。

托管模式反复崩溃会按 `restartBackoff` 退避并在 10 分钟预算耗尽后停止自动重启，避免 crash loop 占满主机。

## Effective traffic topology

控制台的 **Effective topology** 是只读运行视图。它从同一次 Envoy admin
`config_dump` 与 cluster health 采样构造 Listener → VHost → Route →
Cluster → Endpoint/terminal 路径，不使用草稿或编译中间结果冒充已生效
状态。xDS 和 static 模式采用同一观察口径；原生 Envoy 且无法归属到 ESGW
对象的资源也会保留并标记为 unowned。

排障时先沿流量方向检查：

1. Listener 是否存在并具有预期协议、地址和端口。
2. Route 边上的 hostname/SNI、规则顺序、method、path 等条件是否匹配请求。
3. action 是否流向预期 Cluster，或按预期终止于 redirect/direct response。
4. 展开 Cluster 的 Endpoint，检查地址、权重、`HEALTHY`/失败标志。
5. 在 evidence inspector 查看 materialized resource path，并按 owner 链接
   跳到对应的 canonical 配置对象。

页面分别轮询拓扑与指标。节点上的 QPS、连接数、2xx、5xx、成功率和 P99 通过
稳定的 listener/route/cluster metric ref 与现有 stats series 关联；Endpoint
健康来自 Envoy cluster 状态。`—` 表示没有可归属的样本，不等于 0。后端边
只显示配置权重，不会根据权重估算或伪造真实 QPS。

当采样过期、Envoy admin 暂时不可达或部分 Any 无法解析时，页面保留最后一份
证据并明确显示 stale/partial、采样时间和 warning，此时不得把图理解为 live
状态。指标 reset 或采集失败也会独立标记，不会触发布局重算。可使用 search、
protocol、health、owned/unowned 过滤器缩小范围；Endpoint 默认折叠以控制
大规模拓扑开销。键盘可聚焦节点和 Route 条件边并打开检查器，状态同时有文字
说明，不依赖颜色。

对应 API 为经认证的 `GET /api/v1/status/topology`。若页面为空，依次检查
Envoy admin 地址与权限、`/readyz`、config dump 是否包含 active resources、
cluster health 响应，以及页面的过滤条件；不要用草稿内容补齐缺失节点。
