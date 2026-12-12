import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { api, authenticate, logout, refresh } from '../services/api'
import type { User } from '../types'

interface Account {
  user: User | null
  signIn: (mode: 'login' | 'register', fields: unknown) => Promise<void>
  signOut: () => Promise<void>
}

const AccountContext = createContext<Account | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  useEffect(() => {
    let active = true
    void refresh().then(async authed => {
      if (authed && active) setUser(await api<User>('users/me/'))
    }).catch(() => {})
    return () => { active = false }
  }, [])
  const signIn: Account['signIn'] = async (mode, fields) => {
    await authenticate(mode, fields)
    setUser(await api<User>('users/me/'))
  }
  const signOut = async () => {
    await logout()
    setUser(null)
  }
  return <AccountContext.Provider value={{ user, signIn, signOut }}>{children}</AccountContext.Provider>
}

export function useAccount() {
  return useContext(AccountContext)!
}
