# `dsh-general-knowledge-assist`

[English](./README.md) | 简体中文

DeepSeek Harness (DSH) 插件与配套 Skill，面向“从零系统学习一个陌生领域”的新手场景。

---

## 功能概览

### 1. 前端学习工作室（`src/client/` → `lib/client.js`）

点击左侧导航栏 **「知识学习助手」** 后，右侧主区域切换为完整学习工作室界面：

- **保留原版 DSH 顶部工具栏**：在左侧学习视图（**`Excalidraw`** / **`文本`**）旁保留 **「对话」**、**「轨迹」**、**「上下文」**、**「编队」** 原生标签页；切换至原生标签时复用 DSH 原生会话内容与底部输入框。
- **Excalidraw 本地画布视图**：内嵌本地运行的 Excalidraw 白板服务，与自动注册的 `excalidraw` MCP 服务通过 WebSocket 实时联动；支持在顶部工具栏加载、新建、保存、同步与清空画布，底部灵动岛对话框在模型运行期间显示运行状态并支持中止。
- **文本视图与右侧标题树**：展示工作区 Markdown 笔记或当前对话纯文本输出，右侧自动构建多级可折叠标题树（点击平滑跳转 + 滚动高亮）；默认隐藏模型思考过程，支持预览/编辑、新建与保存工作区笔记。
- **原生审批与提问交互保留**：`Excalidraw` 与 `文本` 视图底部的模型对话框均支持模型/推理强度选择，遇到需要用户手动审批或提问的操作时，直接复用 DSH 原生交互逻辑在对话框上方弹出审批/提问卡片。
- **客户端 UI 多语言映射（`src/client/i18n.ts`）**：所有界面按钮、标签与菜单文案均通过 `i18n.ts` 集中映射，默认中文（`zh`）并提供完整英文（`en`）版本。
- **右上角工作区管理**：提供 **「选择工作区」** 下拉菜单；选择不在 DSH 工作区管理中的会话或本地目录时，自动调用 DSH 工作区服务将其加入管理。所有笔记（`.md`）与画布（`.excalidraw`）均严格创建并保存在用户指定的工作区内。

### 2. 自动依赖安装

用户只需显式安装本 DSH 插件，无需手动安装 Excalidraw 或 MCP 服务：

- `package.json` 的 `dependencies` 已声明 `@excalidraw/excalidraw` 与 `mcp-excalidraw-server`，安装插件时自动拉取到本地。
- 插件宿主启动后自动拉起本地 Excalidraw Canvas 服务（默认 `127.0.0.1:3092`），并通过 `ctx.mcpManager.register('excalidraw', ...)` 自动注册本地 stdio MCP 服务，同时将 `EXCALIDRAW_EXPORT_DIR` 严格锁定在当前工作区目录。

### 3. 教学工具与双层状态持久化

- **6 个模型工具（`src/tools/`）**：`edu_diagnose`、`edu_plan`、`edu_teach`、`edu_notes`、`edu_quiz`、`edu_progress`，配合内置 Skill（`skills/learning-coach/SKILL.md`）实现诊断 → DAG 大纲 → 费曼讲解 → 笔记落盘 → 测验通关闭环。
- **跨会话与工作区持久化**：所有学习产物严格写入 `<workspace>/<notesDir>/`（含 `diagnosis.json`、`syllabus.md`、`notes.md`、`quizzes.md` 与 `diagrams/*.excalidraw`），拒绝路径穿越（`../`）与绝对路径逃逸。

### 4. 共享工具模块（`utils/`）

- **`utils/getModels.ts`**：跨浏览器与 Node 宿主的模型目录查询工具，依次通过 DSH Client RPC、Node Host `ctx.llm` 与 `/api/learning-coach/models` 获取已配置模型及全局默认选择。
- **`utils/onnx-downloader.ts`**：基于 Node 内置模块的断点续传 ONNX 模型下载器，支持 HTTP Range 续传、`ETag`/`If-Range` 校验、SHA-256 完整性校验、`fsync` 原子落盘与多文件并发下载。

---

## 配置项（`cordis.patch.yml`）

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `notesDir` | `edu-notes` | 工作区相对目录，所有课程笔记限定在此目录内 |
| `diagramsDir` | `diagrams` | `notesDir` 下存放 `.excalidraw` 画布文件的子目录 |
| `maxQuizQuestions` | `6` | 单次 `edu_quiz` 允许的最大题目数（1–50） |
| `passRatio` | `0.8` | 模块通关测验最低得分率（`(0, 1]`） |
| `excalidrawHost` | `127.0.0.1` | 本地 Excalidraw 服务监听地址 |
| `excalidrawPort` | `3092` | 本地 Excalidraw 首选端口（`0` 表示自动分配空闲端口） |
| `excalidrawAutoStart` | `true` | 插件加载后是否自动启动本地 Excalidraw 服务 |
| `excalidrawMcpEnabled` | `true` | 是否自动向 DSH `mcpManager` 注册 `excalidraw` MCP 服务 |
| `teachingProtocolOverride` | `undefined` | 可选，整体替换内置 `SKILL.md` 教学协议正文 |

---

## 模块化目录结构

```text
src/
├── index.ts                          # Host Cordis 插件入口
├── config.ts                         # 配置校验与默认值解析
├── path-guard.ts                     # 严格的工作区路径边界防护
├── storage.ts                        # 课程 Markdown / JSON 持久化
├── services/
│   ├── excalidraw-manager.ts         # 本地 Excalidraw 服务 + MCP 自动注册
│   └── workspace-api.ts              # 限域 `/api/learning-coach/*` HTTP 路由
├── tools/                            # 6 个 `edu_*` 模型可调用工具
└── client/
    ├── index.tsx                     # Client Cordis 插件入口
    ├── i18n.ts                       # 客户端 UI 按钮与标签中英文映射（默认中文）
    ├── sidebar.tsx                   # 侧边栏图标与 main / session-shell 槽位注册
    ├── types.ts                      # 前端共享 TypeScript 类型定义
    ├── styles.ts                     # 作用域隔离的主题自适应样式表
    ├── services/
    │   └── dsh-bridge.ts             # DSH sessions / workspaces / conversation 桥接层
    ├── utils/                        # 可复用通用组件与纯工具函数
    │   ├── api-client.ts             # 类型化前端 API 请求封装
    │   ├── dropdown.tsx              # 支持单选/多选的无障碍下拉菜单
    │   ├── icons.tsx                 # 轻量级 SVG 图标组件
    │   └── markdown-outline.tsx      # 标题树解析与安全 Markdown 渲染器
    └── components/                   # 工作室领域 UI 组件
        ├── LearningCoachWorkspace.tsx
        ├── TopToolbar.tsx
        ├── ExcalidrawStudioView.tsx
        ├── TextStudioView.tsx
        ├── HeadingTree.tsx
        ├── ModelComposerBar.tsx
        ├── PendingInteractionDock.tsx
        └── NativeDshViewHost.tsx
utils/
├── index.ts                          # 共享工具聚合导出
├── getModels.ts                      # 跨端 DSH 已配置模型目录查询
└── onnx-downloader.ts                # 断点续传与 SHA-256 校验 ONNX 下载器
```

---

## 构建与测试

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
