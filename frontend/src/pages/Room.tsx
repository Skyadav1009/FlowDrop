import { useContext, useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowLeft, Check, CircleStop, Clipboard, FileCheck2, Pause, Play, QrCode, Radio, RotateCcw, ShieldCheck, WifiOff } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { FileIcon, Notice, PageTitle } from '../components/ui'
import { SourceContext } from '../context/sources'
import { loadRoom } from '../lib/storage/database'
import { exportFile } from '../lib/storage/opfs'
import { initialLive, TransferRoomSession } from '../lib/transfer/session'
import type { LiveRoom } from '../lib/transfer/session'
import { percentage } from '../lib/transfer/stats'
import type { RoomCredential } from '../types'
import { bytes, duration, message, peerCode } from '../utils/format'

const phaseNames = {
  ready: 'Waiting for file', select_source: 'Source file needed', preparing: 'Checking source file',
  offered: 'Waiting for acceptance', resuming: 'Checking saved data', transferring: 'Transferring',
  paused: 'Paused', verifying: 'Verifying SHA-256', completed: 'Completed', cancelled: 'Cancelled', failed: 'Transfer interrupted',
}

function Invite({ credential, code, expires }: { credential: RoomCredential; code: string | null; expires: string }) {
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(() => Date.parse(expires) <= Date.now())
  const invite = credential.invitation
    ? location.origin + '/receive#' + new URLSearchParams({ room: credential.id, invite: credential.invitation }) : ''
  useEffect(() => {
    if (!invite || expired) return
    let active = true
    void QRCode.toDataURL(invite, { margin: 2, width: 160, errorCorrectionLevel: 'M' })
      .then(value => { if (active) setQr(value) })
      .catch(reason => { if (active) setError(message(reason)) })
    return () => { active = false }
  }, [invite, expired])

  useEffect(() => {
    const id = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(expires) - Date.now()))
    return () => window.clearTimeout(id)
  }, [expires])

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite)
      setCopied(true)
    } catch (reason) {
      setError(message(reason))
    }
  }

  if (expired) return <Notice error>This invitation expired. Start a new transfer to invite a device.</Notice>
  return <section className="card invite-card">
    <div><span className="eyebrow">PAIRING CODE</span><div className="pair-code" data-testid="pairing-code">{code || '—'}</div>
      <p>Share this code with the receiving device.</p>
      {invite && <><button className="button secondary" onClick={() => void copy()}>
        {copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? 'Link copied' : 'Copy invitation link'}
      </button><input className="invite-url" aria-label="Invitation link" value={invite} readOnly onFocus={event => event.target.select()} /></>}
      {error && <Notice error>{error}</Notice>}
    </div>
    {qr && <div className="qr"><img src={qr} alt="Scan to open the invitation link" /><span><QrCode size={13}/> Scan to join</span></div>}
  </section>
}

function Progress({ live, skip }: { live: LiveRoom; skip?: (id: string) => void }) {
  const { offer, room } = live
  const transfer = room?.transfer
  if (!transfer) return null
  const completed = transfer.files.filter(file => (live.finalized[file.id] ?? file.status) === 'completed')
  const included = transfer.files.filter(file => (live.finalized[file.id] ?? file.status) !== 'skipped')
  const total = completed.reduce((sum, file) => sum + file.size, 0) +
    (offer && included.some(file => file.id === offer.fileId) && !completed.some(file => file.id === offer.fileId)
      ? live.verified : 0)
  const queuedBytes = included.reduce((sum, file) => sum + file.size, 0)
  const overall = percentage(total, queuedBytes, live.phase === 'completed')
  const current = offer ? percentage(live.verified, offer.size, completed.some(file => file.id === offer.fileId)) : 0
  const firstQueued = transfer.files.find(file => (live.finalized[file.id] ?? file.status) === 'queued')
  return <section className="card progress-card">
    <div className="card-heading"><div><span className="eyebrow">TRANSFER PROGRESS</span><h2>{offer?.name || 'File queue'}</h2></div>
      <span className="pill">{phaseNames[live.phase]}</span>
    </div>
    {offer && <><div className="progress-label"><span>{bytes(live.verified)} of {bytes(offer.size)} verified</span><strong>{current.toFixed(1)}%</strong></div>
      <progress aria-label="Verified file progress" value={current} max={100} />
      <div className="stats-grid">
        <div><span>Transferred</span><strong>{bytes(live.moved)}</strong></div>
        <div><span>Current speed</span><strong>{bytes(live.rate.current)}/s</strong></div>
        <div><span>Average speed</span><strong>{bytes(live.rate.average)}/s</strong></div>
        <div><span>ETA</span><strong>{duration(live.rate.eta)}</strong></div>
      </div>
      <div className="checkpoint-note"><ShieldCheck size={15} /> <span data-testid="verified-offset" data-offset={live.verified}>
        {live.checkpointTime ? 'Checkpoint saved at ' + new Date(live.checkpointTime).toLocaleTimeString() : 'Waiting for a verified checkpoint'}
      </span></div>
      {live.resumedAt > 0 && <div role="status" data-testid="resume-offset" data-offset={live.resumedAt}>
        Resuming from {bytes(live.resumedAt)} of {bytes(offer.size)}.
      </div>}
    </>}
    <div className="progress-label"><span>Overall verified</span><strong>{overall.toFixed(1)}%</strong></div>
    <progress aria-label="Overall verified progress" value={overall} max={100} />
    <ul className="file-list queue">
      {transfer.files.map(file => <li key={file.id}><FileIcon /> <span>{file.name}</span><small>{bytes(file.size)}</small>
        <span className="queue-status">{live.finalized[file.id] ?? file.status}</span>
        {skip && firstQueued && file.position > firstQueued.position && file.status === 'queued' && !live.finalized[file.id] &&
          <button className="icon-button plain" aria-label={'Skip queued ' + file.name}
            onClick={() => skip(file.id)}><CircleStop size={16}/></button>}</li>)}
    </ul>
    {offer && <div className="session-metrics">
      <span>Active time {duration(live.rate.duration)}</span><span>Paused {duration(live.pausedTime)}</span><span>Reconnects {live.reconnects}</span>
    </div>}
  </section>
}

export function RoomPage() {
  const { id = '' } = useParams()
  const [credential, setCredential] = useState<RoomCredential>()
  const [live, setLive] = useState(initialLive)
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState('')
  const controller = useRef<TransferRoomSession>(undefined)
  const sources = useContext(SourceContext)
  const original = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let active = true
    setLive(initialLive)
    setError('')
    setCredential(undefined)
    void loadRoom(id).then(saved => {
      if (!active) return
      if (!saved) { setError('This browser has no credential for the room. Open a current invitation to join.'); return }
      if (Date.parse(saved.expires_at) <= Date.now()) { setError('This room has expired.'); return }
      setCredential(saved)
      controller.current = new TransferRoomSession(saved, sources, setLive)
    }).catch(reason => { if (active) setError(message(reason)) })
    return () => { active = false; controller.current?.close(); controller.current = undefined }
  }, [id, sources])

  const room = live.room
  const sender = credential?.role === 'sender'
  const source = room?.transfer?.files.find(file => file.status === 'queued' && !live.finalized[file.id])
  const save = async (name: string, key: string, picker: boolean) => {
    setStorageError('')
    try { await exportFile(name, key, picker) }
    catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) setStorageError(message(reason))
    }
  }
  const stopped = ['completed', 'cancelled'].includes(live.phase)
  const linkText = live.transport === 'relay' ? 'TURN relay' : live.transport === 'direct' ? 'Direct P2P'
    : live.connection === 'connected' ? 'Peer connected' : live.connection
  return <main className="room-page shell inner-page">
    <Link to="/" className="back-link"><ArrowLeft size={15}/> Home</Link>
    <PageTitle eyebrow={sender ? 'SENDER ROOM' : 'TRANSFER ROOM'} title={sender ? 'Your transfer room' : 'Incoming transfer'}
      description={sender ? 'Invite one device and verify its pairing ID before sharing.' : 'Review each file before accepting it onto this device.'} />
    {error && <Notice error>{error}</Notice>}
    {live.error && <Notice error>{live.error}</Notice>}
    {credential && !room && !error && !live.error && <Notice>Loading room…</Notice>}
    {room && <>
      <div className="room-bar">
        <span className={'pill connection ' + live.connection}>
          {live.connection === 'connected' ? <Radio size={15}/> : <WifiOff size={15}/>} {linkText}
        </span>
        <span className="pill"><span className={'status-dot' + (live.signaling ? '' : ' offline')} />
          {live.signaling ? 'Signaling online' : 'Signaling offline'}</span>
        <span className="pill">Room expires {new Date(room.expires_at).toLocaleString()}</span>
      </div>
      {sender && !room.approved && !stopped && credential && <Invite credential={credential} code={room.code} expires={room.invite_expires_at} />}
      {!room.approved && !sender && <Notice>Waiting for the sender to approve this device. Your pairing ID is <strong>{peerCode(room.participant_id)}</strong>.</Notice>}
      {sender && room.peer_id && !room.approved && !stopped && <section className="card">
        <h2>A receiver wants to join</h2><p>Compare this ID with the one on the receiving device before approving.</p>
        <div className="actions"><code className="peer-id">{peerCode(room.peer_id)}</code>
          <button className="button primary" onClick={() => void controller.current?.decide(true)}>Approve receiver</button>
          <button className="button secondary" onClick={() => void controller.current?.decide(false)}>Reject receiver</button></div>
      </section>}
      {live.connection === 'reconnecting' && <Notice>
        {live.verified ? 'Connection lost. Your last verified checkpoint is saved. Reconnecting…' : 'Reconnecting to the other device…'}
      </Notice>}
      {room.approved && <Progress live={live} skip={sender && !stopped ? id => void controller.current?.skipQueued(id) : undefined} />}
      {sender && live.phase === 'select_source' && source && <section className="card">
        <h2>Reselect the original file</h2><p>Choose {source.name} to continue. FlowDrop checks the saved source digest when available.</p>
        <input type="file" ref={original} hidden data-testid="resume-source" onChange={event => {
          const file = event.target.files?.[0]
          if (file) controller.current?.select(source.id, file)
          event.target.value = ''
        }} />
        <button className="button primary" onClick={() => original.current?.click()}>Reselect original file</button>
      </section>}
      {!sender && live.phase === 'offered' && live.offer && <section className="card acceptance">
        <h2>Accept {live.offer.name}?</h2><p>{bytes(live.offer.size)} will be staged on this device. You can choose a save location after verification.</p>
        <div className="actions">
          <button className="button primary" onClick={() => void controller.current?.accept()}><ArrowDownToLine size={16}/> Accept file</button>
          <button className="button secondary" onClick={() => void controller.current?.accept(true)}>Skip file</button>
        </div>
      </section>}
      {live.phase === 'completed' && <Notice>Transfer completed and verified.</Notice>}
      {live.phase === 'cancelled' && <Notice>Transfer cancelled. Any staged partial files remain on this device.</Notice>}
      {live.downloads.length > 0 && <section className="card">
        <h2>Verified files</h2>
        {storageError && <Notice error>{storageError}</Notice>}
        <ul className="file-list downloads">{live.downloads.map(record => <li key={record.id}>
          <FileCheck2 size={18}/><span>{record.offer.name}</span>
          <button className="button secondary" onClick={() => void save(record.offer.name, record.storageKey, true)}>Save as</button>
          <button className="button secondary" onClick={() => void save(record.offer.name, record.storageKey, false)}>Download</button>
        </li>)}</ul>
      </section>}
      {!stopped && <div className="actions room-actions">
        {live.phase === 'transferring' && <button className="button secondary" onClick={() => void controller.current?.action('pause')}><Pause size={16}/> Pause</button>}
        {live.phase === 'paused' && <button className="button primary" onClick={() => void controller.current?.action('resume')}><Play size={16}/> Resume</button>}
        {room.approved && <button className="button secondary" onClick={() => controller.current?.retry()}><RotateCcw size={16}/> Retry connection</button>}
        {(room.approved || sender) && <button className="button danger" onClick={() => {
          if (confirm('Cancel this transfer for both devices? Saved partial files will remain on this device.')) void controller.current?.action('cancel')
        }}><CircleStop size={16}/> Cancel transfer</button>}
      </div>}
    </>}
  </main>
}
