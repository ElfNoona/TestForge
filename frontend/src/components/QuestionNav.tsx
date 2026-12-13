import { useState, useEffect } from 'react'

const PAGE_SIZE = 5

interface Props {
  /** Total number of questions */
  total: number
  /** Currently displayed question index (0-based) */
  current: number
  /** Set of question indices that have a non-empty answer */
  answeredIndices: Set<number>
  /** Called when a nav button is clicked */
  onNavigate: (index: number) => void
}

/**
 * QuestionNav — shows PAGE_SIZE (5) question buttons at a time.
 * Left / right arrows page through the full set so the header never overflows.
 * The visible window auto-advances only when the active question
 * falls outside the current visible window (e.g. footer Prev/Next clicks).
 */
export default function QuestionNav({ total, current, answeredIndices, onNavigate }: Props) {
  const totalPages = Math.ceil(total / PAGE_SIZE)
  const [page, setPage] = useState(() => Math.floor(current / PAGE_SIZE))

  // Auto-advance the page ONLY when the active question leaves the visible window.
  // Using functional setState avoids adding `page` as a dependency (which caused
  // the reset-loop: arrow click → page++ → effect fires → resets to current's page).
  useEffect(() => {
    setPage((prev) => {
      const isVisible = current >= prev * PAGE_SIZE && current < (prev + 1) * PAGE_SIZE
      return isVisible ? prev : Math.floor(current / PAGE_SIZE)
    })
  }, [current])

  if (total === 0) return null

  const startIdx = page * PAGE_SIZE
  const endIdx   = Math.min(startIdx + PAGE_SIZE, total)

  const arrowBtn: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '24px',
    height: '24px',
    background: 'transparent',
    border: '1px solid rgba(255,255,255,0.18)',
    borderRadius: '4px',
    cursor: 'pointer',
    color: 'rgba(255,255,255,0.7)',
    flexShrink: 0,
    padding: 0,
    lineHeight: 1,
    transition: 'background 0.15s, color 0.15s',
  }

  return (
    <nav className="question-nav" aria-label="Question navigation" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
      {/* Left arrow */}
      <button
        aria-label="Previous questions"
        disabled={page === 0}
        onClick={() => setPage((p) => Math.max(0, p - 1))}
        style={{ ...arrowBtn, opacity: page === 0 ? 0.25 : 1 }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>

      {/* Visible window of PAGE_SIZE question buttons */}
      {Array.from({ length: endIdx - startIdx }, (_, i) => {
        const idx        = startIdx + i
        const isActive   = idx === current
        const isAnswered = answeredIndices.has(idx)
        const classes    = [
          'question-nav-btn',
          isActive   ? 'active'   : '',
          isAnswered ? 'answered' : '',
        ].filter(Boolean).join(' ')

        return (
          <button
            key={idx}
            className={classes}
            onClick={() => onNavigate(idx)}
            aria-label={`Question ${idx + 1}${isAnswered ? ' (answered)' : ''}`}
            aria-current={isActive ? 'true' : undefined}
          >
            {idx + 1}
          </button>
        )
      })}

      {/* Right arrow */}
      <button
        aria-label="Next questions"
        disabled={page >= totalPages - 1}
        onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
        style={{ ...arrowBtn, opacity: page >= totalPages - 1 ? 0.25 : 1 }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
    </nav>
  )
}
