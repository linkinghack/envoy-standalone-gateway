# T3: 网关配置工作台与快速反代向导

- 状态: 已完成

## 执行步骤
- [x] 实现 `ConfigObjectDrawer`（表单 ↔ YAML AST 无损双向切换、实时校验错误定位、模板快速填充、`envoyPatch` 只读保护区）
- [x] 实现 `QuickProxyWizard`（基于 `POST /api/v1/config/objects/batch` 原子创建 Listener + Upstream + Route）
- [x] 实现 `RoutesPage` 与 `RouteForm`（支持 HTTP 规则增删排序、匹配/重写/权重分流/重定向/直接响应/超时重试/策略；自动识别 L4 Listener 切换为 Forward 表单）
- [x] 实现 `ListenersPage` 与 `ListenerForm`（地址/端口/协议、HTTPS TLS 托管证书 `ref:` 或文件选择、mTLS `clientCA`、ALPN、HTTP/2）
- [x] 实现 `UpstreamsPage`、`UpstreamForm` 与 `KubernetesServicePicker`（静态端点/DNS/K8s Service 发现导入、负载均衡、健康检查、上游 TLS、熔断连接配置）
- [x] 实现 `PoliciesPage` 与 `PolicyForm`（7 类策略：HeaderModifier / CORS / RateLimit / JWT / ExtAuth / IPAccess / BasicAuth）
- [x] 实现 `GatewayPage` 与 `GatewayForm`（AccessLog、HTTP 默认值、全局策略）
- [x] 实现 `YamlWorkspacePage`（多文件草稿编辑器、原生专家模式 `sourceType=native`、`EnvoyResources`、编译产物 IR JSON / Static YAML 导出）
