import type { Context } from '@deepseek-ai/cordis'
import {
  LearningCoachSessionShell,
  LearningCoachWorkspace,
  SESSION_SHELL_SLOT_NAME,
} from './components/LearningCoachWorkspace.tsx'
import { setClientBridgeContext } from './services/dsh-bridge.ts'
import { PANEL_ID, registerSidebarMenu, type SidebarSlotRegistry } from './sidebar.tsx'
import { injectLearningCoachStyles } from './styles.ts'

// Cordis client plugin name.
export const name = 'dsh-general-knowledge-assist-client'
// Required Cordis services before running apply().
export const inject = ['slots'] as const

// Cordis client entry point that injects styles, binds DSH services, and mounts the Learning Coach studio page.
export function apply(ctx: Context): void {
  // Inject scoped theme-adaptive studio CSS once into the document head.
  injectLearningCoachStyles()
  // Bind active Cordis client context for workspace, session, and conversation service calls.
  setClientBridgeContext(ctx)
  // Release client context reference cleanly if the plugin unloads.
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      setClientBridgeContext(null)
    })
  }

  // Read the host slots service from Cordis context and register sidebar + main workspace page.
  const slots = (ctx as unknown as { slots?: SidebarSlotRegistry }).slots
  registerSidebarMenu(slots, LearningCoachWorkspace, LearningCoachSessionShell)
}

export {
  LearningCoachSessionShell,
  LearningCoachWorkspace,
  PANEL_ID,
  SESSION_SHELL_SLOT_NAME,
}
