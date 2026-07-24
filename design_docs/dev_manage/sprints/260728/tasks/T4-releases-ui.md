# T4：发布中心、版本历史与回滚 UI

## 目标

完成 preview→validation→publish→confirmation 主路径和线性版本/diff/compiled/rollback 工作台。

## 步骤

1. Releases 路由与导航；2. preview/阶段状态；3. 历史分页与详情；4. 双 diff/source/compiled；5. 回滚二次确认与轮询；6. responsive tests。

## 进展

- 已完成第一阶段：新增 `/releases` 路由和主导航；以 Operate 工作台方式实现 Draft → Preview → Delivery → Confirmation 阶段轨道。
- 已完成第一阶段：接入 `/config/preview` 的 token/diagnostics/source diff/resource diff 摘要、版本分页列表、版本详情、source snapshot、compiled JSON、source/resources 双 diff、publish run 状态与 timeout recheck。
- 已完成第一阶段：新增 rollback 二次确认，区分恢复到 draft 与恢复并发布；发布和回滚成功后失效 `config` query 域，进行中 publish run 以 5 秒间隔轮询。
- 已完成第二阶段：新增 Playwright mocked API fixture，桌面/移动均覆盖 Releases 页面加载、preview 交互、effective confirmation 和版本证据显示。
- 已完成第二阶段：版本历史按 10 条分页，显式展示当前页/总页数和上一页/下一页状态，切页后自动选择该页首个版本。
- 已完成真实后端联动：desktop/mobile 均在实际 static 管理 API 上完成 preview（返回 `mode=static`）→ preview-token publish → M-STATE 确认 → 历史选择 → force 二次确认回滚并发布 → 再次确认；fixture 最终验证五个版本 `parentId` 连续且新版本记录 `rollbackOf=1`。
- 真实联调修正了三项 mock 未暴露的问题：客户端不再硬编码 xDS 模式；回滚确认请求与“覆盖当前草稿”语义一致地携带 `force=true`；publish/rollback 成功后自动选择响应中的新版本，避免继续展示旧版本确认状态。
- 历史 compiled/resource diff 省略 mode 时改为使用目标版本记录的 mode，不受当前进程或客户端默认值影响；API 回归覆盖 recorded static mode 与显式 xDS override。

## 设计决策与边界

- Releases 不复制配置编辑器；Draft 仍在 Configuration 页面维护，Releases 只负责预览、证据、交付和历史恢复。
- 版本详情默认展示 source，compiled 与双 diff 通过同一证据面板切换；没有 parent 的首个版本明确显示无 diff，而不发起无效请求。
- `EFFECTIVE` 使用 healthy 色，`CONFIRMING`、`PUBLISHING` 和 `TIMEOUT` 不伪装成成功；timeout 只提供显式 recheck。
- rollback 不覆盖历史版本，服务端创建新 draft/version；UI 将 publish 与 restore-to-draft 作为两个明确动作。

## 验证证据

- `npm run typecheck`
- `npm run test -- --run`（11 tests）
- `npm run build`
- `LD_LIBRARY_PATH=/tmp/esgw-playwright-libs-4398/root/usr/lib/x86_64-linux-gnu npm run e2e`（7 passed，1 desktop-only skip；Releases desktop/mobile 均通过）。
- `node /home/linking/.agents/skills/impeccable/scripts/detect.mjs --json web/src/pages/configuration-page.tsx web/src/pages/releases-page.tsx web/src/features/config/schema-form.tsx web/src/styles/globals.css` 返回 `[]`。
- `e2e/s10-local/run.sh`：官方 Envoy v1.39.0 + embedded console 下 desktop/mobile 4 tests 全通过；真实发布/确认/历史/回滚各两种视口均通过。
