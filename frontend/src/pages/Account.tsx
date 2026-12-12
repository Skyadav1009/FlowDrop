import { ArrowRight, History, LogOut, Moon, Sun, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FileIcon, Notice, PageTitle } from '../components/ui'
import { useAccount } from '../context/account'
import { api } from '../services/api'
import type { Transfer } from '../types'
import { bytes, message } from '../utils/format'

export function LoginPage({ register = false }: { register?: boolean }) {
  const { signIn } = useAccount()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await signIn(register ? 'register' : 'login', Object.fromEntries(new FormData(event.currentTarget)))
      navigate('/profile')
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(false)
    }
  }
  return <main className="narrow inner-page"><PageTitle title={register ? 'Create your account' : 'Sign in'}
    description="Keep your transfer history with your account." />
    <form className="card account-form" onSubmit={submit}>
      <label className="field">Username<input required name="username" maxLength={150} autoComplete="username" /></label>
      {register && <label className="field">Email<input required name="email" type="email" autoComplete="email" /></label>}
      <label className="field">Password<input required name="password" type="password" maxLength={128}
        autoComplete={register ? 'new-password' : 'current-password'} /></label>
      {error && <Notice error>{error}</Notice>}
      <button className="button primary wide" disabled={busy}>{busy ? 'One moment…' : register ? 'Create account' : 'Sign in'} <ArrowRight size={17}/></button>
      <Link to={register ? '/login' : '/register'} className="text-link">{register ? 'Already have an account? Sign in' : 'Create an account'}</Link>
    </form>
  </main>
}

export function ProfilePage() {
  const { user, signOut } = useAccount()
  const [error, setError] = useState('')
  const navigate = useNavigate()
  return <main className="narrow inner-page"><PageTitle title="Your profile" />
    <section className="card">
      {user ? <><h2>{user.username}</h2><p>{user.email}</p><div className="actions">
        <Link to="/history" className="button secondary"><History size={16}/> Transfer history</Link>
        <button className="button secondary" onClick={() => void signOut().then(() => navigate('/')).catch(reason => setError(message(reason)))}><LogOut size={16}/> Sign out</button>
      </div></> : <Link className="button primary" to="/login">Sign in</Link>}
      {error && <Notice error>{error}</Notice>}
    </section>
  </main>
}

interface HistoryPageData { results: Transfer[]; previous: string | null; next: string | null }

export function HistoryPage() {
  const { user } = useAccount()
  const [data, setData] = useState<HistoryPageData>()
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState(0)
  useEffect(() => {
    if (!user) return
    let active = true
    setData(undefined)
    setError('')
    const params = new URLSearchParams({ page: String(page) })
    if (filter) params.set('status', filter)
    void api<HistoryPageData>('history/?' + params).then(result => {
      if (active) setData(result)
    }).catch(reason => { if (active) setError(message(reason)) })
    return () => { active = false }
  }, [user, page, filter, updated])
  async function remove(id: string) {
    if (!confirm('Remove this transfer from your account history?')) return
    try {
      await api('history/' + id + '/', { method: 'DELETE' })
      if (data?.results.length === 1 && page > 1) setPage(page - 1)
      else setUpdated(updated + 1)
    } catch (reason) { setError(message(reason)) }
  }
  return <main className="shell inner-page"><PageTitle title="Transfer history" description="Review transfers saved to your account." />
    {!user ? <section className="card"><p>Sign in to see your account history. Guest sessions are available under Recovery.</p>
      <div className="actions"><Link className="button primary" to="/login">Sign in</Link><Link className="button secondary" to="/recovery">Recovery</Link></div></section> :
      <section className="card">
        <div className="card-heading"><h2>Your transfers</h2><label className="filter">Status <select value={filter} onChange={event => {
          setFilter(event.target.value); setPage(1)
        }}><option value="">All statuses</option>{['waiting', 'transferring', 'paused', 'completed', 'cancelled', 'expired'].map(status =>
          <option key={status}>{status}</option>)}</select></label></div>
        {error && <Notice error>{error}</Notice>}
        {!data && !error && <p>Loading history…</p>}
        {data && !data.results.length && <p>No transfers match this view.</p>}
        <ul className="file-list">{data?.results.map(transfer => <li key={transfer.id}>
          <FileIcon /><span><strong>{transfer.files.map(file => file.name).join(', ')}</strong>
            <small className="block">{new Date(transfer.created_at).toLocaleString()} · {bytes(transfer.total_size)} · {transfer.status}</small>
          </span>
          <Link to={'/room/' + transfer.room_id} className="text-link">Open</Link>
          <button className="icon-button" aria-label="Delete history entry" onClick={() => void remove(transfer.id)}><Trash2 size={16}/></button>
        </li>)}</ul>
        {data && (data.previous || data.next) && <div className="actions">
          <button className="button secondary" disabled={!data.previous} onClick={() => setPage(page - 1)}>Previous</button>
          <button className="button secondary" disabled={!data.next} onClick={() => setPage(page + 1)}>Next</button>
        </div>}
      </section>}
  </main>
}

export function SettingsPage({ theme, toggle }: { theme: 'dark' | 'light'; toggle: () => void }) {
  return <main className="narrow inner-page"><PageTitle title="Settings" />
    <section className="card"><h2>Appearance</h2><p>Current theme is {theme}.</p>
      <button className="button secondary" onClick={toggle}>{theme === 'dark' ? <Sun size={17}/> : <Moon size={17}/>}
        Switch to {theme === 'dark' ? 'light' : 'dark'} theme</button>
    </section>
  </main>
}
