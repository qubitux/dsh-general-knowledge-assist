import { useState, type ReactNode } from 'react'
import { t } from '../i18n.ts'
import type { MarkdownHeadingNode } from '../types.ts'
import { ChevronRightIcon, OutlineTreeIcon } from '../utils/icons.tsx'

// Props accepted by the right-hand hierarchical HeadingTree component.
export interface HeadingTreeProps {
  // Root forest of hierarchical Markdown headings.
  readonly tree: readonly MarkdownHeadingNode[]
  // Total flat heading count across all levels.
  readonly totalCount: number
  // Anchor ID of the heading currently scrolled into view.
  readonly activeHeadingId: string | null
  // Callback invoked when the learner clicks a heading node to jump to it.
  readonly onSelectHeading: (headingId: string) => void
}

// Right-hand collapsible heading outline tree displaying multi-level Markdown headings.
export function HeadingTree({
  tree,
  totalCount,
  activeHeadingId,
  onSelectHeading,
}: HeadingTreeProps): ReactNode {
  // Set of collapsed parent heading IDs (expanded by default for immediate structural visibility).
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set())

  // Toggles expanded/collapsed state of one parent heading branch.
  const toggleBranch = (headingId: string): void => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(headingId)) {
        next.delete(headingId)
      } else {
        next.add(headingId)
      }
      return next
    })
  }

  // Recursively renders one level of heading nodes and their nested child subtrees.
  const renderBranch = (nodes: readonly MarkdownHeadingNode[], isRoot: boolean): ReactNode => (
    <ul className={isRoot ? 'lc-tree-list' : 'lc-tree-children'}>
      {nodes.map((node) => {
        // Whether this heading owns nested sub-headings.
        const hasChildren = node.children.length > 0
        // Whether this branch is currently expanded.
        const isExpanded = !collapsedIds.has(node.id)
        // Whether this heading is currently active in the reading viewport.
        const isActive = activeHeadingId === node.id

        return (
          <li key={node.id}>
            <div className="lc-tree-row">
              {hasChildren ? (
                <button
                  type="button"
                  className="lc-tree-toggle"
                  aria-label={isExpanded ? t('collapseSubheadingsAria') : t('expandSubheadingsAria')}
                  aria-expanded={isExpanded}
                  onClick={() => toggleBranch(node.id)}
                >
                  <ChevronRightIcon
                    size={11}
                    className={`lc-tree-toggle-icon${isExpanded ? ' is-open' : ''}`}
                  />
                </button>
              ) : (
                <span className="lc-tree-spacer" aria-hidden="true" />
              )}

              <button
                type="button"
                className={`lc-tree-btn${isActive ? ' is-active' : ''}${node.level === 1 ? ' is-h1' : ''}`}
                title={`H${node.level} ${node.text}`}
                onClick={() => onSelectHeading(node.id)}
              >
                {node.text}
              </button>
            </div>

            {hasChildren && isExpanded && renderBranch(node.children, false)}
          </li>
        )
      })}
    </ul>
  )

  return (
    <aside className="lc-outline-rail" aria-label={t('outlineRailAria')}>
      <div className="lc-outline-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <OutlineTreeIcon size={14} />
          <span>{t('outlineTitle')}</span>
        </span>
        <span className="lc-outline-count">{totalCount}</span>
      </div>

      <div className="lc-outline-body">
        {tree.length === 0 ? (
          <div className="lc-outline-empty">
            No Markdown headings yet. Add #, ##, or ### headings to generate a live hierarchical outline here.
          </div>
        ) : (
          renderBranch(tree, true)
        )}
      </div>
    </aside>
  )
}
