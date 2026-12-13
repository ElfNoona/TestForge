import { useEffect, useRef, useState } from 'react'
import Editor, { useMonaco } from '@monaco-editor/react'
import { Group as Group, Panel, Separator as Separator } from 'react-resizable-panels'
import { useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { api, type Question } from '../utils/api'

interface Props {
  question: Question | undefined
  answerValue: string
  onAnswerChange: (questionId: string, answer: string) => void
  footerNode?: React.ReactNode
}

function useDartLanguage(monaco: ReturnType<typeof useMonaco>) {
  const registered = useRef(false)
  useEffect(() => {
    if (!monaco || registered.current) return
    registered.current = true

    monaco.languages.register({ id: 'dart' })
    monaco.languages.setMonarchTokensProvider('dart', {
      keywords: [
        'abstract', 'as', 'assert', 'async', 'await', 'break', 'case', 'catch',
        'class', 'const', 'continue', 'covariant', 'default', 'deferred', 'do',
        'dynamic', 'else', 'enum', 'export', 'extends', 'extension', 'external',
        'factory', 'false', 'final', 'finally', 'for', 'Function', 'get', 'hide',
        'if', 'implements', 'import', 'in', 'interface', 'is', 'late', 'library',
        'mixin', 'new', 'null', 'on', 'operator', 'part', 'required', 'rethrow',
        'return', 'set', 'show', 'static', 'super', 'switch', 'sync', 'this',
        'throw', 'true', 'try', 'typedef', 'var', 'void', 'while', 'with', 'yield',
      ],
      builtins: ['print', 'List', 'Map', 'Set', 'String', 'int', 'double', 'bool',
                 'num', 'Object', 'Iterable', 'Future', 'Stream', 'DateTime'],
      tokenizer: {
        root: [
          [/\/\/.*$/, 'comment'],
          [/\/\*/, { token: 'comment', next: '@blockComment' }],
          [/"([^"\\]|\\.)*"/, 'string'],
          [/'([^'\\]|\\.)*'/, 'string'],
          [/r"[^"]*"/, 'string'],
          [/r'[^']*'/, 'string'],
          [/\b0x[0-9a-fA-F]+\b/, 'number.hex'],
          [/\b\d+\.?\d*([eE][+-]?\d+)?\b/, 'number'],
          [/\b([a-zA-Z_$][\w$]*)\b/, {
            cases: {
              '@keywords': 'keyword',
              '@builtins': 'type',
              '@default': 'identifier',
            },
          }],
          [/[{}()\[\]]/, 'delimiter.bracket'],
          [/[;,.]/, 'delimiter'],
          [/[<>]=?|[!=]=?=?|&&|\|\||[+\-*/%&|^~?:]/, 'operator'],
        ],
        blockComment: [
          [/[^/*]+/, 'comment'],
          [/\*\//, { token: 'comment', next: '@pop' }],
          [/[/*]/, 'comment'],
        ],
      },
    })

    monaco.editor.defineTheme('krs-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'keyword',    foreground: 'e8c47d', fontStyle: 'bold' },
        { token: 'type',       foreground: '70c5c5' },
        { token: 'string',     foreground: 'a8dca8' },
        { token: 'comment',    foreground: '5c6a80', fontStyle: 'italic' },
        { token: 'number',     foreground: 'e8a37d' },
        { token: 'number.hex', foreground: 'e8a37d' },
        { token: 'operator',   foreground: 'b8c8d8' },
        { token: 'identifier', foreground: 'dcdce0' },
        { token: 'delimiter.bracket', foreground: 'e8c47d' },
      ],
      colors: {
        'editor.background':           '#121211', /* Lacquer deep ground from screenshots */
        'editor.foreground':           '#E2E2E0',
        'editor.lineHighlightBackground': '#1C1C1B',
        'editorLineNumber.foreground': '#4E4E4A',
        'editorLineNumber.activeForeground': '#E6C15A',
        'editor.selectionBackground':  'rgba(230, 193, 90, 0.16)',
        'editorGutter.background':     '#121211',
        'editorWidget.background':     '#262624',
        'editorSuggestWidget.background': '#262624',
        'editorSuggestWidget.border':  'rgba(230, 193, 90, 0.12)',
      },
    })
  }, [monaco])
}

export default function QuestionRenderer({ question, answerValue, onAnswerChange, footerNode }: Props) {
  const monaco = useMonaco()
  useDartLanguage(monaco)

  const { attemptId } = useParams<{ attemptId: string }>()
  const { token } = useAuth()

  const [selectedOption, setSelectedOption] = useState<string>(answerValue ?? '')
  const [runState, setRunState] = useState<'idle' | 'running' | 'completed' | 'error'>('idle')
  const [runResults, setRunResults] = useState<any[] | null>(null)
  const [runError, setRunError] = useState<string | null>(null)

  const activeJobIdRef = useRef<string | null>(null)
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    setSelectedOption(answerValue ?? '')
    // Reset run state on question change
    setRunState('idle')
    setRunResults(null)
    setRunError(null)
    if (pollingRef.current) clearInterval(pollingRef.current)
  }, [answerValue, question?.id])

  async function handleRunCode() {
    if (!question || !attemptId || !token) return
    const codeToRun = question.type === 'output-prediction' ? question.starterCode : answerValue
    if (!codeToRun) return

    setRunState('running')
    setRunResults(null)
    setRunError(null)

    try {
      const { jobId } = await api.runCode(attemptId, question.id, codeToRun, 'dart', token)
      activeJobIdRef.current = jobId

      if (pollingRef.current) clearInterval(pollingRef.current)
      
      pollingRef.current = setInterval(async () => {
        if (activeJobIdRef.current !== jobId) {
          // Stale execution, ignore
          clearInterval(pollingRef.current!)
          return
        }
        
        try {
          const res = await api.getRunCodeStatus(attemptId, jobId, token)
          if (res.status === 'completed' || res.status === 'failed') {
            if (activeJobIdRef.current !== jobId) return // double check
            clearInterval(pollingRef.current!)
            setRunState(res.status === 'completed' ? 'completed' : 'error')
            if (res.result && res.result.results) {
               setRunResults(res.result.results)
            } else {
               setRunError(res.error || 'Execution failed')
            }
          }
        } catch (err) {
          // Network error while polling, wait for next tick
        }
      }, 1500)
    } catch (err: any) {
      setRunState('error')
      setRunError(err.message || 'Failed to enqueue execution')
    }
  }

  if (!question) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: '100%', color: 'var(--color-muted)' }}>
        <span className="spinner" style={{ width: 18, height: 18, marginRight: '0.75rem' }} />
        Loading question…
      </div>
    )
  }

  const showEditor = question.type === 'coding' || question.type === 'debug'

  // Map file extension labels based on question type
  const fileTabLabel = question.type === 'coding' ? 'main.dart' :
                       question.type === 'debug' ? 'debug' : 'prediction_test.dart'

  return (
    <Group orientation="horizontal" id="ide-layout-v2" className="split-pane-container">
      {/* ── Left Pane: Question Description ── */}
      <Panel minSize={20} defaultSize={45} className="split-pane-left" style={{ position: 'relative', overflow: 'hidden', padding: 0 }}>
        {/* Pinned high-tech background watermark */}
        <div style={{ position: 'absolute', bottom: -20, left: -20, width: 240, height: 240, pointerEvents: 'none', opacity: 0.08, zIndex: 0 }}>
          <svg width="100%" height="100%" viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="100" cy="100" r="95" stroke="var(--color-accent)" strokeWidth="0.5" strokeDasharray="4 8" opacity="0.3" />
            <circle cx="100" cy="100" r="80" stroke="var(--color-accent)" strokeWidth="1" opacity="0.5" />
            <path d="M 100 10 A 90 90 0 0 1 190 100" stroke="var(--color-accent)" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M 100 190 A 90 90 0 0 1 10 100" stroke="var(--color-accent)" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M 100 35 L 155 55 V 105 C 155 140 100 168 100 168 C 100 166 45 140 45 105 V 55 Z" stroke="var(--color-accent)" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M 100 55 V 90" stroke="var(--color-accent)" strokeWidth="1.2" />
            <circle cx="100" cy="90" r="3" fill="var(--color-accent)" />
            <path d="M 70 75 H 90 L 100 85" stroke="var(--color-accent)" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="70" cy="75" r="2.5" fill="var(--color-accent)" />
            <path d="M 130 75 H 110 L 100 85" stroke="var(--color-accent)" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="130" cy="75" r="2.5" fill="var(--color-accent)" />
            <path d="M 60 115 L 80 115 L 95 100" stroke="var(--color-accent)" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="60" cy="115" r="2.5" fill="var(--color-accent)" />
            <path d="M 140 115 L 120 115 L 105 100" stroke="var(--color-accent)" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="140" cy="115" r="2.5" fill="var(--color-accent)" />
            <path d="M 100 145 V 120" stroke="var(--color-accent)" strokeWidth="1.2" />
            <circle cx="100" cy="120" r="3" fill="var(--color-accent)" />
            <circle cx="100" cy="103" r="14" stroke="var(--color-accent)" strokeWidth="1.5" fill="var(--color-bg)" />
            <circle cx="100" cy="103" r="6" fill="var(--color-accent)" />
          </svg>
        </div>

        <div className="pane-header" style={{ flexShrink: 0, zIndex: 2, background: 'var(--color-bg-deep)', borderBottom: '1px solid var(--color-border)' }}>
          <div className="pane-tab active">Description</div>
        </div>
        {/* Scrollable description content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem', position: 'relative', zIndex: 1 }}>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem' }}>
            <span className="badge badge-accent" style={{ fontSize: '0.68rem' }}>
              {question.type}
            </span>
            {question.marks !== undefined && (
              <span className="badge" style={{ fontSize: '0.68rem', background: 'var(--color-surface)', color: 'var(--color-text)', border: '1px solid var(--color-border)' }}>
                {question.marks} {question.marks === 1 ? 'Point' : 'Points'}
              </span>
            )}
          </div>

          <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8, color: 'var(--color-text)' }}>
            {(question.type === 'debug' || question.type === 'coding') 
              ? question.prompt.replace(/```[\s\S]*?(?:```|$)/g, '').trim()
              : question.prompt}
          </p>
        </div>
        {footerNode}
      </Panel>

      <Separator className="resize-handle-horizontal" />

      {/* ── Right Pane: Code Editor or Interactive Inputs ── */}
      <Panel minSize={20} defaultSize={55} className="split-pane-right">
        <div className="pane-header">
          <div className="pane-tab active">
            {showEditor ? fileTabLabel : (question.type === 'subjective' || question.type === 'output-prediction') ? 'Predicted Output' : 'Selection Area'}
          </div>
        </div>

        {showEditor ? (
          <Group orientation="vertical" id="ide-editor-vertical-v2" style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
            <Panel minSize={20} defaultSize={70} style={{ position: 'relative' }}>
              <Editor
                height="100%"
                language="dart"
                theme="vs-dark"
                defaultValue={question.starterCode ?? '// Write your Dart code here\n'}
                value={question.type !== 'output-prediction' ? (answerValue || question.starterCode || '') : undefined}
                options={{
                  fontSize: 13,
                  fontFamily: 'var(--font-mono)',
                  readOnly: question.type === 'output-prediction',
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  lineNumbers: 'on',
                  padding: { top: 12, bottom: 12 },
                  renderLineHighlight: 'line',
                  cursorBlinking: 'smooth',
                  smoothScrolling: true,
                  wordWrap: 'on',
                }}
                onChange={(val) => {
                  if (question.type !== 'output-prediction') {
                    onAnswerChange(question.id, val ?? '')
                  }
                }}
              />
            </Panel>

            <Separator className="resize-handle-vertical" />

            <Panel minSize={15} defaultSize={30} style={{ display: 'flex', flexDirection: 'column', background: 'var(--color-surface)', borderTop: '1px solid var(--color-border)' }}>
              {/* Bottom status/logs panel on the right pane */}
              <div className="pane-status-footer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.75rem 1.25rem', flexShrink: 0, borderBottom: '1px solid var(--color-border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  <button className="btn-primary" onClick={handleRunCode} disabled={runState === 'running'} style={{ padding: '0.3rem 0.8rem', fontSize: '0.75rem' }}>
                    {runState === 'running' ? 'Running...' : 'Run / Test Code'}
                  </button>
                  {runState === 'error' && <span style={{ color: 'var(--color-danger)', fontSize: '0.8rem' }}>{runError || 'Execution Failed'}</span>}
                  {runState === 'completed' && <span style={{ color: 'var(--color-success)', fontSize: '0.8rem' }}>Execution Complete</span>}
                </div>
              </div>

              {/* Run Results Display (Terminal Window) */}
              <div style={{ padding: '1rem', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                <div style={{ fontWeight: 600, fontSize: '0.75rem', color: 'var(--color-muted)', marginBottom: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.04em', flexShrink: 0 }}>
                  OUTPUT:
                </div>
                <div style={{
                  width: '100%', flex: 1, padding: '0.75rem', background: 'var(--color-bg)',
                  border: '1px solid var(--color-border)', borderRadius: '4px', color: 'var(--color-text)',
                  fontFamily: 'var(--font-mono)', fontSize: '0.9rem', overflowY: 'auto', whiteSpace: 'pre-wrap'
                }}>
                  {!runResults && <span style={{ color: 'var(--color-muted)' }}>Run code to see output...</span>}
                {runResults && runResults.map((res: any, idx: number) => (
                  <div key={idx} style={{ marginBottom: idx < runResults.length - 1 ? '1rem' : '0' }}>
                    {res.stdout && <div style={{ color: 'var(--color-text)' }}>{res.stdout}</div>}
                    {res.stderr && <div style={{ color: 'var(--color-danger)' }}>{res.stderr}</div>}
                    {res.compile_output && <div style={{ color: 'var(--color-warning)' }}>{res.compile_output}</div>}
                    {!res.stdout && !res.stderr && !res.compile_output && (
                      <div style={{ color: 'var(--color-muted)' }}>{res.status?.description || res.error || 'Execution finished with no output'}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            </Panel>
          </Group>
        ) : (question.type === 'subjective' || question.type === 'output-prediction') ? (
          <div style={{ padding: '2rem', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <span style={{ color: 'var(--color-muted)', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, marginBottom: '0.25rem' }}>
              Your Answer:
            </span>
            <textarea
              value={answerValue}
              onChange={(e) => onAnswerChange(question.id, e.target.value)}
              placeholder="Type your answer here..."
              spellCheck={false}
              style={{
                flex: 1,
                width: '100%',
                background: 'var(--color-surface)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius)',
                padding: '1rem',
                color: 'var(--color-text)',
                fontFamily: 'inherit',
                fontSize: '0.9rem',
                lineHeight: 1.6,
                resize: 'none',
              }}
            />
          </div>
        ) : (
          /* MCQ Selection Area */
          <div style={{ padding: '2rem', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <span style={{ color: 'var(--color-muted)', fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.04em', fontWeight: 600, marginBottom: '0.25rem' }}>
              Choose one option:
            </span>
            {question.options && question.options.map((opt, i) => {
              const isSelected = selectedOption === opt
              return (
                <label
                  key={i}
                  htmlFor={`mcq-${question.id}-${i}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.85rem',
                    cursor: 'pointer',
                    padding: '0.8rem 1.25rem',
                    background: isSelected ? 'rgba(230, 193, 90, 0.05)' : 'var(--color-surface)',
                    borderRadius: 'var(--radius-sm)',
                    border: `1px solid ${isSelected ? 'var(--color-accent)' : 'var(--color-border)'}`,
                    transition: 'all var(--transition)',
                    userSelect: 'none',
                  }}
                >
                  <input
                    id={`mcq-${question.id}-${i}`}
                    type="radio"
                    name={`mcq-${question.id}`}
                    value={opt}
                    checked={isSelected}
                    onChange={() => {
                      setSelectedOption(opt)
                      onAnswerChange(question.id, opt)
                    }}
                    style={{ width: 'auto', accentColor: 'var(--color-accent)' }}
                  />
                  <span style={{ fontSize: '0.9rem', color: isSelected ? 'var(--color-accent)' : 'var(--color-text)' }}>{opt}</span>
                </label>
              )
            })}
          </div>
        )}
      </Panel>
    </Group>
  )
}
