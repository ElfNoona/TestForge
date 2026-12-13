import { ReactNode } from 'react'
import { ProctoringStatus } from '../proctoring/types'

interface Props {
  status: ProctoringStatus
  children: ReactNode
}

/**
 * ProctoringGuard — presentational wrapper that renders connection-state
 * alert banners over the exam layout.
 *
 * The camera preview has been moved to the exam header as a collapsible
 * dropdown button so it no longer overlays the question content.
 */
export default function ProctoringGuard({ status, children }: Props) {
  const isInactive = status === 'UNAVAILABLE'

  return (
    <>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', width: '100%', minHeight: 0, overflow: 'hidden', position: 'relative' }}>

        {/* Connection Degraded / Disconnected Alert Banner */}
        {!isInactive && (status === 'DEGRADED' || status === 'DISCONNECTED') && (
          <div
            style={{
              flexShrink: 0,
              background: 'rgba(230, 193, 90, 0.08)',
              borderBottom: '1px solid var(--color-warning)',
              padding: '0.65rem 1.25rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
              fontSize: '0.78rem',
              color: 'var(--color-warning)',
              zIndex: 1000,
              backdropFilter: 'blur(4px)',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <span>
              Proctoring connection interrupted. Your activity is being buffered locally and will synchronize automatically once the connection stabilizes.
            </span>
          </div>
        )}

        {children}
      </div>
    </>
  )
}
