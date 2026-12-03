import type { ReactNode } from 'react'

// Shared props accepted by all lightweight SVG icon components.
interface IconProps {
  // Square width and height in pixels.
  size?: number
  // Optional CSS class name.
  className?: string
}

// Downward chevron icon used in dropdown triggers.
export function ChevronDownIcon({ size = 14, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// Rightward chevron icon used for collapsible heading tree branches.
export function ChevronRightIcon({ size = 12, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// Checkmark icon used inside multi-select menus and saved states.
export function CheckIcon({ size = 13, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M3.2 8.4l3.1 3.1 6.5-6.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// Folder icon used for the top-right workspace selector button and directory entries.
export function FolderIcon({ size = 15, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <path
        d="M2.25 4.75a1.5 1.5 0 0 1 1.5-1.5h3.1l1.45 1.6h5.95a1.5 1.5 0 0 1 1.5 1.5v7.4a1.5 1.5 0 0 1-1.5 1.5H3.75a1.5 1.5 0 0 1-1.5-1.5v-9Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// Split-canvas layout icon representing the session view switcher.
export function LayoutViewsIcon({ size = 15, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect x="2.25" y="2.75" width="13.5" height="12.5" rx="2" stroke="currentColor" strokeWidth="1.45" />
      <path d="M9 2.75v12.5" stroke="currentColor" strokeWidth="1.45" />
    </svg>
  )
}

// Sketch/whiteboard icon representing the Excalidraw view.
export function CanvasIcon({ size = 15, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect x="2.5" y="3" width="6.5" height="5.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="13" cy="12.5" r="2.75" stroke="currentColor" strokeWidth="1.4" />
      <path d="M9 6l3.2 3.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

// Structured document icon representing the Text view.
export function DocumentIcon({ size = 15, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.5 2.5h6.25L14 5.75V15a1 1 0 0 1-1 1H4.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M6.25 8.5h5.5M6.25 11.5h4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

// Plus icon for creating new notes, diagrams, or adding a workspace.
export function PlusIcon({ size = 14, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M8 3.25v9.5M3.25 8h9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

// Refresh icon for reloading workspace files or restarting Excalidraw.
export function RefreshIcon({ size = 14, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M13 8a5 5 0 1 1-1.35-3.42M13 3.2v2.4h-2.4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// Save disk icon for saving workspace notes or Excalidraw scenes.
export function SaveIcon({ size = 14, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M3 3.5A1.5 1.5 0 0 1 4.5 2h6.1l2.4 2.4V12.5A1.5 1.5 0 0 1 11.5 14h-7A1.5 1.5 0 0 1 3 12.5v-9Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M5.5 2v3.5h4.5V2M5.5 14V9.5h5V14" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  )
}

// Send arrow icon used in the idle state of the bottom LLM composer.
export function SendIcon({ size = 14, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M8 12.5V3.5M4.2 7.2L8 3.4l3.8 3.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// Outline list icon used in the Heading Tree rail header.
export function OutlineTreeIcon({ size = 14, className }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path d="M3 4h10M5.5 8h7.5M8 12h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
