import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownToLine, Trash2 } from 'lucide-react'
import { Notice, PageTitle } from '../components/ui'
import { forgetCheckpoint, forgetRoom, getCheckpoints, listRooms } from '../lib/storage/database'
import type { Checkpoint } from '../lib/storage/database'
import { exportFile, removeStage } from '../lib/storage/opfs'
import type { RoomCredential } from '../types'
import { bytes, message } from '../utils/format'

export function RecoveryPage() {
  const [rooms, setRooms] = useState<RoomCredential[]>([])
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  async function load() {
    try {
      const [storedRooms, records] = await Promise.all([listRooms(), getCheckpoints()])
      setRooms(storedRooms.sort((a, b) => Date.parse(b.expires_at) - Date.parse(a.expires_at)))
      setCheckpoints(records.filter(record => record.status !== 'skipped'))
    } catch (reason) { setError(message(reason)) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  async function discard(record: Checkpoint) {
    if (!confirm('Delete this local staged file and its saved checkpoint?')) return
    try {
      await removeStage(record.storageKey)
      await forgetCheckpoint(record)
      await load()
    } catch (reason) { setError(message(reason)) }
  }

  async function download(record: Checkpoint) {
    try { await exportFile(record.offer.name, record.storageKey, false) }
    catch (reason) { setError(message(reason)) }
  }

  return <main className="shell inner-page"><PageTitle title="Transfer recovery" description="Reopen a room or manage the files staged by this browser." />
    {error && <Notice error>{error}</Notice>}
    <section className="card"><h2>Saved rooms</h2>
      {!rooms.length && <p>{loading ? 'Looking for saved rooms…' : 'There are no rooms saved in this browser yet.'}</p>}
      <ul className="file-list">{rooms.map(room => <li key={room.id}><span>
        <strong>{room.role === 'sender' ? 'Send room' : 'Receive room'} · {room.id.slice(0, 8)}</strong>
        <small className="block">Expires {new Date(room.expires_at).toLocaleString()}</small></span>
        {Date.parse(room.expires_at) > Date.now() && <Link className="button secondary" to={'/room/' + room.id}>Reopen</Link>}
        <button className="icon-button" aria-label="Forget room" onClick={() => {
          if (confirm('Forget this browser’s credential for the room?')) void forgetRoom(room.id).then(load).catch(reason => setError(message(reason)))
        }}><Trash2 size={16}/></button>
      </li>)}</ul>
    </section>
    <section className="card"><h2>Local files</h2>
      {!checkpoints.length && <p>Verified downloads and recoverable partial files appear here.</p>}
      <ul className="file-list">{checkpoints.map(record => <li key={record.id}><span>
        <strong>{record.offer.name}</strong>
        <small className="block">{record.status === 'completed' ? 'Verified' : 'Incomplete'} · {bytes(record.offset)} of {bytes(record.offer.size)}</small>
      </span>
        {record.status === 'completed' && <button className="button secondary" onClick={() => void download(record)}><ArrowDownToLine size={16}/> Download</button>}
        <button className="icon-button" aria-label={'Delete staged ' + record.offer.name} onClick={() => void discard(record)}><Trash2 size={16}/></button>
      </li>)}</ul>
    </section>
  </main>
}
