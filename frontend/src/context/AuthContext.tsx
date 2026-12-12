import { createContext, useContext, useState, ReactNode } from 'react'

/**
 * AuthContext — stores the student's JWT, attemptId, and proctoring info.
 * Stored in sessionStorage to survive page reloads, but avoid cross-tab leakage.
 */

interface AuthState {
  token: string | null
  attemptId: string | null
  proctoringSessionId: string | null
  proctoringStatus: 'CREATED' | 'ACTIVE' | 'DEGRADED' | 'UNAVAILABLE' | null
}

interface AuthContextValue extends AuthState {
  login: (
    token: string,
    attemptId: string,
    proctoringSessionId: string | null,
    proctoringStatus: string | null
  ) => void
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>(() => {
    try {
      const stored = sessionStorage.getItem('krs_student_auth')
      if (stored) return JSON.parse(stored)
    } catch {}
    return {
      token: null,
      attemptId: null,
      proctoringSessionId: null,
      proctoringStatus: null,
    }
  })

  function login(
    token: string,
    attemptId: string,
    proctoringSessionId: string | null,
    proctoringStatus: string | null
  ) {
    const status = ['CREATED', 'ACTIVE', 'DEGRADED', 'UNAVAILABLE'].includes(proctoringStatus ?? '')
      ? (proctoringStatus as AuthState['proctoringStatus'])
      : 'UNAVAILABLE'
    const newAuth = { token, attemptId, proctoringSessionId, proctoringStatus: status }
    setAuth(newAuth)
    sessionStorage.setItem('krs_student_auth', JSON.stringify(newAuth))
  }

  function logout() {
    setAuth({ token: null, attemptId: null, proctoringSessionId: null, proctoringStatus: null })
    sessionStorage.removeItem('krs_student_auth')
  }

  return (
    <AuthContext.Provider value={{ ...auth, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
