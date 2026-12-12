import { api, roomPath } from '../../services/api'
import type { ConnectionType, RoomCredential } from '../../types'
import { retryDelay, SignalingSocket } from '../signaling/socket'
import type { Signal } from '../signaling/socket'

export type ConnectionState = 'waiting' | 'connecting' | 'connected' | 'reconnecting' | 'closed'

interface PeerCallbacks {
  updateRoom: () => Promise<boolean>
  channel: (channel: RTCDataChannel, maximum: number) => void
  disconnected: () => void
  connection: (state: ConnectionState, transport?: ConnectionType) => void
  error: (description: string) => void
  signaling: (online: boolean) => void
}

export class PeerLink {
  private readonly socket: SignalingSocket
  private peer?: RTCPeerConnection
  private channel?: RTCDataChannel
  private attempt = 0
  private retryTimer?: number
  private deadline?: number
  private generation?: string
  private local: RTCIceCandidateInit[] = []
  private remote: RTCIceCandidateInit[] = []
  private announced = false
  private chain = Promise.resolve()
  private stopped = false
  private permitted = false
  private readyFromPeer = false

  constructor(private readonly room: RoomCredential, private readonly ui: PeerCallbacks) {
    this.socket = new SignalingSocket(room, event => {
      this.chain = this.chain.then(() => this.signal(event)).catch(error => {
        if (this.stopped) return
        this.ui.error(error instanceof Error ? error.message : 'Peer negotiation failed.')
        this.retry()
      })
    }, (status, code) => {
      ui.signaling(status === 'online')
      if (status === 'closed') {
        this.close()
        ui.connection('closed')
        ui.error(code === 4409 ? 'This transfer was opened in another tab.' : 'Room access expired or was revoked.')
      } else if (status === 'reconnecting' && this.channel?.readyState !== 'open') {
        ui.connection('reconnecting')
      }
    })
  }

  private async signal(event: Signal) {
    if (this.stopped) return
    switch (event.type) {
      case 'joined':
      case 'room_changed':
      case 'peer_joined': {
        const allowed = await this.ui.updateRoom()
        if (this.stopped) return
        this.permitted = allowed
        if (!allowed) return
        if (this.room.role === 'receiver' && this.channel?.readyState !== 'open') {
          // An approved receiver joining a new socket without a channel may
          // have replaced a browser whose old transport still looks open.
          this.socket.send({ type: event.type === 'joined' ? 'reconnect' : 'peer_ready' })
        } else if (this.room.role === 'sender' && this.readyFromPeer && !this.peer) {
          await this.offer()
        }
        return
      }
      case 'peer_left':
        this.readyFromPeer = false
        if (this.channel?.readyState !== 'open') this.ui.connection('waiting')
        return
      case 'peer_waiting':
        if (!this.peer) this.ui.connection('waiting')
        return
      case 'heartbeat':
        if (this.permitted && this.room.role === 'receiver' && !this.peer) {
          this.socket.send({ type: 'peer_ready' })
        }
        return
      case 'peer_ready':
      case 'reconnect':
        if (this.room.role === 'sender') {
          this.readyFromPeer = true
          if (!this.permitted) this.permitted = await this.ui.updateRoom()
          if (this.permitted && (event.type === 'reconnect' || !this.peer)) await this.offer()
        } else if (this.permitted && event.type === 'reconnect') {
          this.reset()
          this.socket.send({ type: 'peer_ready' })
        }
        return
      case 'offer':
        if (!this.permitted || this.room.role !== 'receiver') return
        if (event.generation === this.generation) return
        await this.answer(event.generation, event.payload)
        return
      case 'answer':
        if (event.generation !== this.generation || this.peer?.signalingState !== 'have-local-offer') return
        await this.peer.setRemoteDescription(event.payload)
        await this.drainCandidates()
        return
      case 'ice_candidate':
        if (event.generation !== this.generation || !this.peer) return
        if (this.peer.remoteDescription) await this.peer.addIceCandidate(event.payload)
        else if (this.remote.length < 128) this.remote.push(event.payload)
        return
    }
  }

  private async create(generation: string) {
    window.clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    this.reset()
    this.generation = generation
    this.ui.connection(this.attempt ? 'reconnecting' : 'connecting')
    const { iceServers } = await api<RTCConfiguration>(roomPath(this.room.id) + 'ice-servers/', { room: this.room })
    if (this.stopped || this.generation !== generation) return
    const peer = new RTCPeerConnection({ iceServers })
    this.peer = peer
    peer.onicecandidate = ({ candidate }) => {
      if (!candidate || peer !== this.peer || !this.generation) return
      const payload = candidate.toJSON()
      if (this.announced) this.socket.send({ type: 'ice_candidate', generation: this.generation, payload })
      else if (this.local.length < 128) this.local.push(payload)
    }
    const status = () => {
      if (this.peer !== peer) return
      if (peer.connectionState === 'failed' || peer.iceConnectionState === 'failed') this.retry(0)
      if (peer.connectionState === 'disconnected' || peer.iceConnectionState === 'disconnected') this.retry(3500)
      if (peer.connectionState === 'connected' && peer.iceConnectionState !== 'disconnected') {
        window.clearTimeout(this.retryTimer)
        this.retryTimer = undefined
      }
    }
    peer.onconnectionstatechange = status
    peer.oniceconnectionstatechange = status
    peer.ondatachannel = ({ channel }) => {
      if (this.channel || channel.label !== 'flowdrop-v1' || !channel.ordered ||
          channel.maxRetransmits !== null || channel.maxPacketLifeTime !== null) channel.close()
      else this.bind(channel, peer)
    }
    this.deadline = window.setTimeout(() => {
      this.ui.error('Could not connect to the other device. Try the same network, or ask the operator about TURN relay.')
      this.retry(0)
    }, 60_000)
    return peer
  }

  private async offer() {
    const generation = crypto.randomUUID()
    const peer = await this.create(generation)
    if (!peer) return
    this.bind(peer.createDataChannel('flowdrop-v1', { ordered: true }), peer)
    await peer.setLocalDescription(await peer.createOffer())
    this.publishLocal(peer, generation, 'offer')
  }

  private async answer(generation: string, description: RTCSessionDescriptionInit) {
    const peer = await this.create(generation)
    if (!peer) return
    await peer.setRemoteDescription(description)
    await peer.setLocalDescription(await peer.createAnswer())
    this.publishLocal(peer, generation, 'answer')
  }

  private publishLocal(peer: RTCPeerConnection, generation: string, type: 'offer' | 'answer') {
    if (peer !== this.peer || !peer.localDescription) return
    this.socket.send({ type, generation, payload: { type, sdp: peer.localDescription.sdp } })
    this.announced = true
    for (const payload of this.local) this.socket.send({ type: 'ice_candidate', generation, payload })
    this.local = []
  }

  private async drainCandidates() {
    for (const candidate of this.remote.splice(0)) await this.peer?.addIceCandidate(candidate)
  }

  private bind(channel: RTCDataChannel, peer: RTCPeerConnection) {
    this.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      if (this.peer !== peer) return
      window.clearTimeout(this.deadline)
      this.attempt = 0
      this.ui.connection('connected')
      this.ui.channel(channel, peer.sctp?.maxMessageSize ?? 65_536)
      void this.transport(peer)
    }
    channel.onclose = () => {
      if (this.peer === peer) this.retry(0)
    }
  }

  private async transport(peer: RTCPeerConnection) {
    try {
      const reports = await peer.getStats()
      const transport = [...reports.values()].find(report => report.type === 'transport' && report.selectedCandidatePairId)
      const pair = transport && reports.get(transport.selectedCandidatePairId)
      const local = pair && reports.get(pair.localCandidateId)
      const remote = pair && reports.get(pair.remoteCandidateId)
      if (this.peer === peer && local?.candidateType && remote?.candidateType) {
        this.ui.connection('connected',
          local.candidateType === 'relay' || remote.candidateType === 'relay' ? 'relay' : 'direct')
      }
    } catch {
      // Some browsers expose no selected pair for a data-only connection.
    }
  }

  retry(delay = 0) {
    if (this.stopped || !this.permitted) return
    if (this.retryTimer !== undefined) {
      if (delay) return
      window.clearTimeout(this.retryTimer)
    }
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined
      this.reset()
      this.ui.connection('reconnecting')
      if (this.attempt >= 6) {
        this.ui.error('Automatic reconnection timed out. Select Retry connection after both devices are online.')
        return
      }
      this.attempt += 1
      if (this.room.role === 'receiver') this.socket.send({ type: 'reconnect' })
      else if (this.readyFromPeer) {
        this.chain = this.chain.then(() => this.offer()).catch(() => this.retry())
      } else {
        this.socket.send({ type: 'reconnect' })
      }
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = undefined
        if (this.channel?.readyState !== 'open') this.retry()
      }, Math.max(5000, retryDelay(this.attempt) * 3))
    }, delay)
  }

  retryNow() {
    this.attempt = 0
    this.retry()
  }

  private reset() {
    window.clearTimeout(this.deadline)
    const channel = this.channel
    const peer = this.peer
    this.channel = this.peer = undefined
    this.generation = undefined
    this.remote = this.local = []
    this.announced = false
    if (channel || peer) this.ui.disconnected()
    if (channel) {
      channel.onopen = channel.onclose = channel.onmessage = null
      channel.close()
    }
    peer?.close()
  }

  close() {
    this.stopped = true
    window.clearTimeout(this.retryTimer)
    this.reset()
    this.socket.close()
  }
}
