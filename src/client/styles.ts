// DOM attribute ID preventing duplicate stylesheet injection across HMR or re-mounts.
const STYLE_TAG_ID = 'dsh-learning-coach-studio-styles'

// Scoped studio CSS implementing theme-adaptive tokens, top toolbar, split workbench, heading tree, and composer bar.
const LEARNING_COACH_CSS = `
.lc-studio {
  --lc-surface-canvas: var(--dsw-alias-bg-base, #fafbfd);
  --lc-surface-elevated: var(--dsw-alias-bg-layer-1, #ffffff);
  --lc-surface-subtle: var(--dsw-alias-bg-subtle, rgba(120, 130, 150, 0.08));
  --lc-surface-hover: var(--dsw-alias-interactive-bg-hover, rgba(120, 130, 150, 0.12));
  --lc-ink-primary: var(--dsw-alias-label-primary, #171b26);
  --lc-ink-secondary: var(--dsw-alias-label-secondary, #596377);
  --lc-ink-tertiary: var(--dsw-alias-label-tertiary, #7f899c);
  --lc-accent: var(--dsw-alias-state-business-primary, #2f5bff);
  --lc-accent-soft: var(--dsw-alias-state-business-tertiary, rgba(47, 91, 255, 0.12));
  --lc-running-bg: #0f766e;
  --lc-running-ring: rgba(20, 184, 166, 0.28);
  --lc-danger: #dc2626;
  --lc-warn-bg: rgba(217, 119, 6, 0.12);
  --lc-warn-ink: #b45309;
  --lc-border: var(--dsw-alias-border-l2, rgba(120, 130, 150, 0.2));
  --lc-border-strong: var(--dsw-alias-border-l1, rgba(120, 130, 150, 0.34));
  --lc-font-sans: var(--dsw-font-family, var(--ds-font-family-sans, "PingFang SC", "Noto Sans SC", "Inter", system-ui, -apple-system, sans-serif));
  --lc-font-code: var(--ds-font-family-code, "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace);

  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--lc-surface-canvas);
  color: var(--lc-ink-primary);
  font-family: var(--lc-font-sans);
  font-size: 13.5px;
  line-height: 1.5;
  box-sizing: border-box;
}

.lc-studio *,
.lc-studio *::before,
.lc-studio *::after {
  box-sizing: border-box;
}

/* Top studio toolbar aligned with DSH conversation header chrome */
.lc-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 48px;
  min-height: 48px;
  padding: 0 16px;
  padding-left: max(16px, var(--dsh-frame-leading-clearance, 16px));
  background: var(--lc-surface-elevated);
  border-bottom: 1px solid var(--lc-border);
  flex-shrink: 0;
  z-index: 20;
}

.lc-topbar-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 0 1 auto;
  overflow: visible;
}

.lc-topbar-divider {
  width: 1px;
  height: 18px;
  background: var(--lc-border);
  margin: 0 4px;
  flex-shrink: 0;
}

.lc-tab-group {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.lc-tab-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--lc-ink-secondary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease;
}

.lc-tab-btn:hover {
  background: var(--lc-surface-hover);
  color: var(--lc-ink-primary);
}

.lc-tab-btn.is-active {
  color: var(--lc-ink-primary);
  background: var(--lc-accent-soft);
}

.lc-tab-btn.is-active::after {
  content: "";
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: -8px;
  height: 2px;
  border-radius: 2px;
  background: var(--lc-accent);
}

.lc-tab-btn:focus-visible,
.lc-dropdown-trigger:focus-visible,
.lc-icon-btn:focus-visible,
.lc-island-send:focus-visible,
.lc-island-stop-btn:focus-visible,
.lc-island-live-stop:focus-visible,
.lc-island-model-chip:focus-visible,
.lc-island-model-option:focus-visible,
.lc-island-effort-pill:focus-visible {
  outline: 2px solid var(--lc-accent);
  outline-offset: 2px;
}

.lc-topbar-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
  flex: 0 1 auto;
}

.lc-topbar-excalidraw-actions {
  display: flex;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-shrink: 0;
}

.lc-topbar-excalidraw-actions .lc-select {
  max-width: 156px;
}

.lc-topbar-compact-trigger {
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  font-size: 12px;
}

.lc-topbar-save-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.lc-topbar-save-popover {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 65;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 320px;
  padding: 8px;
  background: var(--lc-surface-elevated);
  border: 1px solid var(--lc-border-strong);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  animation: lc-pop 0.12s ease-out;
}

.lc-topbar-excalidraw-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 380px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--lc-border);
  border-radius: 7px;
  background: var(--lc-surface-subtle);
  color: var(--lc-ink-secondary);
  font-family: var(--lc-font-code);
  font-size: 11.5px;
  line-height: 1;
}

.lc-topbar-status-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Direct horizontal single-select view switcher ("excalidraw" / "text") */
.lc-view-switch-group {
  display: inline-flex;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 2px;
  border: 1px solid var(--lc-border);
  border-radius: 9px;
  background: var(--lc-surface-subtle);
  flex-shrink: 0;
}

.lc-view-switch-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 6.5px;
  background: transparent;
  color: var(--lc-ink-secondary);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.lc-view-switch-btn:hover {
  color: var(--lc-ink-primary);
  background: var(--lc-surface-hover);
}

.lc-view-switch-btn.is-active {
  background: var(--lc-surface-elevated);
  border-color: var(--lc-border);
  color: var(--lc-ink-primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.lc-view-switch-btn.is-active .lc-view-switch-icon {
  color: var(--lc-accent);
}

.lc-view-switch-btn:focus-visible {
  outline: 2px solid var(--lc-accent);
  outline-offset: 2px;
}

.lc-view-switch-icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

/* Shared reusable dropdown (used by top-right workspace selector) */
.lc-dropdown {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}

.lc-dropdown-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  max-width: 260px;
  padding: 0 10px;
  border: 1px solid var(--lc-border);
  border-radius: 8px;
  background: var(--lc-surface-elevated);
  color: var(--lc-ink-primary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.14s ease, background 0.14s ease, color 0.14s ease;
}

.lc-dropdown-trigger:hover {
  background: var(--lc-surface-hover);
  border-color: var(--lc-border-strong);
}

.lc-dropdown-trigger.is-active {
  border-color: var(--lc-accent);
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
}

.lc-dropdown-trigger-icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

.lc-dropdown-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.lc-dropdown-chevron {
  flex-shrink: 0;
  opacity: 0.7;
  transition: transform 0.15s ease;
}

.lc-dropdown-chevron.is-rotated {
  transform: rotate(180deg);
}

.lc-dropdown-panel {
  position: absolute;
  top: calc(100% + 6px);
  z-index: 60;
  max-width: min(360px, 85vw);
  background: var(--lc-surface-elevated);
  border: 1px solid var(--lc-border-strong);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  overflow: hidden;
  animation: lc-pop 0.12s ease-out;
}

.lc-dropdown-align-left {
  left: 0;
}

.lc-dropdown-align-right {
  right: 0;
}

.lc-dropdown-scroll {
  max-height: 340px;
  overflow-y: auto;
  padding: 6px;
}

.lc-dropdown-section + .lc-dropdown-section {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--lc-border);
}

.lc-dropdown-section-title {
  padding: 4px 8px 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--lc-ink-tertiary);
}

.lc-dropdown-empty {
  padding: 8px;
  font-size: 12px;
  color: var(--lc-ink-tertiary);
}

.lc-dropdown-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--lc-ink-primary);
  text-align: left;
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: background 0.12s ease;
}

.lc-dropdown-item:hover:not(:disabled) {
  background: var(--lc-surface-hover);
}

.lc-dropdown-item.is-selected {
  background: var(--lc-accent-soft);
}

.lc-dropdown-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.lc-dropdown-checkbox {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  border-radius: 4px;
  border: 1.5px solid var(--lc-border-strong);
  background: transparent;
  color: #ffffff;
  flex-shrink: 0;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.lc-dropdown-checkbox.is-checked {
  border-color: var(--lc-accent);
  background: var(--lc-accent);
}

.lc-dropdown-item-icon {
  display: inline-flex;
  align-items: center;
  margin-top: 2px;
  color: var(--lc-ink-secondary);
  flex-shrink: 0;
}

.lc-dropdown-item-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.lc-dropdown-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.lc-dropdown-item-label {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lc-dropdown-item-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--lc-warn-bg);
  color: var(--lc-warn-ink);
}

.lc-dropdown-item-desc {
  font-size: 11.5px;
  color: var(--lc-ink-tertiary);
  font-family: var(--lc-font-code);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lc-dropdown-item-check {
  display: inline-flex;
  align-items: center;
  margin-top: 2px;
  color: var(--lc-accent);
  flex-shrink: 0;
}

.lc-dropdown-footer {
  padding: 6px;
  border-top: 1px solid var(--lc-border);
  background: var(--lc-surface-subtle);
}

.lc-dropdown-footer-btn {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--lc-accent);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
}

.lc-dropdown-footer-btn:hover {
  background: var(--lc-accent-soft);
}

/* Inline directory browser panel for fallback local folder selection */
.lc-dir-browser {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lc-dir-input-row {
  display: flex;
  gap: 6px;
}

.lc-text-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 9px;
  border: 1px solid var(--lc-border-strong);
  border-radius: 7px;
  background: var(--lc-surface-elevated);
  color: var(--lc-ink-primary);
  font-family: var(--lc-font-code);
  font-size: 12px;
  outline: none;
}

.lc-text-input:focus {
  border-color: var(--lc-accent);
}

.lc-small-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--lc-border);
  border-radius: 7px;
  background: var(--lc-surface-elevated);
  color: var(--lc-ink-primary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.lc-small-btn:hover:not(:disabled) {
  background: var(--lc-surface-hover);
  border-color: var(--lc-border-strong);
}

.lc-small-btn.is-primary {
  border-color: var(--lc-accent);
  background: var(--lc-accent);
  color: #ffffff;
}

.lc-small-btn.is-primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.lc-small-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Main workspace body */
.lc-workspace-body {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  position: relative;
}

/* Toast banner for workspace auto-registration or save confirmation */
.lc-toast-banner {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 45;
  padding: 6px 14px;
  border-radius: 999px;
  background: var(--lc-ink-primary);
  color: var(--lc-surface-elevated);
  font-size: 12.5px;
  font-weight: 500;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  pointer-events: none;
}

.lc-toast-banner.is-error {
  background: var(--lc-danger);
  color: #ffffff;
}

/* Split workbench container when both Excalidraw and Text views are selected */
.lc-split-container {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.lc-split-pane {
  display: flex;
  flex-direction: column;
  min-width: 280px;
  min-height: 0;
  overflow: hidden;
}

.lc-split-divider {
  width: 5px;
  flex-shrink: 0;
  cursor: col-resize;
  background: transparent;
  position: relative;
  user-select: none;
}

.lc-split-divider::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 2px;
  width: 1px;
  background: var(--lc-border);
  transition: background 0.15s ease, width 0.15s ease;
}

.lc-split-divider:hover::after,
.lc-split-divider.is-dragging::after {
  width: 3px;
  left: 1px;
  background: var(--lc-accent);
}

/* Studio pane header bar (shared by Excalidraw & Text views) */
.lc-pane-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--lc-surface-canvas);
}

.lc-pane-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 40px;
  min-height: 40px;
  padding: 0 12px;
  background: var(--lc-surface-elevated);
  border-bottom: 1px solid var(--lc-border);
  flex-shrink: 0;
}

.lc-pane-toolbar-left,
.lc-pane-toolbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.lc-pane-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--lc-ink-primary);
  white-space: nowrap;
}

.lc-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--lc-ink-tertiary);
  flex-shrink: 0;
}

.lc-status-dot.is-running {
  background: #16a34a;
}

.lc-status-dot.is-starting {
  background: #d97706;
}

.lc-status-dot.is-error {
  background: var(--lc-danger);
}

.lc-select {
  height: 28px;
  max-width: 220px;
  padding: 0 8px;
  border: 1px solid var(--lc-border);
  border-radius: 7px;
  background: var(--lc-surface-canvas);
  color: var(--lc-ink-primary);
  font-family: var(--lc-font-code);
  font-size: 12px;
  outline: none;
  cursor: pointer;
}

.lc-select:focus {
  border-color: var(--lc-accent);
}

/* Excalidraw canvas viewport (clips Excalidraw server's native .header bar by default) */
.lc-canvas-stage {
  --lc-excalidraw-header-offset: 56px;
  position: relative;
  flex: 1;
  min-height: 0;
  min-width: 0;
  background: var(--lc-surface-subtle);
  overflow: hidden;
}

.lc-canvas-iframe {
  width: 100%;
  height: calc(100% + var(--lc-excalidraw-header-offset));
  margin-top: calc(-1 * var(--lc-excalidraw-header-offset));
  border: none;
  display: block;
  background: #ffffff;
  transition: margin-top 0.18s ease, height 0.18s ease;
}

.lc-canvas-stage.is-header-visible .lc-canvas-iframe {
  height: 100%;
  margin-top: 0;
}

.lc-canvas-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 100%;
  padding: 24px;
  text-align: center;
  color: var(--lc-ink-secondary);
}

.lc-canvas-empty-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--lc-ink-primary);
}

.lc-canvas-empty-desc {
  margin: 0;
  max-width: 400px;
  font-size: 13px;
  color: var(--lc-ink-secondary);
}

.lc-canvas-error {
  max-width: 440px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid rgba(220, 38, 38, 0.3);
  background: rgba(220, 38, 38, 0.08);
  color: var(--lc-danger);
  font-size: 12px;
  font-family: var(--lc-font-code);
  word-break: break-word;
}

/* Text view: document content + right-hand heading tree */
.lc-text-stage {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.lc-doc-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 24px 32px 88px;
  background: var(--lc-surface-canvas);
}

.lc-doc-article {
  max-width: 74ch;
  color: var(--lc-ink-primary);
  font-size: 14.5px;
  line-height: 1.72;
  text-align: left;
}

.lc-doc-editor {
  width: 100%;
  height: 100%;
  min-height: 260px;
  padding: 18px 22px;
  border: none;
  resize: none;
  outline: none;
  background: var(--lc-surface-canvas);
  color: var(--lc-ink-primary);
  font-family: var(--lc-font-code);
  font-size: 13.5px;
  line-height: 1.68;
}

.lc-doc-meta-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--lc-border);
  background: var(--lc-surface-subtle);
  font-size: 12px;
  color: var(--lc-ink-secondary);
}

.lc-doc-path-code {
  font-family: var(--lc-font-code);
  font-size: 11.5px;
  color: var(--lc-ink-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Editorial Markdown typography */
.lc-md-h {
  margin: 1.35em 0 0.55em;
  font-weight: 600;
  line-height: 1.32;
  color: var(--lc-ink-primary);
  scroll-margin-top: 16px;
}

.lc-md-h:first-child {
  margin-top: 0;
}

.lc-md-h1 {
  font-size: 22px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--lc-border);
}

.lc-md-h2 {
  font-size: 18px;
}

.lc-md-h3 {
  font-size: 15.5px;
}

.lc-md-h4,
.lc-md-h5,
.lc-md-h6 {
  font-size: 14px;
  color: var(--lc-ink-secondary);
}

.lc-md-p {
  margin: 0 0 0.9em;
}

.lc-md-list {
  margin: 0 0 0.95em;
  padding-left: 1.4em;
}

.lc-md-list li {
  margin: 0.28em 0;
}

.lc-md-task-item {
  list-style: none;
  margin-left: -1.1em;
  display: flex;
  align-items: flex-start;
  gap: 7px;
}

.lc-md-checkbox {
  margin-top: 4px;
  accent-color: var(--lc-accent);
}

.lc-md-quote {
  margin: 0.8em 0 1em;
  padding: 8px 14px;
  border-left: 3px solid var(--lc-accent);
  background: var(--lc-surface-subtle);
  border-radius: 0 7px 7px 0;
  color: var(--lc-ink-secondary);
}

.lc-md-quote p {
  margin: 0.25em 0;
}

.lc-md-pre {
  position: relative;
  margin: 0.85em 0 1em;
  padding: 12px 14px;
  border: 1px solid var(--lc-border);
  border-radius: 8px;
  background: var(--lc-surface-subtle);
  font-family: var(--lc-font-code);
  font-size: 12.5px;
  line-height: 1.55;
  overflow-x: auto;
}

.lc-md-code-lang {
  margin-bottom: 6px;
  font-size: 11px;
  color: var(--lc-ink-tertiary);
}

.lc-md-inline-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--lc-surface-subtle);
  font-family: var(--lc-font-code);
  font-size: 0.9em;
}

.lc-md-link {
  color: var(--lc-accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.lc-md-hr {
  margin: 1.4em 0;
  border: none;
  border-top: 1px solid var(--lc-border);
}

.lc-md-table-wrap {
  margin: 0.9em 0 1em;
  overflow-x: auto;
}

.lc-md-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.lc-md-table th,
.lc-md-table td {
  padding: 7px 10px;
  border: 1px solid var(--lc-border);
  text-align: left;
}

.lc-md-table th {
  background: var(--lc-surface-subtle);
  font-weight: 600;
}

/* Right-hand Heading Outline Tree rail */
.lc-outline-rail {
  width: 224px;
  min-width: 180px;
  max-width: 260px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--lc-border);
  background: var(--lc-surface-elevated);
  min-height: 0;
  overflow: hidden;
}

.lc-outline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--lc-border);
  font-size: 12px;
  font-weight: 600;
  color: var(--lc-ink-secondary);
}

.lc-outline-count {
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--lc-ink-tertiary);
}

.lc-outline-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 6px 14px;
}

.lc-outline-empty {
  padding: 12px 10px;
  font-size: 12px;
  color: var(--lc-ink-tertiary);
  line-height: 1.55;
}

.lc-tree-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.lc-tree-children {
  list-style: none;
  margin: 2px 0 2px 12px;
  padding: 0 0 0 8px;
  border-left: 1px solid var(--lc-border);
}

.lc-tree-row {
  display: flex;
  align-items: center;
  gap: 2px;
  border-radius: 6px;
  min-width: 0;
}

.lc-tree-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--lc-ink-tertiary);
  cursor: pointer;
  flex-shrink: 0;
}

.lc-tree-toggle:hover {
  background: var(--lc-surface-hover);
  color: var(--lc-ink-primary);
}

.lc-tree-toggle-icon {
  transition: transform 0.14s ease;
}

.lc-tree-toggle-icon.is-open {
  transform: rotate(90deg);
}

.lc-tree-spacer {
  width: 18px;
  flex-shrink: 0;
}

.lc-tree-btn {
  position: relative;
  flex: 1;
  min-width: 0;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--lc-ink-secondary);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.38;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background 0.12s ease, color 0.12s ease;
}

.lc-tree-btn:hover {
  background: var(--lc-surface-hover);
  color: var(--lc-ink-primary);
}

.lc-tree-btn.is-active {
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  font-weight: 600;
}

.lc-tree-btn.is-h1 {
  font-weight: 600;
  color: var(--lc-ink-primary);
}

/* Floating Dynamic Island LLM composer & DSH native approval/question dock */
.lc-island-dock {
  position: absolute;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  z-index: 30;
  width: min(560px, calc(100% - 36px));
  max-width: calc(100% - 24px);
  min-height: 74px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  pointer-events: auto;
}

.lc-island-interaction-wrap {
  width: 100%;
  box-shadow: 0 14px 32px -8px rgba(15, 23, 42, 0.24);
  border-radius: 14px;
  animation: lc-island-rise 0.2s cubic-bezier(0.22, 1.12, 0.36, 1);
}

.lc-interaction-dock {
  border: 1px solid var(--lc-border-strong);
  border-radius: 14px;
  background: var(--lc-surface-elevated);
  overflow: hidden;
}

.lc-question-card {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.lc-question-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--lc-ink-primary);
}

.lc-question-options {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.lc-question-option {
  padding: 5px 10px;
  border: 1px solid var(--lc-border-strong);
  border-radius: 7px;
  background: var(--lc-surface-elevated);
  color: var(--lc-ink-primary);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  text-align: left;
}

.lc-question-option.is-picked {
  border-color: var(--lc-accent);
  background: var(--lc-accent-soft);
  color: var(--lc-accent);
  font-weight: 500;
}

.lc-question-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.lc-island-shell {
  width: 100%;
  border: 0;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2, rgba(120, 130, 150, 0.22));
  border-radius: var(--dsw-radius-panel, 20px);
  background: var(--dsw-specific-input-major, var(--lc-surface-elevated));
  box-shadow: var(--dsw-elevation-soft, 0 8px 28px rgba(15, 23, 42, 0.12), 0 0 0 1px var(--lc-border));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  font-size: var(--dsh-content-font-size, 14px);
  line-height: calc(24px + var(--dsh-content-font-delta, 0px));
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  transform-origin: center bottom;
  transition:
    opacity 0.2s ease,
    transform 0.26s cubic-bezier(0.22, 1.12, 0.36, 1),
    box-shadow 0.16s ease,
    visibility 0s linear 0s;
}

.lc-island-shell.is-visible {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
  visibility: visible;
}

.lc-island-shell.is-hidden {
  opacity: 0;
  transform: translateY(10px) scale(0.9, 0.82);
  pointer-events: none;
  visibility: hidden;
  transition:
    opacity 0.16s ease,
    transform 0.2s cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 0.16s ease,
    visibility 0s linear 0.18s;
}

.lc-island-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 8px;
}

.lc-island-card.is-unbound {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
}

.lc-island-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 2px 8px 6px;
  min-width: 0;
}

.lc-island-trailing {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-left: auto;
  min-width: 0;
  max-width: 100%;
}

.lc-island-model-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 280px;
}

.lc-island-model-chip {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  height: 28px;
  padding: 0 4px 0 8px;
  border: none;
  border-radius: var(--dsw-radius-sm, 8px);
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary, var(--lc-ink-secondary));
  font-family: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease;
}

.lc-island-model-chip:hover:not(:disabled),
.lc-island-model-chip.is-open {
  background: var(--dsw-alias-interactive-bg-hover, var(--lc-surface-hover));
}

.lc-island-model-chip:disabled {
  color: var(--dsw-alias-label-dimmed, var(--lc-ink-tertiary));
  cursor: default;
}

.lc-island-model-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lc-island-model-effort {
  flex-shrink: 1000;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-caption, var(--lc-ink-tertiary));
}

.lc-island-model-chevron {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-caption, var(--lc-ink-tertiary));
  transition: transform 120ms ease;
}

.lc-island-model-chevron.is-rotated {
  transform: rotate(180deg);
}

.lc-island-model-menu {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  z-index: 40;
  min-width: 240px;
  max-width: min(360px, 82vw);
  padding: 4px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-bg-layer-2, var(--lc-surface-elevated));
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1, rgba(120, 130, 150, 0.3));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(15, 23, 42, 0.16), 0 0 0 1px var(--lc-border-strong));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
  overflow: hidden;
  animation: lc-island-rise 0.14s ease-out;
}

.lc-island-effort-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l2, var(--lc-border));
}

.lc-island-effort-title {
  font-size: 12px;
  font-weight: 400;
  color: var(--dsw-alias-label-secondary, var(--lc-ink-secondary));
  white-space: nowrap;
}

.lc-island-effort-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.lc-island-effort-pill {
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, var(--lc-ink-secondary));
  font-family: inherit;
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.lc-island-effort-pill:hover {
  background: var(--dsw-alias-interactive-bg-hover, var(--lc-surface-hover));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
}

.lc-island-effort-pill.is-selected {
  background: var(--dsw-alias-interactive-bg-hover, var(--lc-accent-soft));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  font-weight: 500;
}

.lc-island-model-scroll {
  max-height: 260px;
  overflow-y: auto;
}

.lc-island-model-group + .lc-island-model-group {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--dsw-alias-border-l2, var(--lc-border));
}

.lc-island-model-group-title {
  padding: 4px 7px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-tertiary, var(--lc-ink-tertiary));
}

.lc-island-model-option {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  min-height: 34px;
  padding: 5px 7px;
  border: none;
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  line-height: 18px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}

.lc-island-model-option:hover {
  background: var(--dsw-alias-interactive-bg-hover, var(--lc-surface-hover));
}

.lc-island-model-option.is-selected {
  background: transparent;
}

.lc-island-model-option-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lc-island-model-check {
  display: grid;
  place-items: center;
  flex: 0 0 14px;
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
}

.lc-island-model-empty {
  padding: 8px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary, var(--lc-ink-tertiary));
}

.lc-island-hint {
  font-size: 13px;
  color: var(--dsw-alias-label-secondary, var(--lc-ink-secondary));
  line-height: 1.45;
}

.lc-island-input {
  width: 100%;
  min-width: 0;
  min-height: 36px;
  max-height: 140px;
  padding: 4px 12px 0 14px;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  caret-color: var(--dsw-alias-state-business-primary, var(--lc-accent));
  font-family: var(--dsw-font-family, var(--lc-font-sans));
  font-size: inherit;
  line-height: inherit;
}

.lc-island-input::placeholder {
  color: var(--dsw-alias-label-caption, var(--lc-ink-tertiary));
}

.lc-island-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.lc-island-stop-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-specific-selector, var(--lc-surface-subtle));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease;
}

.lc-island-stop-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover-solid, var(--lc-surface-hover));
}

.lc-island-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--dsw-alias-button-info-fill, var(--lc-accent));
  color: var(--dsw-alias-label-on-color, #ffffff);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 100ms ease, opacity 100ms ease;
  transform: translateY(-2px);
}

.lc-island-send:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, var(--lc-accent));
}

.lc-island-send:disabled {
  opacity: 0.4;
  cursor: default;
}

.lc-island-send.is-running {
  width: auto;
  padding: 0 12px;
  background: var(--dsw-alias-button-info-fill, var(--lc-accent));
  color: var(--dsw-alias-label-on-color, #ffffff);
  opacity: 1;
  cursor: default;
}

.lc-island-live-pill {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  width: fit-content;
  margin: 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 6px 0 12px;
  border: 0;
  border-radius: 999px;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2, rgba(120, 130, 150, 0.22));
  background: var(--dsw-specific-input-major, var(--lc-surface-elevated));
  box-shadow: var(--dsw-elevation-soft, 0 8px 24px rgba(15, 23, 42, 0.12), 0 0 0 1px var(--lc-border));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  animation: lc-island-rise 0.2s ease-out;
}

.lc-island-live-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, var(--lc-ink-secondary));
  white-space: nowrap;
}

.lc-island-live-stop {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 10px;
  border: none;
  border-radius: 999px;
  background: var(--dsw-specific-selector, var(--lc-surface-subtle));
  color: var(--dsw-alias-label-primary, var(--lc-ink-primary));
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease;
}

.lc-island-live-stop:hover {
  background: var(--dsw-alias-interactive-bg-hover-solid, var(--lc-surface-hover));
}

.lc-running-pulse {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-business-primary, var(--lc-accent));
  box-shadow: 0 0 0 0 var(--lc-accent-soft);
  animation: lc-pulse 1.5s ease-out infinite;
}

.lc-island-send.is-running .lc-running-pulse {
  background: var(--dsw-alias-label-on-color, #ffffff);
  box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.45);
}

.lc-island-error {
  width: 100%;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(220, 38, 38, 0.1));
  color: var(--dsw-alias-state-error-primary, var(--lc-danger));
  font-size: 12px;
  line-height: 18px;
}

.lc-composer-error {
  font-size: 12px;
  color: var(--lc-danger);
}

/* Native DSH conversation view host wrapper */
.lc-native-host {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.lc-native-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex: 1;
  padding: 24px;
  text-align: center;
  color: var(--lc-ink-secondary);
}

@keyframes lc-pop {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes lc-island-rise {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.92);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes lc-pulse {
  0% {
    box-shadow: 0 0 0 0 rgba(94, 234, 212, 0.7);
  }
  70% {
    box-shadow: 0 0 0 7px rgba(94, 234, 212, 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(94, 234, 212, 0);
  }
}

@media (max-width: 820px) {
  .lc-split-container {
    flex-direction: column;
  }
  .lc-split-divider {
    width: 100%;
    height: 5px;
    cursor: row-resize;
  }
  .lc-outline-rail {
    width: 170px;
    min-width: 140px;
  }
  .lc-island-dock {
    width: calc(100% - 24px);
    bottom: 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .lc-dropdown-panel,
  .lc-topbar-save-popover,
  .lc-island-interaction-wrap,
  .lc-island-live-pill,
  .lc-island-model-menu,
  .lc-running-pulse {
    animation: none;
  }
  .lc-island-shell,
  .lc-island-shell.is-hidden {
    transition: opacity 0.12s ease, visibility 0s linear 0s;
    transform: none;
  }
}
`

// Injects the scoped Learning Coach stylesheet into document.head once per browser document.
export function injectLearningCoachStyles(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_TAG_ID)) return
  // Style element carrying all scoped `.lc-*` rules.
  const styleEl = document.createElement('style')
  styleEl.id = STYLE_TAG_ID
  styleEl.textContent = LEARNING_COACH_CSS
  document.head.appendChild(styleEl)
}
