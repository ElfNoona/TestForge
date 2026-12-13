import { useParams, useNavigate } from 'react-router-dom'
import { useEffect, useRef, useState, useCallback } from 'react'
import ExamTimer from '../components/ExamTimer'
import KrsLogo from '../components/KrsLogo'
import QuestionRenderer from '../components/QuestionRenderer'
import QuestionNav from '../components/QuestionNav'
import AutosaveIndicator, { SaveStatus } from '../components/AutosaveIndicator'
import ProctoringGuard from '../components/ProctoringGuard'
import SubmitModal from '../components/SubmitModal'
import { useAuth } from '../context/AuthContext'
import { api, AttemptState } from '../utils/api'
import SystemCheck from '../components/SystemCheck'
import { useProctoring } from '../proctoring/useProctoring'

if (!import.meta.env.VITE_PROCTORING_URL && import.meta.env.PROD) {
  throw new Error('VITE_PROCTORING_URL is required in production')
}

const PROCTORING_URL =
  import.meta.env.VITE_PROCTORING_URL ||
  (import.meta.env.DEV
    ? window.location.origin.replace(':5173', ':7000')
    : '')
export default function ExamPage() {
  const { attemptId } = useParams<{ attemptId: string }>()
  const navigate       = useNavigate()
  const { token, proctoringSessionId, proctoringStatus } = useAuth()

  const [state,           setState]          = useState<AttemptState | null>(null)
  const [error,           setError]          = useState<string | null>(null)
  const [questionIdx,     setQuestionIdx]    = useState(() => {
    const stored = sessionStorage.getItem(`krs_exam_idx_${attemptId}`)
    return stored ? parseInt(stored, 10) : 0
  })
  const [answers,         setAnswers]        = useState<Record<string, string>>(() => {
    try {
      const stored = sessionStorage.getItem(`krs_exam_answers_${attemptId}`)
      return stored ? JSON.parse(stored) : {}
    } catch {
      return {}
    }
  })
  const [saveStatus,      setSaveStatus]     = useState<SaveStatus>('idle')
  const [submitLoading,   setSubmitLoading]  = useState(false)
  const [isSubmitOpen,    setIsSubmitOpen]   = useState(false)
  const [systemCheckPassed, setSystemCheckPassed] = useState(false)
  const [cameraDropdownOpen, setCameraDropdownOpen] = useState(false)

  // Initialize Proctoring Subsystem
  const proctorSessionId = proctoringStatus !== 'UNAVAILABLE' ? proctoringSessionId : null
  const {
    status: proctorStatus,
    cameraActive,
    cameraError,
    stream,
    captureFinalSnapshot
  } = useProctoring({
    sessionId: systemCheckPassed ? proctorSessionId : null,
    token,
    proctoringOrigin: PROCTORING_URL
  })

  // Skip system check automatically if proctoring is unavailable
  useEffect(() => {
    if (proctoringStatus === 'UNAVAILABLE') {
      setSystemCheckPassed(true)
    }
  }, [proctoringStatus])

  // Attach webcam stream to the header dropdown video element.
  // Must depend on cameraDropdownOpen so the effect re-fires when the
  // <video> element conditionally mounts (stream itself doesn't change).
  useEffect(() => {
    if (cameraVideoRef.current && stream) {
      cameraVideoRef.current.srcObject = stream
    }
  }, [stream, cameraDropdownOpen])

  // Close camera dropdown when clicking outside
  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (cameraDropdownRef.current && !cameraDropdownRef.current.contains(e.target as Node)) {
        setCameraDropdownOpen(false)
      }
    }
    if (cameraDropdownOpen) {
      document.addEventListener('mousedown', handleOutsideClick)
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [cameraDropdownOpen])

  const pollRef         = useRef<ReturnType<typeof setInterval> | null>(null)
  const saveRef         = useRef<ReturnType<typeof setInterval> | null>(null)
  const isDirtyRef      = useRef(Object.keys(answers).length > 0)
  const cameraDropdownRef = useRef<HTMLDivElement>(null)
  const cameraVideoRef    = useRef<HTMLVideoElement>(null)

  if (!token) {
    return (
      <div className="error-page" role="alert">
        <div className="error-code">401</div>
        <h2 style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--color-text)' }}>
          Session Not Found
        </h2>
        <p style={{ color: 'var(--color-muted)', maxWidth: 380 }}>
          Your session has expired or you haven't logged in. Please return to the login page and
          enter your access code.
        </p>
        <button
          className="btn-primary"
          onClick={() => navigate('/login')}
          style={{ marginTop: '0.5rem' }}
        >
          Back to Login
        </button>
      </div>
    )
  }

  const fetchState = useCallback(async () => {
    if (!attemptId || !token) return
    try {
      const data = await api.getAttemptState(attemptId, token)
      setState(data)
      
      // Pre-populate answers from saved state if local answers are currently empty
      if (data.savedAnswers) {
        setAnswers(prev => {
          if (Object.keys(prev).length === 0) {
            return data.savedAnswers || {}
          }
          return prev
        })
      }
      
      if (data.submitted || data.remainingSeconds <= 0) {
        navigate('/submit-confirm')
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load exam state.')
    }
  }, [attemptId, token, navigate])

  const performSave = useCallback(async () => {
    if (!isDirtyRef.current || !attemptId || !token) return
    setSaveStatus('saving')
    try {
      await api.saveAnswers(attemptId, answers, token)
      isDirtyRef.current = false
      setSaveStatus('saved')
      setTimeout(() => setSaveStatus((s) => (s === 'saved' ? 'idle' : s)), 3000)
    } catch {
      setSaveStatus('failed')
    }
  }, [attemptId, token, answers])

  useEffect(() => {
    fetchState()
    pollRef.current = setInterval(fetchState, 30_000)
    saveRef.current = setInterval(performSave, 30_000)
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
      if (saveRef.current) clearInterval(saveRef.current)
    }
  }, [fetchState, performSave])

  useEffect(() => {
    if (attemptId) sessionStorage.setItem(`krs_exam_idx_${attemptId}`, questionIdx.toString())
  }, [questionIdx, attemptId])

  useEffect(() => {
    if (attemptId) sessionStorage.setItem(`krs_exam_answers_${attemptId}`, JSON.stringify(answers))
  }, [answers, attemptId])

  function handleAnswerChange(questionId: string, value: string) {
    setAnswers((prev) => ({ ...prev, [questionId]: value }))
    isDirtyRef.current = true
  }

  function goToQuestion(idx: number) {
    if (!state) return
    setQuestionIdx(Math.max(0, Math.min(idx, state.questions.length - 1)))
  }

  async function handleConfirmSubmit() {
    if (!attemptId || !token) return
    setSubmitLoading(true)
    try {
      await api.saveAnswers(attemptId, answers, token).catch(() => {})
      
      // Capture and upload final snapshot (failure is logged and ignored)
      if (proctorSessionId) {
        await captureFinalSnapshot().catch((err) => {
          console.error('[ExamPage] Final snapshot failed:', err)
        })
      }

      await api.submitAttempt(attemptId, token)
      localStorage.removeItem('active_exam')
      navigate('/submit-confirm')
    } catch {
      setError('Submission failed — please try again or raise your hand.')
    } finally {
      setSubmitLoading(false)
      setIsSubmitOpen(false)
    }
  }

  if (error) {
    return (
      <div className="error-page" role="alert">
        <div className="error-code" style={{ fontSize: '3rem' }}>⚠</div>
        <h2 style={{ fontSize: '1.4rem', fontWeight: 700 }}>Something went wrong</h2>
        <p style={{ color: 'var(--color-muted)' }}>{error}</p>
        <button className="btn-ghost" onClick={fetchState} style={{ marginTop: '0.5rem' }}>
          Retry
        </button>
      </div>
    )
  }

  // Block the assessment if proctoring is mandatory but camera is unavailable
  if (proctorSessionId && cameraError) {
    return (
      <div className="error-page" role="alert">
        <div className="error-code" style={{ fontSize: '3rem', color: 'var(--color-danger)' }}>🚫</div>
        <h2 style={{ fontSize: '1.4rem', fontWeight: 700 }}>Camera Access Required</h2>
        <p style={{ color: 'var(--color-muted)' }}>
          This assessment requires mandatory proctoring. Your camera access was denied or the camera is unavailable.
          Please ensure your webcam is connected and allow permissions in your browser.
        </p>
        <button className="btn-primary" onClick={() => window.location.reload()} style={{ marginTop: '1rem' }}>
          Reload Page
        </button>
      </div>
    )
  }

  if (!state) {
    return (
      <div className="error-page">
        <span className="spinner" style={{ width: 28, height: 28 }} />
        <p style={{ color: 'var(--color-muted)', marginTop: '0.5rem' }}>Loading exam…</p>
      </div>
    )
  }

  if (!systemCheckPassed) {
    return (
      <SystemCheck
        attemptId={attemptId || ''}
        token={token}
        proctoringOrigin={PROCTORING_URL}
        onComplete={() => setSystemCheckPassed(true)}
      />
    )
  }

  const questions      = state.questions ?? []
  const currentQ       = questions[questionIdx]
  const answeredSet    = new Set(
    questions.map((q, i) => (answers[q.id]?.trim() ? i : -1)).filter((i) => i >= 0)
  )

  return (
    <ProctoringGuard
      status={proctorStatus}
    >
      <div className="exam-layout">
        {/* ── Header (Matched to Figma specs) ── */}
        <header className="exam-header">
          <div className="exam-header-left">
            <KrsLogo size={26} />
            <span className="exam-logo" style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 300, letterSpacing: '0.04em' }}>
              KRS Assessment Platform
            </span>
          </div>

          <div className="exam-header-center" style={{ flex: 1, overflow: 'hidden' }}>
            <QuestionNav
              total={questions.length}
              current={questionIdx}
              answeredIndices={answeredSet}
              onNavigate={goToQuestion}
            />
          </div>

          <div className="exam-header-right">
            <AutosaveIndicator status={saveStatus} />

            {/* ── Camera Status Button (only when proctoring is active) ── */}
            {proctorStatus !== 'UNAVAILABLE' && (
              <>
                <div className="exam-divider" aria-hidden="true" />
                <div ref={cameraDropdownRef} style={{ position: 'relative' }}>
                  {/* Trigger button */}
                  <button
                    id="btn-camera-status"
                    onClick={() => setCameraDropdownOpen((o) => !o)}
                    title={cameraActive ? 'Camera active — click to preview' : 'Camera offline'}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      padding: '0.35rem 0.6rem',
                      background: cameraDropdownOpen ? 'rgba(255,255,255,0.06)' : 'transparent',
                      border: `1px solid ${cameraActive ? 'rgba(255,255,255,0.1)' : 'var(--color-danger)'}`,
                      borderRadius: 'var(--radius-sm)',
                      cursor: 'pointer',
                      color: 'var(--color-text)',
                      transition: 'background 0.15s, border-color 0.2s',
                    }}
                  >
                    {/* Camera icon */}
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M23 7l-7 5 7 5V7z" />
                      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                    </svg>
                    {/* Live indicator dot */}
                    <span
                      style={{
                        width: '6px',
                        height: '6px',
                        borderRadius: '50%',
                        background: cameraActive ? 'var(--color-success)' : 'var(--color-danger)',
                        display: 'inline-block',
                        flexShrink: 0,
                      }}
                    />
                  </button>

                  {/* Dropdown panel */}
                  {cameraDropdownOpen && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 8px)',
                        right: 0,
                        width: '220px',
                        background: 'var(--color-surface)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius)',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                        overflow: 'hidden',
                        zIndex: 10000,
                      }}
                    >
                      {/* Header row */}
                      <div
                        style={{
                          padding: '0.45rem 0.75rem',
                          borderBottom: '1px solid var(--color-border)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                          fontSize: '0.68rem',
                          fontWeight: 600,
                          textTransform: 'uppercase',
                          letterSpacing: '0.06em',
                          color: cameraActive ? 'var(--color-success)' : 'var(--color-danger)',
                        }}
                      >
                        <span
                          style={{
                            width: '5px',
                            height: '5px',
                            borderRadius: '50%',
                            background: 'currentColor',
                            display: 'inline-block',
                          }}
                        />
                        {cameraActive ? 'Camera Live' : 'Camera Offline'}
                      </div>
                      {/* Camera feed */}
                      <div
                        style={{
                          width: '100%',
                          aspectRatio: '4/3',
                          background: '#0a0a0e',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {cameraActive ? (
                          <video
                            ref={cameraVideoRef}
                            autoPlay
                            playsInline
                            muted
                            style={{
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                              transform: 'scaleX(-1)',
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: '0.7rem', color: 'var(--color-muted)' }}>
                            No camera feed available
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="exam-divider" aria-hidden="true" />
            <ExamTimer initialSeconds={state.remainingSeconds} onTimeUp={handleConfirmSubmit} />
            <div className="exam-divider" aria-hidden="true" />
            <button
              id="btn-submit-exam"
              className="btn-primary"
              onClick={() => setIsSubmitOpen(true)}
              style={{ padding: '0.45rem 1.25rem', fontSize: '0.85rem', whiteSpace: 'nowrap' }}
            >
              Submit
            </button>
          </div>
        </header>

        {/* ── Split IDE Body ── */}
        <div className="exam-body">
          {questions.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--color-muted)' }}>
              <p style={{ fontSize: '1.1rem' }}>No questions available yet.</p>
              <p style={{ fontSize: '0.875rem', marginTop: '0.5rem' }}>
                Please check back shortly or contact your examiner.
              </p>
            </div>
          ) : (
            <QuestionRenderer
              question={currentQ}
              answerValue={answers[currentQ?.id ?? ''] ?? ''}
              onAnswerChange={handleAnswerChange}
              footerNode={
                <footer className="exam-footer">
                  <span style={{ fontSize: '0.78rem', color: 'var(--color-muted)', fontFamily: 'var(--font-mono)' }}>
                    question {questionIdx + 1} of {questions.length}
                  </span>

                  <div style={{ display: 'flex', gap: '0.75rem' }}>
                    <button
                      className="btn-ghost"
                      onClick={() => goToQuestion(questionIdx - 1)}
                      disabled={questionIdx === 0}
                      style={{ padding: '0.4rem 1.1rem', fontSize: '0.82rem' }}
                    >
                      &lt; Previous
                    </button>

                    {questionIdx < questions.length - 1 ? (
                      <button
                        className="btn-ghost"
                        onClick={() => goToQuestion(questionIdx + 1)}
                        style={{ padding: '0.4rem 1.1rem', fontSize: '0.82rem' }}
                      >
                        Next &gt;
                      </button>
                    ) : (
                      <button
                        id="btn-submit-final"
                        className="btn-danger"
                        onClick={() => setIsSubmitOpen(true)}
                        style={{ padding: '0.4rem 1.1rem', fontSize: '0.82rem' }}
                      >
                        Submit &gt;
                      </button>
                    )}
                  </div>
                </footer>
              }
            />
          )}
        </div>
      </div>

      {/* ── Custom Submit Dialog ── */}
      <SubmitModal
        isOpen={isSubmitOpen}
        onClose={() => setIsSubmitOpen(false)}
        onConfirm={handleConfirmSubmit}
        totalQuestions={questions.length}
        answeredQuestions={answeredSet.size}
        loading={submitLoading}
      />
    </ProctoringGuard>
  )
}
