import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n.ts'
import { CheckIcon, ChevronDownIcon } from './icons.tsx'

// Single selectable entry inside the shared Dropdown menu.
export interface DropdownOption<T extends string = string> {
  // Unique value identifier for this option.
  readonly value: T
  // Primary visible label.
  readonly label: string
  // Optional secondary hint shown below or beside the label.
  readonly description?: string
  // Optional leading icon element.
  readonly icon?: ReactNode
  // Optional subtle badge tag (e.g., "Auto-add Workspace").
  readonly badge?: string
  // Whether this option is currently disabled.
  readonly disabled?: boolean
}

// Grouped section of options inside a Dropdown menu.
export interface DropdownSection<T extends string = string> {
  // Optional section header title.
  readonly title?: string
  // Options belonging to this section.
  readonly options: readonly DropdownOption<T>[]
}

// Props accepted by the shared DropdownMenu component.
export interface DropdownMenuProps<T extends string = string> {
  // Trigger button display label.
  readonly label: ReactNode
  // Optional leading icon rendered inside the trigger button.
  readonly icon?: ReactNode
  // Whether the trigger represents an active view or state.
  readonly active?: boolean
  // Whether clicking an option toggles membership instead of closing on single select.
  readonly multiSelect?: boolean
  // Currently selected option values.
  readonly selectedValues: readonly T[]
  // Ordered option groups displayed inside the popover menu.
  readonly sections: readonly DropdownSection<T>[]
  // Callback fired when an option is clicked.
  readonly onSelect: (value: T) => void
  // Optional footer content rendered below the option sections (e.g., "Add Local Workspace").
  readonly footer?: ReactNode
  // Horizontal popover alignment relative to the trigger button.
  readonly align?: 'left' | 'right'
  // Optional controlled open state.
  readonly open?: boolean
  // Optional controlled open-state change handler.
  readonly onOpenChange?: (nextOpen: boolean) => void
  // Accessible label for the trigger button.
  readonly ariaLabel?: string
  // Optional extra CSS class applied to the trigger button.
  readonly triggerClassName?: string
  // Optional minimum menu width in pixels.
  readonly minWidth?: number
}

// Reusable dropdown menu supporting both single-select and multi-select with click-outside and Escape dismissal.
export function DropdownMenu<T extends string = string>({
  label,
  icon,
  active = false,
  multiSelect = false,
  selectedValues,
  sections,
  onSelect,
  footer,
  align = 'left',
  open: controlledOpen,
  onOpenChange,
  ariaLabel,
  triggerClassName,
  minWidth = 220,
}: DropdownMenuProps<T>): ReactNode {
  // Internal uncontrolled open state used when `open` prop is omitted.
  const [internalOpen, setInternalOpen] = useState(false)
  // Effective open state combining controlled and uncontrolled modes.
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen
  // Container ref used to detect outside clicks.
  const containerRef = useRef<HTMLDivElement | null>(null)

  // Updates open state consistently for both controlled and uncontrolled usage.
  const setOpen = (next: boolean): void => {
    if (controlledOpen === undefined) {
      setInternalOpen(next)
    }
    onOpenChange?.(next)
  }

  // Close the popover when clicking outside or pressing Escape.
  useEffect(() => {
    if (!isOpen) return
    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  // Fast membership lookup for currently selected option values.
  const selectedSet = new Set<T>(selectedValues)

  return (
    <div ref={containerRef} className="lc-dropdown">
      <button
        type="button"
        className={`lc-dropdown-trigger${active ? ' is-active' : ''}${isOpen ? ' is-open' : ''}${triggerClassName ? ` ${triggerClassName}` : ''}`}
        aria-haspopup={multiSelect ? 'listbox' : 'menu'}
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        onClick={() => setOpen(!isOpen)}
      >
        {icon && <span className="lc-dropdown-trigger-icon">{icon}</span>}
        <span className="lc-dropdown-trigger-label">{label}</span>
        <ChevronDownIcon size={13} className={`lc-dropdown-chevron${isOpen ? ' is-rotated' : ''}`} />
      </button>

      {isOpen && (
        <div
          className={`lc-dropdown-panel lc-dropdown-align-${align}`}
          style={{ minWidth: `${minWidth}px` }}
          role={multiSelect ? 'listbox' : 'menu'}
          aria-multiselectable={multiSelect || undefined}
        >
          <div className="lc-dropdown-scroll">
            {sections.map((section, sIdx) => (
              <div key={section.title ?? `sec-${sIdx}`} className="lc-dropdown-section">
                {section.title && <div className="lc-dropdown-section-title">{section.title}</div>}
                {section.options.length === 0 ? (
                  <div className="lc-dropdown-empty">{t('dropdownEmpty')}</div>
                ) : (
                  section.options.map((option) => {
                    // Whether this option is currently active/checked.
                    const isSelected = selectedSet.has(option.value)
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role={multiSelect ? 'option' : 'menuitem'}
                        aria-selected={multiSelect ? isSelected : undefined}
                        disabled={option.disabled}
                        className={`lc-dropdown-item${isSelected ? ' is-selected' : ''}`}
                        onClick={() => {
                          onSelect(option.value)
                          if (!multiSelect) {
                            setOpen(false)
                          }
                        }}
                      >
                        {multiSelect ? (
                          <span className={`lc-dropdown-checkbox${isSelected ? ' is-checked' : ''}`} aria-hidden="true">
                            {isSelected && <CheckIcon size={11} />}
                          </span>
                        ) : (
                          option.icon && <span className="lc-dropdown-item-icon">{option.icon}</span>
                        )}
                        <span className="lc-dropdown-item-body">
                          <span className="lc-dropdown-item-head">
                            {multiSelect && option.icon && (
                              <span className="lc-dropdown-item-icon">{option.icon}</span>
                            )}
                            <span className="lc-dropdown-item-label">{option.label}</span>
                            {option.badge && <span className="lc-dropdown-item-badge">{option.badge}</span>}
                          </span>
                          {option.description && (
                            <span className="lc-dropdown-item-desc">{option.description}</span>
                          )}
                        </span>
                        {!multiSelect && isSelected && (
                          <span className="lc-dropdown-item-check" aria-hidden="true">
                            <CheckIcon size={13} />
                          </span>
                        )}
                      </button>
                    )
                  })
                )}
              </div>
            ))}
          </div>
          {footer && <div className="lc-dropdown-footer">{footer}</div>}
        </div>
      )}
    </div>
  )
}
