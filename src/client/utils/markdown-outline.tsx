import { Fragment, type ReactNode } from 'react'
import type { MarkdownHeadingNode } from '../types.ts'

// Flat heading entry extracted during a linear pass over Markdown lines.
export interface FlatHeadingEntry {
  // Unique anchor ID matching the rendered heading element.
  readonly id: string
  // Heading depth (1 through 6).
  readonly level: number
  // Cleaned visible heading label.
  readonly text: string
  // 1-based line index in the original Markdown source.
  readonly line: number
}

// Regex matching ATX-style Markdown headings (# through ######).
const ATX_HEADING_PATTERN = /^(#{1,6})\s+(.+?)\s*#*\s*$/
// Regex matching fenced code block opening/closing markers.
const CODE_FENCE_PATTERN = /^\s*(```|~~~)/
// Regex matching inline Markdown tokens (code, bold, italic, links).
const INLINE_TOKEN_PATTERN = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+|\.\/[^\s)]+)\))/g

// Parses a Markdown document into both a flat ordered heading list and a nested heading tree.
export function parseMarkdownHeadings(markdown: string): {
  readonly flat: readonly FlatHeadingEntry[]
  readonly tree: readonly MarkdownHeadingNode[]
} {
  // Split input across Unix or Windows newlines.
  const lines = markdown.split(/\r?\n/)
  // Tracks whether the scanner is currently inside a fenced code block.
  let insideFence = false
  // Counters ensuring duplicate heading labels produce unique deterministic anchor IDs.
  const slugCounts = new Map<string, number>()
  // Linear list of all extracted headings.
  const flat: FlatHeadingEntry[] = []

  for (let i = 0; i < lines.length; i++) {
    // Current line text being inspected.
    const line = lines[i] ?? ''
    if (CODE_FENCE_PATTERN.test(line)) {
      insideFence = !insideFence
      continue
    }
    if (insideFence) continue

    // Match ATX heading syntax outside code fences.
    const match = line.match(ATX_HEADING_PATTERN)
    if (!match) continue

    // Heading depth computed from the leading '#' run.
    const level = match[1].length
    // Clean inline formatting tokens from heading text for outline readability.
    const text = match[2]
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim()
    if (text.length === 0) continue

    // Normalize heading label into a URL/DOM-safe base slug.
    const baseSlug = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 48) || `heading-${i + 1}`
    // Occurrence index for disambiguating repeated titles.
    const seen = slugCounts.get(baseSlug) ?? 0
    slugCounts.set(baseSlug, seen + 1)
    // Unique DOM anchor identifier.
    const id = seen === 0 ? `lc-h-${baseSlug}` : `lc-h-${baseSlug}-${seen + 1}`

    flat.push({ id, level, text, line: i + 1 })
  }

  // Root-level forest of hierarchical heading nodes.
  const roots: MarkdownHeadingNode[] = []
  // Monotonic stack of active ancestor headings sorted by increasing level.
  const stack: MarkdownHeadingNode[] = []

  for (const item of flat) {
    // Mutable tree node constructed for the current heading entry.
    const node: MarkdownHeadingNode = {
      id: item.id,
      level: item.level,
      text: item.text,
      line: item.line,
      children: [],
    }

    while (stack.length > 0 && stack[stack.length - 1]!.level >= node.level) {
      stack.pop()
    }

    if (stack.length === 0) {
      roots.push(node)
    } else {
      stack[stack.length - 1]!.children.push(node)
    }
    stack.push(node)
  }

  return { flat, tree: roots }
}

// Renders inline Markdown formatting (code spans, bold, italic, and safe links) into React nodes.
function renderInlineMarkdown(text: string): ReactNode {
  // Resulting sequence of plain text strings and formatted React elements.
  const parts: ReactNode[] = []
  // Cursor marking the end of the previous matched token.
  let lastIndex = 0
  // Unique index for React sibling keys.
  let tokenKey = 0

  INLINE_TOKEN_PATTERN.lastIndex = 0
  let match = INLINE_TOKEN_PATTERN.exec(text)
  while (match !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index))
    }
    // Full matched token substring.
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={`ic-${tokenKey++}`} className="lc-md-inline-code">
          {token.slice(1, -1)}
        </code>,
      )
    } else if (
      (token.startsWith('**') && token.endsWith('**'))
      || (token.startsWith('__') && token.endsWith('__'))
    ) {
      parts.push(<strong key={`ib-${tokenKey++}`}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(<em key={`ii-${tokenKey++}`}>{token.slice(1, -1)}</em>)
    } else if (match[2] && match[3]) {
      parts.push(
        <a
          key={`il-${tokenKey++}`}
          href={match[3]}
          target="_blank"
          rel="noopener noreferrer"
          className="lc-md-link"
        >
          {match[2]}
        </a>,
      )
    } else {
      parts.push(token)
    }
    lastIndex = match.index + token.length
    match = INLINE_TOKEN_PATTERN.exec(text)
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex))
  }
  return parts.length === 1 ? parts[0] : parts
}

// Safely renders a Markdown document into semantic React elements with anchor IDs aligned to parseMarkdownHeadings().
export function renderMarkdownDocument(
  markdown: string,
  headings: readonly FlatHeadingEntry[],
): ReactNode {
  // Map from 1-based source line number to precomputed heading anchor ID.
  const headingIdByLine = new Map<number, string>(headings.map(item => [item.line, item.id]))
  // Split source into individual lines for block scanning.
  const lines = markdown.split(/\r?\n/)
  // Rendered top-level React block nodes.
  const blocks: ReactNode[] = []
  // Sequential block counter for stable React keys.
  let blockKey = 0
  // Current line scanner index.
  let idx = 0

  while (idx < lines.length) {
    // Current line text.
    const rawLine = lines[idx] ?? ''
    // Trimmed line for quick structural checks.
    const trimmed = rawLine.trim()

    // Skip blank lines and standalone HTML metadata comments (e.g., <!-- edu:... -->).
    if (trimmed.length === 0 || (trimmed.startsWith('<!--') && trimmed.endsWith('-->'))) {
      idx += 1
      continue
    }

    // Fenced code block.
    if (CODE_FENCE_PATTERN.test(rawLine)) {
      // Optional language hint after the opening fence.
      const lang = trimmed.replace(/^(```|~~~)/, '').trim()
      // Accumulated code lines inside the fence.
      const codeLines: string[] = []
      idx += 1
      while (idx < lines.length && !CODE_FENCE_PATTERN.test(lines[idx] ?? '')) {
        codeLines.push(lines[idx] ?? '')
        idx += 1
      }
      idx += 1
      blocks.push(
        <pre key={`b-${blockKey++}`} className="lc-md-pre">
          {lang && <div className="lc-md-code-lang">{lang}</div>}
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }

    // Horizontal rule.
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`b-${blockKey++}`} className="lc-md-hr" />)
      idx += 1
      continue
    }

    // ATX Heading (# through ######).
    const headingMatch = rawLine.match(ATX_HEADING_PATTERN)
    if (headingMatch) {
      // Heading depth level (1-6).
      const level = headingMatch[1].length
      // Anchor ID matching the outline tree entry for this line.
      const anchorId = headingIdByLine.get(idx + 1)
      // Rendered heading inline body.
      const body = renderInlineMarkdown(headingMatch[2].trim())
      // Tag name selected by heading depth.
      const HeadingTag = (`h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6')
      blocks.push(
        <HeadingTag
          key={`b-${blockKey++}`}
          id={anchorId}
          data-heading-id={anchorId}
          className={`lc-md-h lc-md-h${level}`}
        >
          {body}
        </HeadingTag>,
      )
      idx += 1
      continue
    }

    // Blockquote lines.
    if (trimmed.startsWith('>')) {
      // Accumulated blockquote inner lines.
      const quoteLines: string[] = []
      while (idx < lines.length && (lines[idx] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[idx] ?? '').trim().replace(/^>\s?/, ''))
        idx += 1
      }
      blocks.push(
        <blockquote key={`b-${blockKey++}`} className="lc-md-quote">
          {quoteLines.map((qLine, qIdx) => (
            <p key={qIdx}>{renderInlineMarkdown(qLine)}</p>
          ))}
        </blockquote>,
      )
      continue
    }

    // Markdown pipe table (header row + separator row).
    if (
      trimmed.includes('|')
      && idx + 1 < lines.length
      && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[idx + 1] ?? '')
    ) {
      // Helper expression parsing one pipe-delimited row into trimmed cells.
      const splitRow = (row: string): string[] =>
        row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
      // Table header cell labels.
      const headers = splitRow(rawLine)
      // Table body rows.
      const rows: string[][] = []
      idx += 2
      while (idx < lines.length && (lines[idx] ?? '').includes('|') && (lines[idx] ?? '').trim().length > 0) {
        rows.push(splitRow(lines[idx] ?? ''))
        idx += 1
      }
      blocks.push(
        <div key={`b-${blockKey++}`} className="lc-md-table-wrap">
          <table className="lc-md-table">
            <thead>
              <tr>
                {headers.map((head, hIdx) => (
                  <th key={hIdx}>{renderInlineMarkdown(head)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx}>{renderInlineMarkdown(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Unordered or checklist list items.
    if (/^\s*[-*+]\s+/.test(rawLine)) {
      // Accumulated unordered list items.
      const items: Array<{ text: string; checked?: boolean }> = []
      while (idx < lines.length && /^\s*[-*+]\s+/.test(lines[idx] ?? '')) {
        // Stripped item payload after bullet marker.
        const body = (lines[idx] ?? '').replace(/^\s*[-*+]\s+/, '')
        // Optional GitHub task checkbox prefix.
        const checkMatch = body.match(/^\[([ xX])\]\s+(.*)$/)
        if (checkMatch) {
          items.push({ checked: checkMatch[1].toLowerCase() === 'x', text: checkMatch[2] })
        } else {
          items.push({ text: body })
        }
        idx += 1
      }
      blocks.push(
        <ul key={`b-${blockKey++}`} className="lc-md-list">
          {items.map((item, iIdx) => (
            <li key={iIdx} className={item.checked !== undefined ? 'lc-md-task-item' : undefined}>
              {item.checked !== undefined && (
                <input type="checkbox" checked={item.checked} readOnly tabIndex={-1} className="lc-md-checkbox" />
              )}
              <span>{renderInlineMarkdown(item.text)}</span>
            </li>
          ))}
        </ul>,
      )
      continue
    }

    // Ordered list items.
    if (/^\s*\d+\.\s+/.test(rawLine)) {
      // Accumulated ordered list item strings.
      const items: string[] = []
      while (idx < lines.length && /^\s*\d+\.\s+/.test(lines[idx] ?? '')) {
        items.push((lines[idx] ?? '').replace(/^\s*\d+\.\s+/, ''))
        idx += 1
      }
      blocks.push(
        <ol key={`b-${blockKey++}`} className="lc-md-list lc-md-olist">
          {items.map((item, iIdx) => (
            <li key={iIdx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>,
      )
      continue
    }

    // Default paragraph block merging consecutive plain lines.
    const paraLines: string[] = []
    while (idx < lines.length) {
      const candidate = lines[idx] ?? ''
      const cTrimmed = candidate.trim()
      if (
        cTrimmed.length === 0
        || ATX_HEADING_PATTERN.test(candidate)
        || CODE_FENCE_PATTERN.test(candidate)
        || cTrimmed.startsWith('>')
        || /^\s*[-*+]\s+/.test(candidate)
        || /^\s*\d+\.\s+/.test(candidate)
        || /^(-{3,}|\*{3,}|_{3,})$/.test(cTrimmed)
      ) {
        break
      }
      paraLines.push(candidate)
      idx += 1
    }

    if (paraLines.length > 0) {
      blocks.push(
        <p key={`b-${blockKey++}`} className="lc-md-p">
          {paraLines.map((pLine, pIdx) => (
            <Fragment key={pIdx}>
              {pIdx > 0 && <br />}
              {renderInlineMarkdown(pLine)}
            </Fragment>
          ))}
        </p>,
      )
    } else {
      idx += 1
    }
  }

  return blocks
}
