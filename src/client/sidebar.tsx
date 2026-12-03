import { useEffect, useRef, type ReactNode } from 'react'
import { SESSION_SHELL_SLOT_NAME } from './components/LearningCoachWorkspace.tsx'
import { t } from './i18n.ts'
import { notifyLearningCoachReenter } from './services/dsh-bridge.ts'
import type {
  LearningCoachMainSlotProps,
  LearningCoachSessionShellProps,
} from './types.ts'

// Shared panel identifier linking the sidebar entry and the main view slot.
export const PANEL_ID = 'learning-coach'

// Sidebar menu display order (lower numbers appear higher on the rail).
const PANEL_ORDER = 50

// Owner props passed by the sidebar host when rendering a panellist icon.
interface SidebarIconProps {
  // Square icon size in pixels.
  size?: number
  // Whether this sidebar entry is currently active.
  active?: boolean
}

// Minimal typed view of the Cordis slots service for sidebar, main panel, and child session shell registration.
export interface SidebarSlotRegistry {
  // Subscribes to a slot declaration lifecycle and installs child registrations.
  inject(slotName: 'sidebar.panellist' | 'main', setup: () => (() => void) | void): () => void
  // Registers the clickable sidebar navigation icon entry.
  register(
    options: { name: 'sidebar.panellist'; id: string; order?: number; label: string | (() => string) },
    component: (props: SidebarIconProps) => ReactNode,
  ): () => void
  // Registers the main panel component and declares its session-scoped child slot.
  register(
    options: {
      name: 'main'
      key: string
      children?: Record<string, { kind: 'single'; scope: 'session-maybe' }>
    },
    component: (props: LearningCoachMainSlotProps) => ReactNode,
  ): () => void
  // Registers the session-scoped child shell rendered inside SessionProvider.
  register(
    options: { name: typeof SESSION_SHELL_SLOT_NAME },
    component: (props: LearningCoachSessionShellProps) => ReactNode,
  ): () => void
}

// Icon rendered for the learning coach entry on the left sidebar rail.
function SidebarMenuIcon({ size = 18, active = false }: SidebarIconProps): ReactNode {
  // Tracks previous sidebar active state to detect fresh clicks back into Learning Coach.
  const prevActiveRef = useRef(active)

  useEffect(() => {
    if (!prevActiveRef.current && active) {
      notifyLearningCoachReenter()
    }
    prevActiveRef.current = active
  }, [active])

  // Highlight stroke color when this panel is currently active.
  const strokeColor = active
    ? 'var(--dsw-alias-state-business-primary, #4d6bfe)'
    : 'currentColor'

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={strokeColor}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M9 7h6" />
      <path d="M9 11h6" />
    </svg>
  )
}

// Registers the sidebar menu item, main workspace page, and its session-scoped child slot.
export function registerSidebarMenu(
  slots: SidebarSlotRegistry | undefined,
  mainPageComponent: (props: LearningCoachMainSlotProps) => ReactNode,
  sessionShellComponent: (props: LearningCoachSessionShellProps) => ReactNode,
): void {
  if (!slots) return

  // Register the clickable menu entry in the left sidebar panel list.
  slots.inject('sidebar.panellist', () =>
    slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: PANEL_ORDER,
        label: t('sidebarLabel'),
      },
      SidebarMenuIcon,
    ),
  )

  // Register the full studio workspace in the central `main` area and declare its session-scoped child slot.
  slots.inject('main', () => {
    // Disposer for the root main panel registration.
    const disposeMain = slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        children: {
          [SESSION_SHELL_SLOT_NAME]: { kind: 'single', scope: 'session-maybe' },
        },
      },
      mainPageComponent,
    )
    // Disposer for the session-scoped child shell registration.
    const disposeShell = slots.register(
      {
        name: SESSION_SHELL_SLOT_NAME,
      },
      sessionShellComponent,
    )
    return () => {
      disposeShell()
      disposeMain()
    }
  })
}
