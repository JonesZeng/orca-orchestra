# Orchestra for Orca

> **非官方社区插件。** Orchestra 由社区贡献者独立维护，并非 Stably / Orca 官方产品。

**在一个安静、可自由缩放的面板里，看清并掌控每一个 Orca 编排运行。**

[![Version](https://img.shields.io/badge/version-0.3.0-59636e?style=flat-square)](https://github.com/JonesZeng/orca-orchestra/releases)
[![License](https://img.shields.io/badge/license-MIT-59636e?style=flat-square)](LICENSE)
[![Orca](https://img.shields.io/badge/Orca-%E2%89%A5%201.4.291-59636e?style=flat-square)](https://github.com/stablyai/orca)

![Orchestra v0.3.0：Calm Editorial 实时编排 DAG 与统一写入预览面板](assets/cover.png)

Orchestra 将整个 Orca 多 Agent 编排过程整合到一个面板中：支持无限平移缩放的任务 DAG 画布、可拖拽和独立隐藏的三栏布局、按宿主隔离的 Run 隐藏与恢复、当前工作区自动锚定与一键聚焦、带去重提醒的状态栏摘要，以及先预检、先预览、确认后执行并记录持久化 `requestId` 回执的统一操作面板。

## 安装

**需要 Orca 桌面版 1.4.291 或更新版本。**

1. 打开 **设置 → 插件**，确保插件功能已开启。
2. 选择 **添加插件 → 从 Git URL…**，输入：
   `https://github.com/JonesZeng/orca-orchestra.git#v0.3.0`
3. 审阅 **trusted-worker** 权限及最小能力清单并批准，随后在右侧边栏打开 **Orchestra**。

Orca 会从仓库归属自动推导插件 ID（`joneszeng.orchestra`），已有 `v0.2.x` 用户可无缝原地升级。

## v0.3.0 核心升级

- **无限平移缩放 DAG 画布（纵向 / 横向）。** 拖拽平移、以鼠标为中心的滚轮/触控板缩放（`35%–220%`）、双击空白或按 `0` 自动全图适配（零裁切）、可交互单色缩略图。
- **可拖拽三栏分隔条与全屏画布模式。** 自由调节左侧 Run 列表（`160–340px`）与右侧操作面板（`280–560px`）宽度，双击分隔条重置；支持独立隐藏左侧（`[`）与右侧（`]`）获得 100% 全幅 DAG 画布。
- **按宿主隐藏与恢复 Run（Issue #2）。** 按本机或各已保存服务器独立隐藏已完成或干扰 Run，并在折叠区一键恢复，持久化保存在 `storage:own`。
- **统一操作与写入预览面板。** 单页完成依赖查看、待决策审批、就绪任务派发、Worker 高优先级干预、新建 Run/任务、实时 Worker 输出查看以及持久化 `requestId` 回执查询。
- **当前工作区双向锚定与一键聚焦。** 自动识别当前 Orca 工作区对应的编排任务，支持在 DAG 上一键 **定位** 或跨本机/配对主机 **聚焦** 目标终端与工作区。
- **全局“下个待处理”跳转（`Mod+Alt+Shift+O`）与状态栏。** 在 Orca 任意位置按快捷键轮巡待决策门与失败任务；配套轻量状态栏摘要与去重桌面通知（启动、重载或切换宿主时绝不重放历史记录）。
- **窄侧栏自适应模式（`< 520px`）。** 自动切换为按优先级分组的纵向 **流程** 视图（内联决策与写入预览），支持 **流程 | 画布** 切换（400px 宽度下仍可完整平移缩放）与全高抽屉详情（按 `Esc` 关闭）。
- **独立轻量源码仓库。** 彻底解耦 Orca 主仓构建，新增代码零外部 npm 运行时依赖（仅保留经验证的 `worker/orchestra-remote.cjs` 端到端加密远程客户端）。

## 快捷键

| 快捷键 | 作用域 | 功能 |
| --- | --- | --- |
| `Mod+Alt+Shift+O` | 全局（Orca） | 聚焦下一个待决策门或失败任务（`orchestra.nextAttention`） |
| `[` | 面板内 | 隐藏 / 显示左侧 Run 列表 |
| `]` | 面板内 | 隐藏 / 显示右侧操作与预览面板 |
| `0` | 面板内 | 将整个 DAG 自动适配到当前视口 |
| `Escape` | 窄侧栏 | 关闭滑出式详情抽屉 |

## 权限清单（最小权限原则）

Orchestra 不申请 `terminal:send`、`agent:launch` 或 `workspace:create`：

| 权限 | 用途 |
| --- | --- |
| `workspace:read` | 读取当前工作区上下文及跨主机工作区列表，用于自动锚定 |
| `workspace:write` | 仅在点击 **聚焦** 或触发 **下个待处理** 时调用 `workspace.open` / `terminal.focus` |
| `agent:read` | 订阅 `agent.status.changed` 事件及时刷新状态 |
| `notifications:show` | 可选的去重桌面通知，仅在新出现的待决策门或失败任务时提醒一次 |
| `storage:own` | 保存按宿主隔离的隐藏 Run、分栏宽度、显隐状态、DAG 方向与已通知去重键 |
| `settings:own` | 读取插件配置（通知开关、刷新间隔、默认 DAG 方向） |

## 访问的数据与隐私说明

Orchestra 仅在本地 Orca 环境中运行，**无遥测、无埋点、无任何外部网络请求**：

- **Worker 读取的本地文件：**
  - `<orca-user-data>/orca-runtime.json` — 只读，严格按父进程 PID 与 `runtimeId` 匹配，用于连接当前 Orca 本地运行时套接字。
  - `<orca-user-data>/orca-environments.json` — 仅在使用“已保存远程服务器”时只读列出与连接用户在 **设置 → 远程 Orca 服务器** 中已配对的节点，从不写入或扫描网络。
- **严格的运行时 RPC 白名单（`worker/orchestra-gateway.mjs`）：**
  - 只读 RPC：`status.get`、`orchestration.runList`、`orchestration.runShow`、`orchestration.taskList`、`orchestration.gateList`、`orchestration.workerList`、`orchestration.workerRead`、`orchestration.requestShow`（及 `dryRun: true` 的 `orchestration.dispatch`）。
  - 确认写入 RPC（必须先经预览、按面板+宿主 `status.get` 预检及持久化 `requestId`）：`orchestration.runCreate`、`orchestration.taskCreate`、`orchestration.dispatch`、`orchestration.send`、`orchestration.gateResolve`。
- **绝不向面板泄露凭据：** 配对令牌、设备令牌、端点地址、主机公钥与本地运行时认证令牌仅留在 Worker 进程内，绝不会发送到 `src/panels/orchestra.html`。
- **IPC 预算保护：** 所有 Worker 响应严格限制在 `240 KiB` 以内（远低于 Orca 的 `512 KiB` IPC 上限）。
- 完整安全说明请阅读 [docs/SECURITY.md](docs/SECURITY.md)。

## 本地开发与验证

```sh
orca plugin types . --json
npx tsc --noEmit
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
node scripts/audit-ui.mjs
```

更多说明见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

[English](README.md)
