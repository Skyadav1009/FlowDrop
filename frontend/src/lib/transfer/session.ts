import type { Room, RoomCredential, Transfer } from '../../types'
import { api, roomPath } from '../../services/api'
import { getCheckpoints, putCheckpoint } from '../storage/database'
import type { Checkpoint } from '../storage/database'
import { PeerLink } from '../webrtc/peer'
import type { ConnectionState } from '../webrtc/peer'
import { TransferWire } from './wire'
import { SenderFlow } from './sender'
import { ReceiverFlow } from './receiver'
import { negotiateChunk } from './protocol'
import type { Offer } from './protocol'
import { transition } from './flow'
import type { FlowCallbacks, Phase } from './flow'
import { Meter } from './stats'
import type { Rate } from './stats'

export interface LiveRoom {
  room?: Room
  phase: Phase
  connection: ConnectionState
  transport: '' | 'direct' | 'relay'
  signaling: boolean
  offer?: Offer
  moved: number
  verified: number
  resumedAt: number
  checkpointTime?: number
  rate: Rate
  reconnects: number
  pausedTime: number
  error: string
  downloads: Checkpoint[]
  finalized: Partial<Record<string, 'completed' | 'skipped'>>
}

export const initialLive: LiveRoom = {
  phase: 'ready', connection: 'waiting', signaling: false, transport: '',
  moved: 0, verified: 0, resumedAt: 0, rate: { current: 0, average: 0, eta: null, duration: 0 },
  reconnects: 0, pausedTime: 0, error: '', downloads: [], finalized: {},
}

export class TransferRoomSession {
  private view = { ...initialLive }
  private readonly peer: PeerLink
  private wire?: TransferWire
  private sender?: SenderFlow
  private receiver?: ReceiverFlow
  private meter = new Meter()
  private closed = false
  private connected = false
  private pausedAt = 0
  private lastProgressReport = 0
  private reporting = Promise.resolve()
  private tick: number
  private expiryTimer: number
  private finishTimer?: number

  constructor(
    private readonly credential: RoomCredential,
    private readonly sources: Map<string, File>,
    private readonly output: (state: LiveRoom) => void,
  ) {
    this.peer = new PeerLink(credential, {
      updateRoom: this.sync,
      channel: (channel, max) => this.open(channel, max),
      disconnected: () => this.detach(),
      connection: (connection, transport) => {
        const reconnects = connection === 'connected' && this.view.connection !== 'connected' && this.connected
          ? this.view.reconnects + 1 : this.view.reconnects
        if (connection === 'connected') this.connected = true
        this.update({ connection, transport: transport ?? (connection === 'connected' ? this.view.transport : ''), reconnects })
      },
      error: message => this.error(message),
      signaling: signaling => this.update({ signaling }),
    })
    void this.sync().catch(error => this.error(error))
    this.tick = window.setInterval(() => {
      if (this.view.phase === 'transferring' && this.view.offer) {
        this.update({ rate: this.meter.sample(this.view.verified, this.view.offer.size) })
      }
    }, 750)
    this.expiryTimer = window.setTimeout(() => {
      this.update({ error: 'This room has expired.', connection: 'closed' })
      if (this.view.phase !== 'completed') this.update({ phase: 'cancelled' })
      this.close()
    }, Math.max(0, Math.min(2 ** 31 - 1, Date.parse(credential.expires_at) - Date.now())))
  }

  private update(patch: Partial<LiveRoom>) {
    if (this.closed) return
    this.view = { ...this.view, ...patch }
    this.output(this.view)
  }

  private error(error: unknown) {
    this.update({ error: error instanceof Error ? error.message : String(error) })
  }

  private restore = async (transfer?: Transfer | null) => {
    if (this.credential.role !== 'receiver' || !transfer) return
    const records = (await getCheckpoints()).filter(item => item.offer.transferId === transfer.id)
    if (this.closed) return
    this.update({ downloads: records.filter(item => item.status === 'completed') })
    for (const record of records) {
      if (record.status !== 'partial' && !record.reported && this.view.phase !== 'cancelled') this.report(record)
    }
  }

  private sync = async () => {
    const room = await api<Room>(roomPath(this.credential.id), { room: this.credential })
    if (this.closed) return false
    this.update({ room })
    if (room.transfer?.status === 'cancelled' || room.transfer?.status === 'expired') {
      this.update({ phase: 'cancelled' })
      this.close()
      return false
    }
    if (room.transfer?.status === 'completed' && !this.wire) this.update({ phase: 'completed' })
    void this.restore(room.transfer).catch(error => this.error(error))
    return room.approved
  }

  private getFile = (id: string) => this.view.room?.transfer?.files.find(file => file.id === id)

  private open(channel: RTCDataChannel, max: number) {
    const transfer = this.view.room?.transfer
    if (!transfer) {
      channel.close()
      return
    }
    this.detach()
    this.update({ error: '' })
    const paused = transfer.status === 'paused' || this.view.phase === 'paused'
    const callbacks: FlowCallbacks = {
      phase: (phase, offer) => {
        if (phase === 'completed' && !this.view.room?.transfer?.files.some(file =>
          (this.view.finalized[file.id] ?? file.status) === 'completed')) phase = 'cancelled'
        const prior = this.view.phase
        // An offer may be reissued on a new channel even if the REST summary is already terminal.
        const next = transition(prior, phase)
        const freshOffer = offer && this.view.offer?.fileId !== offer.fileId
        if (phase === 'transferring' && prior !== 'transferring') this.meter.reset(this.view.verified)
        if (phase === 'paused' && !this.pausedAt) this.pausedAt = Date.now()
        const pausedTime = this.view.pausedTime + (phase !== 'paused' && this.pausedAt
          ? (Date.now() - this.pausedAt) / 1000 : 0)
        if (phase !== 'paused') this.pausedAt = 0
        this.update({
          phase: next, offer: offer ?? this.view.offer, pausedTime,
          ...(freshOffer ? { moved: 0, verified: 0, resumedAt: 0, checkpointTime: undefined } : {}),
        })
        if (next === 'completed' || next === 'cancelled') this.finish()
      },
      progress: (moved, verified, checkpointTime) => {
        this.update({ moved, verified, checkpointTime: checkpointTime ?? this.view.checkpointTime })
      },
      resumed: offset => {
        this.meter.reset(offset)
        this.update({ moved: offset, verified: offset, resumedAt: offset, error: '' })
      },
      sourceFile: id => this.sources.get(id),
      nextFile: () => this.view.room?.transfer?.files.find(file =>
        file.status === 'queued' && !this.view.finalized[file.id]),
      result: (id, result) => {
        this.sources.delete(id)
        this.update({ finalized: { ...this.view.finalized, [id]: result } })
      },
      checkpoint: record => this.checkpoint(record),
      error: error => this.error(error),
    }
    const wire = new TransferWire(channel, async message => {
      if (!(message instanceof ArrayBuffer) && message.type === 'cancel') {
        this.update({ phase: 'cancelled' })
        this.close()
        return
      }
      if (!(message instanceof ArrayBuffer) && message.type === 'error') {
        this.update({ phase: 'failed', error: 'The other device reported a transfer error. Retry to use the saved checkpoint.' })
        wire.dispose()
        return
      }
      if (this.sender) await this.sender.receive(message)
      else if (this.receiver) await this.receiver.receive(message)
    }, error => {
      this.update({ phase: 'failed' })
      this.error(error)
    })
    this.wire = wire
    if (this.credential.role === 'sender') {
      try {
        const configured = import.meta.env.VITE_CHUNK_SIZE
        this.sender = new SenderFlow(wire, transfer.id, negotiateChunk(max, configured ? Number(configured) : undefined), callbacks)
        this.sender.setPaused(paused)
        void this.sender.start()
      } catch (error) {
        wire.fail(error)
      }
    } else {
      this.receiver = new ReceiverFlow(wire, transfer.id, this.getFile, callbacks)
      this.receiver.setPaused(paused)
    }
  }

  private checkpoint(record: Checkpoint) {
    if (record.status !== 'partial') {
      const finalized = { ...this.view.finalized, [record.id]: record.status }
      const downloads = this.view.downloads.filter(item => item.id !== record.id)
      if (record.status === 'completed') downloads.push(record)
      this.update({ finalized, downloads })
      if (!record.reported) this.report(record)
      return
    }
    if (Date.now() - this.lastProgressReport >= 4500) {
      this.lastProgressReport = Date.now()
      this.report(record)
    }
  }

  private report(record: Checkpoint) {
    this.reporting = this.reporting.then(async () => {
      const room = this.view.room
      if (this.closed || !room?.transfer) return
      const transfer = await api<Transfer>(
        roomPath(room.id) + 'transfers/' + room.transfer.id + '/files/',
        {
          method: 'POST', room: this.credential,
          body: {
            file_id: record.id, offset: record.offset,
            result: record.status === 'partial' ? 'progress' : record.status,
            ...(record.status === 'completed' ? { checksum: record.offer.fingerprint } : {}),
            connection_type: this.view.transport,
          },
        },
      )
      if (record.status !== 'partial') await putCheckpoint({ ...record, reported: true })
      const settled = transfer.status === 'completed' || transfer.status === 'cancelled'
      this.update({
        room: { ...this.view.room!, transfer },
        ...(settled && this.view.phase === 'ready'
          ? { phase: transfer.status === 'completed' ? 'completed' : 'cancelled' } : {}),
      })
      if (settled) this.finish()
    }).catch(error => {
      if (record.status !== 'partial') this.error(error)
    })
  }

  async decide(approve: boolean) {
    const room = this.view.room
    if (!room?.peer_id) return
    try {
      const updated = await api<Room>(roomPath(room.id) + 'decision/', {
        method: 'POST', room: this.credential, body: { approve, participant_id: room.peer_id },
      })
      this.update({ room: updated, error: '' })
    } catch (error) {
      this.error(error)
    }
  }

  private detach() {
    this.wire?.dispose()
    this.sender?.dispose()
    this.receiver?.dispose()
    this.wire = this.sender = this.receiver = undefined
    if (!['ready', 'completed', 'cancelled'].includes(this.view.phase)) this.update({ phase: 'ready' })
  }

  retry() {
    this.update({ error: '' })
    this.peer.retryNow()
  }

  select(fileId: string, file: File) {
    this.sources.set(fileId, file)
    this.update({ error: '' })
    void this.sender?.start()
  }

  async accept(skip = false) {
    this.update({ error: '' })
    try {
      if (skip) await this.receiver?.skip()
      else await this.receiver?.accept()
    } catch (error) {
      this.error(error)
    }
  }

  async skipQueued(fileId: string) {
    const transfer = this.view.room?.transfer
    if (!transfer) return
    try {
      const updated = await api<Transfer>(
        roomPath(transfer.room_id) + 'transfers/' + transfer.id + '/files/' + fileId + '/skip/',
        { method: 'POST', room: this.credential },
      )
      this.sources.delete(fileId)
      this.update({ room: { ...this.view.room!, transfer: updated }, error: '' })
    } catch (error) {
      this.error(error)
    }
  }

  async action(type: 'pause' | 'resume' | 'cancel') {
    const transfer = this.view.room?.transfer
    if (!transfer) return
    if (type !== 'cancel') {
      this.sender?.setPaused(type === 'pause')
      this.receiver?.setPaused(type === 'pause')
      this.wire?.send({ type })
    }
    try {
      const updated = await api<Transfer>(
        roomPath(transfer.room_id) + 'transfers/' + transfer.id + '/actions/' + type + '/',
        { method: 'POST', room: this.credential },
      )
      this.update({ room: { ...this.view.room!, transfer: updated } })
      if (type === 'cancel') {
        this.wire?.send({ type: 'cancel' })
        this.update({ phase: 'cancelled' })
        this.close()
      }
    } catch (error) {
      this.error(error)
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    window.clearInterval(this.tick)
    window.clearTimeout(this.expiryTimer)
    window.clearTimeout(this.finishTimer)
    this.detach()
    this.peer.close()
  }

  private finish() {
    this.finishTimer ??= window.setTimeout(() => {
      this.update({ connection: 'closed', signaling: false })
      this.close()
    }, 1500)
  }
}
