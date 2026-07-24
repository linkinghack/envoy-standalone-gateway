# T4：Upstream Kubernetes 静态快照 UI

## 目标

在 Upstream 表单提供 Service/端口搜索，把当前 ready endpoints 明确保存为平台中立静态列表。

## 步骤

1. 加 environment/candidate query；2. 设计搜索与端口选择；3. 预览 endpoint 快照；4. 原子替换 endpoint source；5. disabled/degraded/empty/error；6. desktop/mobile tests。

## UX 约束

- 使用 `$impeccable` Operate 模式并保持现有控制台视觉语言；
- 文案明确“不自动跟踪”，确认前展示将覆盖现有 endpoint source；
- 不把 `kubernetesService` 写入草稿，不隐藏零 ready endpoint 风险；
- 普通 Upstream 编辑在非 k8s 环境不增加认知负担。

## 进展

- 已完成：按 `$impeccable` Operate 模式保留现有 Configuration 视觉语言，在 Upstream 表单前加入按需展开的内联辅助面板；非 k8s disabled 时不显示，不增加普通编辑认知负担。
- 已完成：active 状态支持 namespace、Service 搜索、端口与 endpoint 预览；degraded 显示原因/重试，零 ready endpoint 明确阻止应用。
- 已完成：应用动作只修改未保存表单，清除 `dns`/`kubernetesService` 并写入平台中立静态 `endpoints`；文案明确后续 Kubernetes 变化不会自动跟踪。
- 已完成：纯函数、active/degraded QueryClient 交互和 Playwright desktop/mobile 保存请求 body 均验证，确保不写 P2 动态引用。

## 验证

- `npm run typecheck`
- `npm run test`：15 tests passed
- `npm run build`
- Playwright：11 passed / 1 expected skip；新增快照旅程 desktop/mobile 2 passed
- Impeccable detector：`[]`

以上验证均通过。
