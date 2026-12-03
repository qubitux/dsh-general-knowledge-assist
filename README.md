# `dsh-general-knowledge-assist`

English | [简体中文](./README_ZH.md)

A DeepSeek Harness (DSH) plugin and bundled Skill designed to coach beginners learning any unfamiliar domain from scratch.

---

## Features

### 1. Frontend Learning Studio (`src/client/` → `lib/client.js`)

Clicking the **Learning Coach** entry on DSH's left sidebar opens the full Learning Coach Studio:

- **Preserved DSH Top Toolbar**: Combines the **Excalidraw** and **Text** learning views alongside native DSH **Chat**, **Trajectory**, **Context**, and **Fleet** tabs, reusing DSH's native session views and composer when native tabs are active.
- **Local Excalidraw Canvas View**: Embeds a local Excalidraw canvas server synced over WebSocket with the auto-registered `excalidraw` MCP server. Includes toolbar actions to load, create, save, sync, and clear scenes, paired with a floating LLM composer bar showing live running status and cancel controls.
- **Text View with Collapsible Heading Tree**: Displays workspace Markdown notes or visible assistant output (with model thinking/reasoning hidden by default), paired with an auto-generated multi-level heading outline on the right featuring smooth jump-to-heading scrolling and active-section highlighting, plus preview/edit and note creation/saving.
- **Native DSH Approval & Question Prompts**: Both Excalidraw and Text views provide a floating Dynamic Island composer with configured LLM and reasoning-effort pickers, rendering DSH's native manual approval and user-question cards directly above the input bar whenever required.
- **Client UI Localization (`src/client/i18n.ts`)**: Maps all UI buttons, tabs, labels, badges, and menu items centrally with Chinese (`zh`) as the default locale and complete English (`en`) equivalents.
- **Workspace Selector & Strict Confinement**: The top-right workspace selector switches DSH-managed workspaces, opens local directories, and automatically registers any unmanaged session's directory into DSH workspace management. All created notes (`.md`) and diagrams (`.excalidraw`) are strictly confined inside the active workspace.

### 2. Automatic Dependency Installation

Users only need to install this DSH plugin—no manual Excalidraw or MCP setup is required:

- `@excalidraw/excalidraw` and `mcp-excalidraw-server` are declared in `package.json` `dependencies` and installed automatically.
- On startup, the host plugin launches the local Excalidraw canvas service (default `127.0.0.1:3092`) and registers the bundled stdio `excalidraw` MCP server via `ctx.mcpManager.register('excalidraw', ...)`, locking `EXCALIDRAW_EXPORT_DIR` strictly to the active workspace directory.

### 3. Teaching Tools & Persistent Course State

- **Six Model-Callable Tools (`src/tools/`)**: `edu_diagnose`, `edu_plan`, `edu_teach`, `edu_notes`, `edu_quiz`, and `edu_progress`, paired with the bundled Skill (`skills/learning-coach/SKILL.md`) for a structured diagnose → DAG syllabus → Feynman explanation → persisted notes → mastery quiz loop.
- **Workspace-Confined Persistence**: All learning artifacts are written strictly inside `<workspace>/<notesDir>/` (`diagnosis.json`, `syllabus.md`, `notes.md`, `quizzes.md`, and `diagrams/*.excalidraw`), rejecting path traversal (`../`), NUL bytes, and absolute-path escapes.

### 4. Shared Utilities (`utils/`)

- **`utils/getModels.ts`**: Browser- and Node-safe helper for retrieving the user's configured LLMs and global default selection via DSH Client RPC, Host `ctx.llm`, or the `/api/learning-coach/models` HTTP fallback.
- **`utils/onnx-downloader.ts`**: Zero-dependency, crash-safe resumable ONNX model downloader with HTTP Range resume, `ETag`/`If-Range` validation, SHA-256 verification, `fsync` + atomic rename commits, and concurrent multi-file bundle downloads.

---

## Configuration (`cordis.patch.yml`)

| Field | Default | Description |
| --- | --- | --- |
| `notesDir` | `edu-notes` | Workspace-relative root directory confining all course artifacts |
| `diagramsDir` | `diagrams` | Subdirectory under `notesDir` for saved `.excalidraw` scenes |
| `maxQuizQuestions` | `6` | Maximum number of quiz questions per `edu_quiz` call (`1–50`) |
| `passRatio` | `0.8` | Minimum passing score ratio in `(0, 1]` before marking a module complete |
| `excalidrawHost` | `127.0.0.1` | Local bind host for the bundled Excalidraw canvas server |
| `excalidrawPort` | `3092` | Preferred local TCP port (`0` allocates any available port) |
| `excalidrawAutoStart` | `true` | Automatically start the local Excalidraw service on plugin load |
| `excalidrawMcpEnabled` | `true` | Automatically register the bundled `excalidraw` MCP server into DSH |
| `teachingProtocolOverride` | `undefined` | Optional Markdown body replacing the built-in `SKILL.md` protocol |

---

## Modular Directory Layout

```text
src/
├── index.ts                          # Host Cordis plugin entrypoint
├── config.ts                         # Config schema & validation
├── path-guard.ts                     # Strict workspace path confinement
├── storage.ts                        # Course Markdown/JSON persistence
├── services/
│   ├── excalidraw-manager.ts         # Local Excalidraw server + MCP auto-registration
│   └── workspace-api.ts              # Confined `/api/learning-coach/*` HTTP routes
├── tools/                            # Six `edu_*` model-callable tools
└── client/
    ├── index.tsx                     # Client Cordis plugin entrypoint
    ├── i18n.ts                       # Client UI label localization (zh default + en)
    ├── sidebar.tsx                   # Sidebar icon + main/session-shell slot registration
    ├── types.ts                      # Shared frontend TypeScript contracts
    ├── styles.ts                     # Scoped theme-adaptive studio stylesheet
    ├── services/
    │   └── dsh-bridge.ts             # DSH sessions/workspaces/conversation runtime bridge
    ├── utils/                        # Reusable shared components & pure helpers
    │   ├── api-client.ts             # Typed client fetch wrappers
    │   ├── dropdown.tsx              # Single/multi-select accessible dropdown component
    │   ├── icons.tsx                 # Lightweight SVG icon primitives
    │   └── markdown-outline.tsx      # Heading tree parser & safe Markdown renderer
    └── components/                   # Domain studio UI views
        ├── LearningCoachWorkspace.tsx
        ├── TopToolbar.tsx
        ├── ExcalidrawStudioView.tsx
        ├── TextStudioView.tsx
        ├── HeadingTree.tsx
        ├── ModelComposerBar.tsx
        ├── PendingInteractionDock.tsx
        └── NativeDshViewHost.tsx
utils/
├── index.ts                          # Shared utility barrel exports
├── getModels.ts                      # Cross-runtime DSH configured model catalog helper
└── onnx-downloader.ts                # Crash-safe resumable ONNX model downloader
```

---

## Build & Test

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
