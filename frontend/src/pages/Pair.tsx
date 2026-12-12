import { useContext, useEffect, useRef, useState } from 'react'
import type { DragEvent, FormEvent } from 'react'
import { ArrowDownToLine, ArrowRight, CloudUpload, FileText, Link2, LockKeyhole, Plus, Radio, Send, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Notice } from '../components/ui'
import { SourceContext } from '../context/sources'
import { api } from '../services/api'
import { saveRoom } from '../lib/storage/database'
import type { Room, RoomCredential } from '../types'
import { bytes, message } from '../utils/format'

interface RoomResponse extends Room, RoomCredential {}

export function SendForm() {
  const [files, setFiles] = useState<File[]>([])
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const sources = useContext(SourceContext)

  function add(incoming: File[]) {
    setError('')
    setFiles(previous => [...previous, ...incoming])
  }

  function drop(event: DragEvent) {
    event.preventDefault()
    setDrag(false)
    add([...event.dataTransfer.files])
  }

  async function create() {
    if (busy || !files.length) return
    if (!isSecureContext || !window.RTCPeerConnection) {
      setError('Open FlowDrop over HTTPS or localhost in a browser that supports WebRTC.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const room = await api<RoomResponse>('rooms/', {
        method: 'POST', body: { files: files.map(file => ({ name: file.name, size: file.size, mime_type: file.type })) },
      })
      await saveRoom({
        id: room.id, role: room.role, token: room.token, invitation: room.invitation, expires_at: room.expires_at,
      })
      room.transfer?.files.forEach((file, index) => sources.set(file.id, files[index]))
      navigate('/room/' + room.id)
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <div className="form-heading"><span className="panel-icon"><Send size={20} /></span><div>
      <h2>Send files</h2><p>Choose what you’d like to share.</p>
    </div></div>
    <input data-testid="source-files" ref={input} type="file" multiple hidden
      onChange={event => { add(Array.from(event.target.files ?? [])); event.target.value = '' }} />
    <button type="button" className={'dropzone' + (drag ? ' dragging' : '')} onClick={() => input.current?.click()}
      onDragOver={event => { event.preventDefault(); setDrag(true) }}
      onDragLeave={() => setDrag(false)} onDrop={drop} disabled={busy}>
      <span className="upload-icon"><CloudUpload size={24} /></span>
      <strong>{files.length ? 'Add more files' : 'Drag and drop your files here'}</strong>
      <span>{files.length ? 'or drop additional files here' : <>or <b>browse files</b> from your device</>}</span>
    </button>
    {files.length > 0 && <ul className="file-list">
      {files.map((file, index) => <li key={index}><FileText size={16} /><span>{file.name}</span><small>{bytes(file.size)}</small>
        <button aria-label={'Remove ' + file.name} className="icon-button plain" disabled={busy}
          onClick={() => setFiles(previous => previous.filter((_, position) => index !== position))}><X size={16} /></button></li>)}
    </ul>}
    {error && <Notice error>{error}</Notice>}
    <button className="button primary wide" disabled={!files.length || busy} onClick={() => void create()}>
      {busy ? 'Creating room…' : 'Create transfer'} <ArrowRight size={16} />
    </button>
  </>
}

export function ReceiveForm() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [invitation, setInvitation] = useState('')
  const [linkMode, setLinkMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const savedLink = new URLSearchParams(location.hash.slice(1)).get('invite')
    if (!savedLink) return
    setInvitation(location.href)
    setLinkMode(true)
    // The bearer invitation stays in React memory after the fragment is read.
    history.replaceState(history.state, '', location.pathname + location.search)
  }, [])

  async function join(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (!isSecureContext || !RTCPeerConnection || !navigator.storage?.getDirectory) {
        throw new Error('Receiving requires secure browser storage and WebRTC. Try desktop Chrome or Edge.')
      }
      let body: Record<string, string> = { code }
      if (linkMode) {
        let url: URL
        try { url = new URL(invitation.trim()) } catch { throw new Error('Paste a full FlowDrop invitation link.') }
        const params = new URLSearchParams(url.hash.slice(1))
        const room_id = params.get('room')
        const token = params.get('invite')
        if (url.origin !== location.origin || !room_id || !token) throw new Error('This link is invalid for this FlowDrop site.')
        body = { room_id, invitation: token }
      }
      const room = await api<RoomResponse>('rooms/join/', { method: 'POST', body })
      await saveRoom({ id: room.id, role: room.role, token: room.token, expires_at: room.expires_at })
      navigate('/room/' + room.id)
    } catch (error) {
      setError(message(error))
    } finally {
      setBusy(false)
    }
  }

  return <form onSubmit={join}>
    <div className="form-heading"><span className="panel-icon receive"><ArrowDownToLine size={21} /></span><div>
      <h2>Receive files</h2><p>Pair with a device that’s ready to send.</p>
    </div></div>
    {linkMode ? <label className="field">Invitation link
      <input value={invitation} type="url" placeholder="https://…" onChange={event => setInvitation(event.target.value)} required />
    </label> : <label className="field">Pairing code
      <input className="code-input" value={code} inputMode="numeric" pattern="[0-9]{6}" autoComplete="off"
        placeholder="000000" onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} required />
    </label>}
    <button type="button" className="text-link link-toggle" onClick={() => { setError(''); setLinkMode(!linkMode) }}>
      {linkMode ? <Radio size={15} /> : <Link2 size={15} />}
      {linkMode ? 'Enter a pairing code' : 'Use an invitation link'}
    </button>
    {error && <Notice error>{error}</Notice>}
    <button className="button primary wide" disabled={busy || (linkMode ? !invitation : code.length !== 6)}>
      {busy ? 'Joining room…' : 'Join transfer'} <ArrowRight size={16} />
    </button>
  </form>
}

export function PairPanel({ mode }: { mode: 'send' | 'receive' }) {
  return <section className="pair-panel" aria-label="Transfer setup">
    <nav className="switch-tabs" aria-label="Transfer direction">
      <Link to="/send" className={mode === 'send' ? 'selected' : ''}><Send size={15} /> Send</Link>
      <Link to="/receive" className={mode === 'receive' ? 'selected' : ''}><ArrowDownToLine size={16} /> Receive</Link>
    </nav>
    <div className="form-inner">{mode === 'send' ? <SendForm /> : <ReceiveForm />}</div>
    <footer className="form-footer"><LockKeyhole size={13} /> Encrypted peer-to-peer transfer</footer>
  </section>
}

export function PairPage({ mode }: { mode: 'send' | 'receive' }) {
  return <main className="narrow inner-page">
    <Link to="/" className="back-link">← Back to home</Link>
    <header className="page-title"><span className="eyebrow">DEVICE PAIRING</span>
      <h1>{mode === 'send' ? 'Start a transfer' : 'Join a transfer'}</h1>
      <p>{mode === 'send' ? 'Create a room and invite the receiving device.' : 'Enter a code or open an invitation from the sender.'}</p>
    </header>
    <PairPanel mode={mode} />
    <Link to="/recovery" className="text-link recovery-link"><Plus size={15} /> Resume a previous transfer</Link>
  </main>
}
