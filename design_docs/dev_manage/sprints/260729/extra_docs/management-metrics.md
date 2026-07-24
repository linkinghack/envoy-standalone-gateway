# 管理面 Prometheus metrics 运行契约

## 1. 端点边界

| 端点 | 鉴权 | 内容 | 目标语义 |
|---|---|---|---|
| `GET /metrics` | 匿名 | esgw 管理面、Go runtime、当前进程 | 抓取 esgw Pod/进程 |
| `GET /api/v1/envoy/stats/prometheus` | 管理会话 | Envoy `/stats/prometheus` 原样流式透传 | 抓取同一拓扑中的 Envoy 数据面 |

两个端点不得合并：`/metrics` 不出现 `envoy_*`，Envoy 透传不增加 esgw label。`/metrics` 与 health probe 共用 management HTTP listener；生产部署必须通过 loopback、Service/NetworkPolicy 或外部访问控制限制抓取来源，不能因端点匿名而把 management listener 暴露到不可信网络。

## 2. 稳定指标与口径

| 指标 | 类型 | labels | 口径 |
|---|---|---|---|
| `esgw_build_info` | gauge | `version` | 当前二进制版本，恒为 1 |
| `esgw_process_start_time_seconds` | gauge | 无 | esgw 进程启动 Unix 时间 |
| `go_*`、`process_*` | Go/process collectors | collector 固定 labels | 官方 client_golang collectors |
| `esgw_http_requests_total` | counter | `operation`,`method`,`status_class` | 每个 OpenAPI operation 完成一次递增；panic 记 5xx |
| `esgw_http_request_duration_seconds` | histogram | `operation`,`method` | 从进入 operation middleware 到响应完成 |
| `esgw_publish_runs_total` | counter | `mode`,`state` | 仅持久化终态：`VALIDATE_FAILED`,`PUBLISH_FAILED`,`EFFECTIVE`,`TIMEOUT` |
| `esgw_publish_confirm_duration_seconds` | histogram | `mode` | publish run 创建至 M-STATE 正面确认 EFFECTIVE |
| `esgw_envoy_admin_requests_total` | counter | `endpoint`,`result` | M-STATE 对固定只读 admin 端点的成功/失败 |
| `esgw_envoy_admin_request_duration_seconds` | histogram | `endpoint` | 包含连接、读取和状态检查时间；Prometheus 透传包含 copy 时间 |
| `esgw_discovery_status` | one-hot gauge | `state` | `disabled`,`degraded`,`active` 中恰有一个为 1 |
| `esgw_discovery_cached_services` | gauge | 无 | informer cache 中 Service 对象数 |
| `esgw_discovery_cached_ready_endpoints` | gauge | 无 | 按 namespace/Service/address 去重的 ready endpoint 地址数 |
| `esgw_discovery_sync_total` | counter | `result` | informer cache sync 的 `success`/`error` 次数 |

HTTP `operation` 只接受 `internal/api/contract.Operations` 中的 operation ID；其他输入归一为 `unknown`。所有其他业务 labels 也有封闭白名单。指标禁止包含原始 URL、用户名、namespace、Service、配置资源名、错误文本、request ID 或配置内容。

## 3. 抓取示例

```yaml
scrape_configs:
  - job_name: esgw-management
    metrics_path: /metrics
    static_configs:
      - targets: ["127.0.0.1:18000"]
```

Kubernetes 部署应把 target 替换为 management Service，并只允许 Prometheus 所在 namespace/Pod selector 访问该端口。T6 Helm chart 的 ServiceMonitor/NetworkPolicy 边界以本契约为输入，但首版 chart 不强依赖 Prometheus Operator CRD。

## 4. 示例告警

```yaml
groups:
  - name: esgw-management
    rules:
      - alert: ESGWManagementHTTP5xx
        expr: sum(rate(esgw_http_requests_total{status_class="5xx"}[5m])) > 0
        for: 5m
        labels: {severity: warning}
        annotations:
          summary: esgw management API is returning 5xx responses

      - alert: ESGWPublishFailures
        expr: increase(esgw_publish_runs_total{state=~"VALIDATE_FAILED|PUBLISH_FAILED|TIMEOUT"}[15m]) > 0
        labels: {severity: warning}
        annotations:
          summary: esgw observed a failed or unconfirmed publish run

      - alert: ESGWDiscoveryDegraded
        expr: esgw_discovery_status{state="degraded"} == 1
        for: 10m
        labels: {severity: warning}
        annotations:
          summary: Kubernetes discovery remains degraded

      - alert: ESGWEnvoyAdminUnavailable
        expr: sum(rate(esgw_envoy_admin_requests_total{result="error"}[5m])) > 0
        for: 5m
        labels: {severity: warning}
        annotations:
          summary: esgw cannot reliably read Envoy admin endpoints
```

告警表达式不按 operation、endpoint 之外的动态业务维度聚合，避免将用户配置规模转化为 Prometheus cardinality。
