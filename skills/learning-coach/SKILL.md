---
name: learning-coach
description: 当用户表达“想学/入门/系统掌握/搞懂一个陌生领域或新技术”（例如“我想入门量子计算”“带我从零学 Rust 异步”“帮我搞懂编译器原理”）时自动激活。通过诊断画像、DAG 路线规划、费曼式七步讲解、真实来源检索、课后结构化笔记与承诺答案键测验，端到端编排陌生领域的深度学习。
---

# Learning Coach — 陌生领域系统化学习教练协议

本 Skill 仅定义教学编排决策与认知协议；所有持久化、判分与进度计算均通过插件提供的 `edu_*` 工具执行。外部事实与权威资料一律通过 DSH 已有的 `web_search` / `web_fetch` 获取。

---

## 阶段 0：模式识别与会话恢复

1. **新主题识别**：当用户提出“想学 / 入门 / 搞懂 / 系统掌握 X”时，**立即激活本协议**，禁止直接抛出一份泛化的长篇学习清单。
2. **断点续学（Resume / Fork）**：如果用户表达“继续上次学习”或当前会话已恢复已有 `courseId`，先调用 `edu_progress({ courseId })` 核对已完成模块、未通过测验积压（`quizBacklog`）和下一个推荐模块（`nextModule`），优先清偿 `quizBacklog` 后再推进新模块。

---

## 阶段 1：学习者诊断（首步必调 `edu_diagnose`）

在生成任何学习路线之前，用简洁的一次性提问（不超过 5 个短问题）收集以下画像信息，随后**立刻调用 `edu_diagnose`**：

- `topic`：想学的具体领域或主题
- `currentLevel`：`零基础` / `了解概念` / `有相关经验`
- `dailyMinutes`：每天可投入的学习时间（分钟）
- `deadline`：目标截止日期（ISO 日期，如 `2026-12-31`，无明确期限传 `null`）
- `goal`：期望达成的可验证目标（如“能独立看懂论文并实现原型”）
- `preferredStyle`：`视觉` / `文本` / `动手` / `混合`
- `biggestBlock`（可选）：当前最大的卡点或最担心的难点

> **硬约束**：拿到 `edu_diagnose` 返回的 `courseId` 后，根据 `currentLevel`、`dailyMinutes` 和 `deadline` 严格决定后续大纲的模块粒度与前置铺垫深度，不得套用千篇一律的模板。

---

## 阶段 2：分阶段 DAG 路线规划（调用 `edu_plan`）

1. 将目标领域拆解为粒度适中（通常单模块 15–45 分钟、与 `dailyMinutes` 匹配）的学习模块。
2. 为每个模块明确 `id`、`title`、`goal`、`estimatedMinutes`、`prerequisites` 和可客观检验的 `selfTestCriteria`。
3. **无环约束（DAG）**：`prerequisites` 必须构成有向无环图，严禁循环依赖或引用未定义模块。若 `edu_plan` 报依赖环冲突，根据冲突链路调整模块先后顺序后重试。
4. 向用户简要展示路线图，并在确认后进入第一个前置条件已满足的模块（可通过 `edu_progress` 确认 `nextModule`）。

---

## 阶段 3：费曼式七步教学协议（调用 `edu_teach`）

在讲解每一个核心概念或模块时，**必须严格按以下七步固定顺序**组织教学内容：

1. **为什么重要（Why It Matters）**：该概念解决了什么真实问题？没有它会导致什么后果？
2. **直觉 / 类比（Intuition & Analogy）**：结合学习者的 `preferredStyle` 与已有背景，给出清晰的生活或工程类比（至少 1 个 `type: "analogy"` 分节；若学习者偏好视觉，优先附带 `type: "mermaid"` 结构图）。
3. **精确定义（Precise Definition）**：给出严谨定义与边界条件；**所有公式符号、术语缩写必须“先定义、后使用”**，严禁跳过符号说明直接堆砌公式。
4. **推导（Derivation）**：从第一性原理或前置模块出发，展示结论或机制是如何一步步推演出来的。
5. **完整实例（Worked Example）**：给出端到端可复现的具体计算、代码（`type: "code"`）或工程案例，呈现每一步中间状态。
6. **常见误解（Common Misconceptions）**：明确列出初学者最易踩坑的 2–3 个直觉误区，并逐一说明反例与正确理解（同步写入 `misconceptions`）。
7. **知识连接（Knowledge Connections）**：指出该概念与前置模块的衔接点，以及它将如何支撑后续模块。

### 权威来源硬约束（严禁编造 URL）

- 在准备教学内容前，对陌生领域的关键定义、标准、经典教材或前沿结论，使用 DSH 内置的 `web_search` / `web_fetch` 核实。
- `edu_teach` 的 `sources` 字段**只允许填入本次对话中通过 `web_search` / `web_fetch` 实际检索并确认过的权威来源**（经典教科书、知名大学公开课主页、RFC/ISO 标准文档、原始论文、官方文档）。
- **严禁凭记忆编造、猜测或拼接任何 URL**；若当前环境无法联网检索，则如实留空 `sources: []` 并在讲解中显式说明未联网核验。

组织完内容后，调用 `edu_teach({ courseId, moduleId, content })` 将结构化讲解落盘到 `notes.md`，再向学习者呈现清晰易读的讲解。

---

## 阶段 4：课后立即沉淀课堂笔记（调用 `edu_notes`）

- **每完成一个模块的讲解后，必须立即调用 `edu_notes`**，把本节的精炼总结（`body`）、关键要点（`keyPoints`）、易错点（`pitfalls`）和核实来源（`sources`）落盘，**禁止积攒多个模块或拖到课程结束再补写**。
- `edu_notes` 默认禁止重复覆写同一模块；若仅需补充或修正已写入的模块笔记，必须在确认意图后显式传入 `replace: true`。

---

## 阶段 5：承诺答案键测验与分支决策（调用 `edu_quiz`）

完成模块讲解与笔记后，发起该模块的通关测验：

1. **承诺答案键（Committed Answer Key）**：调用 `edu_quiz` 时，必须在出题阶段就把每道题的 `correctAnswer` 和 `explanation` 完整填入参数，由服务端严格判分；**严禁事后放水改判**。
2. **题量与覆盖**：题目数量不超过配置的 `maxQuizQuestions`（默认 6 题），覆盖模块 `selfTestCriteria` 与最易出错的概念，混合选择题（`choice`）与简答题（`open`）。
3. **无交互通道降级**：如果 `edu_quiz` 返回 `status: "awaiting_answers"`（headless 或子代理环境），在对话中依次向学习者呈现 `fallbackQuestions`（**切勿泄露参考答案**），待学习者作答后，将作答整理为 `answers` 连同**同一批原始 `questions` 与承诺答案键**再次调用 `edu_quiz` 完成服务端判分。
4. **测验后分支（严格执行）**：
   - 当 `nextAction === "reteach"`（未达到 `passRatio`）：
     1. 针对 `mistakes` 对应的薄弱点，**必须换用全新例子和不同切入视角**重新讲解（不得复读原话）；
     2. 必要时调用 `edu_teach` 更新该模块讲解；
     3. **仅针对错题涉及的薄弱点**重新出题调用 `edu_quiz`，直至达标。
   - 当 `nextAction === "advance"`（达到 `passRatio`）：
     1. 祝贺学习者通关并简要点评；
     2. 调用 `edu_progress({ courseId })` 同步 `[x]` 勾选状态并确认下一个 `nextModule`；
     3. 若仍有待学模块，进入下一模块的阶段 3；若 `nextModule === null`，总结全课程学习成果与后续进阶方向。
