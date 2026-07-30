# 配置与部署拓扑

ESGW 有两类配置：`esgw.yaml` 控制进程和交付方式；`dataDir/config.d/*.yaml` 是 Gateway/Listener/Route/Upstream/Policy/EnvoyResources 对象的配置真源。两者都使用严格 YAML，未知字段会使启动或校验失败。

## 进程配置

```yaml
dataDir: /var/lib/esgw
deliver:
  mode: xds                     # xds | static
  xds:
    listen: 127.0.0.1:18000     # 非 loopback 必须配置 tls
    nodeID: esgw-node
    nodeCluster: esgw
    adminAddress: unix:///run/esgw/envoy-admin.sock
    ackTimeout: 15s
    # tls:                       # 可选；存在即 ADS 只接受 TLS
    #   certFile: /etc/esgw/xds/server.crt
    #   keyFile: /etc/esgw/xds/server.key
    #   clientCAFile: /etc/esgw/xds/ca.crt
    #   caFile: /etc/esgw/xds/ca.crt
    #   clientCertFile: /etc/esgw/xds/client.crt
    #   clientKeyFile: /etc/esgw/xds/client.key
  static:
    outputPath: /var/lib/esgw/envoy/envoy.yaml
proc:
  enabled: true                 # false = Envoy 由外部管理器负责
  envoyPath: /usr/local/bin/envoy
  baseID: 0
  liveTimeout: 30s
  drainTime: 10m
  parentShutdownTime: 15m
  adoptPolicy: keep             # keep | restart
  restartBackoff:
    initial: 1s
    max: 30s
    resetAfter: 1m
    giveUpPer10m: 5
api:
  listen: 127.0.0.1:8080
  topology: standalone          # standalone | sidecar | central
disco:
  enabled: auto                 # auto | on | off
  namespaces: []                # 空 = 集群范围；最多 32 个
  resyncInterval: 10m
  cacheSyncTimeout: 30s
```

`deliver.xds.tls` 字段：

| 字段 | 含义与约束 |
|---|---|
| `certFile` | ADS 服务端证书链；`tls` 存在时与 `keyFile` 必填且必须配对 |
| `keyFile` | ADS 服务端私钥 |
| `clientCAFile` | ADS 校验客户端证书的 CA；设置后启用 mTLS，并要求客户端证书/私钥 |
| `caFile` | Envoy 校验 ADS 服务端证书的 CA；为空时回退到 `clientCAFile` |
| `clientCertFile` | 写入接入 bootstrap 的 Envoy 客户端证书；与 `clientKeyFile` 成对 |
| `clientKeyFile` | 写入接入 bootstrap 的 Envoy 客户端私钥路径 |

`tls` 至少要有 `caFile` 或 `clientCAFile`。证书、私钥和 CA 在配置加载期
读取并解析，错误会阻止启动。未配置 `tls` 时 ADS 保持默认 loopback 明文；
非 loopback `listen` 只有配置 TLS 才合法，跨主机部署应设置
`clientCAFile` 使用 mTLS。仅服务端 TLS 虽合法，但不校验接入方身份。

`static` 模式要求 admin 使用绝对 Unix socket。`proc.enabled=true` 时 ESGW 发现并检查 Envoy 版本，生成启动配置、记录 `/var/lib/esgw/run/proc.json`，并在管理面重启后接管仍存活的数据面。

## 四种部署组合

| 拓扑 | xDS | static |
|---|---|---|
| ESGW 托管 Envoy | 发布通过 ADS 生效，不重启 Envoy | 原子替换文件并执行 Envoy hot restart |
| 外部管理 Envoy | 外部 Envoy 连本机 ADS；ESGW 不发进程信号 | ESGW 只写文件；必须由外部管理器显式重启 Envoy |

外部 static 的“文件已生成”不表示运行中 Envoy 已生效。控制台会保留这个边界，不会冒充进程管理器。

Kubernetes discovery 只缓存查询和静态快照需要的 Service/EndpointSlice 字段。全局硬上限为 5000 个 Service、10000 个 EndpointSlice、100000 个 endpoint address；单对象端口最多 64 个，单 EndpointSlice/详情 endpoint address 最多 5000 个。超限会把 discovery 标记为 `CACHE_CAPACITY_EXCEEDED`，API 返回 503；应缩小 `disco.namespaces` 范围，而不是提高进程权限。

## 网关对象

最小 HTTP 代理由 Listener、Route、Upstream 三个对象组成，见 [`quickstart-gateway.yaml`](../packaging/examples/quickstart-gateway.yaml)。文件可含多个 `---` 分隔的对象。常用约束：

- `metadata.name` 是稳定引用名；
- Listener 端口为 1–65535，HTTPS/TLS 必须配置证书；
- Route 按规则顺序首个命中，动作只能是后端、重定向或直接响应之一；
- Upstream 的 `endpoints`、`dns`、`kubernetesService` 三选一；当前 Kubernetes UI 只把用户选定 Service 的 ready endpoints 写成一次性静态 `endpoints` 快照，`kubernetesService` 动态跟踪仍属 P2；
- 时长使用 Go duration，如 `500ms`、`15s`、`2m`。

完整协议定义见 [`design_docs/system_design/260716-1-gateway-config-protocol-v0.md`](../design_docs/system_design/260716-1-gateway-config-protocol-v0.md)。

## 使用 Graph 编辑配置

控制台的 **Configuration → Graph** 与 Objects、YAML source 是同一份草稿的
三种视图。Graph 不引入新的配置协议或配置真源：Listener、Route、Upstream、
Policy 等节点和关系最终仍写回 `dataDir/config.d/*.yaml` 的既有字段。节点
位置只是浏览器内的展示状态；拖动和自动布局不会产生配置变更，也不会写入
YAML、SQLite 或发布版本。

主图按流量方向表达关系：

- Listener → Route 表示 `Route.spec.listeners` 引用；
- HTTP Route 的 rule → Upstream 表示 `backends`，多后端边会显示配置权重；
- TCP/TLS/UDP Route → Upstream 表示 `forward.upstream`；
- Policy → Gateway/Listener/Route/rule、Certificate → Listener 是控制关系；
- redirect 与 direct response 以流量终止节点显示。

Route 流量边会直接显示 hostname/SNI、规则顺序、HTTP method 与 URL path；
header、query、regex 等复杂条件可聚焦边后在检查器中读取。Policy、Route、
Upstream、Certificate 等共享对象始终只有一个可编辑实体，多处使用以多条
引用边表达。运行中由 Envoy 展开的 RouteConfiguration、Secret 等实例只出现
在只读运行拓扑中，不会复制成新的配置对象。

推荐变更顺序：

1. 创建或选择节点，通过拖线或检查器的 **Connect to…** 建立关系。
2. 在检查器中编辑标量字段；删除边前核对将修改的 JSON path。
3. 使用 undo/redo 检查变更，然后 **Save graph** 原子保存全部 mutation。
4. 依次执行 **Validate draft**、**Review & publish**、构建 preview 并发布。
5. 到 **Effective topology** 确认 Envoy 已观察到新路径和健康 Endpoint。

保存使用草稿 `resourceVersion` 做乐观并发保护。若其他会话已修改草稿，服务
返回 409；当前画布不会被覆盖，可先下载本地变更摘要，再显式重新加载并重做
或合并。未保存的 Graph 命令不会跨浏览器刷新持久化。

键盘操作与拖拽等价：Tab 聚焦节点/边和检查器，方向键移动节点，Shift +
方向键加速，Delete 打开影响确认，Escape 清除选择；关系可完全通过检查器
连接或断开。窄于 1024px 时页面降级为语义列表与检查器，以避免依赖精细拖线。
