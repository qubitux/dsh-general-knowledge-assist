# `dsh-general-knowledge-assist`

DeepSeek Harness (DSH) 插件与配套 Skill，面向“从零系统学习一个陌生领域”场景。

## 架构概览

- **插件（`src/index.ts` → `lib/index.js`）**：注册 6 个 `edu_*` 模型工具，负责诊断画像、DAG 大纲校验、教学内容与课堂笔记落盘、承诺答案键测验判分与进度同步。插件本身不发起任何网络请求，外部权威资料均由模型通过 DSH 内置 `web_search` / `web_fetch` 获取。
- **Skill（`skills/learning-coach/SKILL.md`）**：纯指令性教学协议（`name: learning-coach`），按需加载，编排诊断 → DAG 规划 → 费曼七步讲解 → 课后笔记 → 测验后分支（`reteach` / `advance`）。
- **双层状态持久化**：
  - **会话级状态**：自定义日志事件 `edu/mode`（last-one-wins），在 session `resume` / `fork` 时从日志折叠恢复，并自动重新声明 `ctx.sandboxPolicy.registerWritableRoot`。
  - **跨会话产物**：写入工作区 `<notesDir>/<course-slug>/` 下的 `diagnosis.json`、`syllabus.md`、`notes.md`、`quizzes.md`，严格拒绝路径穿越（`../`）和绝对路径。
- **轻量 Web UI 卡片（`src/client/index.tsx` → `lib/client/index.js`）**：通过 `ctx.slots.inject('tool.call.toolview', ...)` 为 `edu_teach` 和 `edu_quiz` 提供轻量状态卡片；无 Web UI 环境自动降级为工具 `output.render` 文本摘要。

## 配置项（`cordis.patch.yml`）

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `notesDir` | `edu-notes` | 工作区相对路径，所有课程产物严格限定在此目录下 |
| `maxQuizQuestions` | `6` | 单次 `edu_quiz` 允许的最大题目数（1–50） |
| `passRatio` | `0.8` | 模块通关测验最低得分率（`(0, 1]`） |
| `teachingProtocolOverride` | `undefined` | 可选，用自定义 Markdown 协议整体替换内置 `SKILL.md` 正文 |

## 构建与测试

```bash
pnpm install
pnpm run build
pnpm test
```

## Furture Glogs
1. PgVector, Sqlite, PgSQL
2. 费曼协议组织的结构化教学内容
3. 长期记忆，艾宾浩斯记忆法
4. 引入变量因素，来判断