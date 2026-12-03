/**
 * Lightweight client UI label localization dictionary.
 * Defaults to Chinese (`'zh'`) and provides complete English (`'en'`) mappings
 * for all buttons, tabs, badges, menu items, and accessible control labels.
 * @module client/i18n
 */

// Supported UI display locales for Learning Coach client labels.
export type ClientLocale = 'zh' | 'en'

// Default client UI locale when no user preference has been stored.
export const DEFAULT_CLIENT_LOCALE: ClientLocale = 'zh'

// LocalStorage key persisting the selected UI locale across browser reloads.
const LOCALE_STORAGE_KEY = 'dsh-general-knowledge-assist:locale'

// Complete Chinese/English mapping for all client UI buttons, labels, tabs, and menu items.
export const UI_LABELS = {
  zh: {
    sidebarLabel: '知识学习助手',
    dropdownEmpty: '暂无选项',
    nativeViewChat: '对话',
    nativeViewTrajectory: '轨迹',
    nativeViewContext: '上下文',
    nativeViewFleet: '编队',
    viewExcalidraw: 'Excalidraw',
    viewText: '文本',
    switchToExcalidrawTitle: '切换到 Excalidraw 白板视图',
    switchToTextTitle: '切换到文本笔记视图',
    sessionViewsAria: '会话视图（单选）',
    sessionToolbarAria: '会话工具栏',
    selectWorkspace: '选择工作区',
    dshWorkspacesTitle: 'DSH 工作区管理',
    defaultWorkspace: '默认工作区',
    unmanagedSessionsTitle: '未纳入工作区管理的会话（选择后自动加入）',
    autoAddWorkspaceBadge: '自动加入工作区',
    unknownPath: '未知路径',
    add: '添加',
    chooseLocalDirAction: '选择本地目录并加入工作区管理',
    openingDirPicker: '正在打开目录选择…',
    workspacePrefix: '工作区：',
    noWorkspaceBound: '未绑定工作区',
    excalidrawActionsAria: 'Excalidraw 画布操作',
    selectDiagramAria: '选择工作区画布文件',
    liveCanvasOption: '当前实时画布',
    refreshExcalidrawTitle: '重启或刷新本地 Excalidraw 服务',
    newCanvas: '新建画布',
    saveToWorkspace: '保存到工作区',
    saveCanvasDialogAria: '保存画布到工作区',
    save: '保存',
    cancel: '取消',
    canvasActions: '画布操作',
    canvasMenuAria: 'Excalidraw 画布同步与清理菜单',
    excalidrawControlsTitle: 'Excalidraw 后端与画布控制',
    syncToBackend: '同步到后端',
    clearCanvas: '清理画布',
    hideNativeHeader: '隐藏原生顶栏',
    showNativeHeader: '显示原生顶栏',
    toggleNativeHeaderDesc: '切换 Excalidraw Server 默认标题栏',
    excalidrawStatusAria: 'Excalidraw 本地画布与 MCP 状态',
    excalidrawViewAria: 'Excalidraw 视图',
    localExcalidrawTitle: '本地 Excalidraw 白板',
    startLocalExcalidraw: '启动本地 Excalidraw 服务',
    starting: '启动中…',
    textViewAria: '文本视图',
    selectNoteAria: '选择工作区文本文件',
    currentChatOutputOption: '当前对话输出（无思考过程）',
    refreshNotesTitle: '刷新工作区文档列表',
    preview: '预览',
    edit: '编辑',
    newNote: '新建笔记',
    saveChanges: '保存修改',
    createAndSave: '创建并保存',
    editMarkdownAria: '编辑 Markdown 笔记',
    outlineRailAria: '文档标题树',
    outlineTitle: '标题目录',
    collapseSubheadingsAria: '收起子标题',
    expandSubheadingsAria: '展开子标题',
    running: '正在运行',
    stop: '停止',
    stopRunningTitle: '停止当前运行',
    send: '发送',
    selectModel: '选择模型',
    selectConfiguredModelAria: '选择已配置的大语言模型',
    reasoningEffort: '推理强度',
    loadingModels: '正在加载已配置模型…',
    noConfiguredModels: '暂无已配置模型',
    awaitingConfirmationAria: '等待用户确认',
    confirmSubmit: '确认提交',
    submitting: '提交中…',
    awaitingApprovalAria: '等待手动审批',
    deny: '拒绝',
    allowOnce: '允许一次',
  },
  en: {
    sidebarLabel: 'Learning Coach',
    dropdownEmpty: 'No options',
    nativeViewChat: 'Chat',
    nativeViewTrajectory: 'Trajectory',
    nativeViewContext: 'Context',
    nativeViewFleet: 'Fleet',
    viewExcalidraw: 'Excalidraw',
    viewText: 'Text',
    switchToExcalidrawTitle: 'Switch to Excalidraw canvas view',
    switchToTextTitle: 'Switch to text notes view',
    sessionViewsAria: 'Session Views (Single-select)',
    sessionToolbarAria: 'Session Toolbar',
    selectWorkspace: 'Select Workspace',
    dshWorkspacesTitle: 'DSH Workspaces',
    defaultWorkspace: 'Default Workspace',
    unmanagedSessionsTitle: 'Unmanaged Sessions (Auto-added on Select)',
    autoAddWorkspaceBadge: 'Auto-add Workspace',
    unknownPath: 'Unknown path',
    add: 'Add',
    chooseLocalDirAction: 'Choose Local Directory & Add Workspace',
    openingDirPicker: 'Opening directory picker…',
    workspacePrefix: 'Workspace: ',
    noWorkspaceBound: 'No workspace bound',
    excalidrawActionsAria: 'Excalidraw Canvas Actions',
    selectDiagramAria: 'Select Workspace Diagram File',
    liveCanvasOption: 'Live Canvas',
    refreshExcalidrawTitle: 'Restart or refresh local Excalidraw service',
    newCanvas: 'New Canvas',
    saveToWorkspace: 'Save to Workspace',
    saveCanvasDialogAria: 'Save Canvas to Workspace',
    save: 'Save',
    cancel: 'Cancel',
    canvasActions: 'Canvas Actions',
    canvasMenuAria: 'Excalidraw Sync & Clear Menu',
    excalidrawControlsTitle: 'Excalidraw Backend & Canvas Controls',
    syncToBackend: 'Sync to Backend',
    clearCanvas: 'Clear Canvas',
    hideNativeHeader: 'Hide Native Header',
    showNativeHeader: 'Show Native Header',
    toggleNativeHeaderDesc: 'Toggle default Excalidraw server header bar',
    excalidrawStatusAria: 'Excalidraw Local Canvas & MCP Status',
    excalidrawViewAria: 'Excalidraw View',
    localExcalidrawTitle: 'Local Excalidraw Canvas',
    startLocalExcalidraw: 'Start Local Excalidraw Service',
    starting: 'Starting…',
    textViewAria: 'Text View',
    selectNoteAria: 'Select Workspace Markdown File',
    currentChatOutputOption: 'Current Chat Output (No Thinking)',
    refreshNotesTitle: 'Refresh workspace notes list',
    preview: 'Preview',
    edit: 'Edit',
    newNote: 'New Note',
    saveChanges: 'Save Changes',
    createAndSave: 'Create & Save',
    editMarkdownAria: 'Edit Markdown Note',
    outlineRailAria: 'Document Heading Tree',
    outlineTitle: 'Outline',
    collapseSubheadingsAria: 'Collapse subheadings',
    expandSubheadingsAria: 'Expand subheadings',
    running: 'Running',
    stop: 'Stop',
    stopRunningTitle: 'Stop current run',
    send: 'Send',
    selectModel: 'Select Model',
    selectConfiguredModelAria: 'Select Configured LLM',
    reasoningEffort: 'Reasoning Effort',
    loadingModels: 'Loading configured models…',
    noConfiguredModels: 'No configured models',
    awaitingConfirmationAria: 'Awaiting User Confirmation',
    confirmSubmit: 'Confirm',
    submitting: 'Submitting…',
    awaitingApprovalAria: 'Awaiting Manual Approval',
    deny: 'Deny',
    allowOnce: 'Allow Once',
  },
} as const satisfies Record<ClientLocale, Record<string, string>>

// Union of all valid UI label keys defined in UI_LABELS.
export type UiLabelKey = keyof typeof UI_LABELS.zh

// Active in-memory locale state initialized to the default locale (`'zh'`).
let activeLocale: ClientLocale = DEFAULT_CLIENT_LOCALE

// Resolves the active client UI locale, falling back to DEFAULT_CLIENT_LOCALE (`'zh'`).
export function getClientLocale(): ClientLocale {
  try {
    const stored = typeof window !== 'undefined' ? window.localStorage.getItem(LOCALE_STORAGE_KEY) : null
    if (stored === 'zh' || stored === 'en') {
      return stored
    }
  } catch {
    // Ignore storage read restrictions and return in-memory locale.
  }
  return activeLocale
}

// Updates the active client UI locale and persists it to localStorage when available.
export function setClientLocale(locale: ClientLocale): void {
  activeLocale = locale
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
    }
  } catch {
    // Ignore storage write restrictions in non-browser or restricted environments.
  }
}

// Looks up a localized UI label by key using the specified or active locale (defaults to `'zh'`).
export function t(key: UiLabelKey, locale: ClientLocale = getClientLocale()): string {
  return UI_LABELS[locale][key]
}
