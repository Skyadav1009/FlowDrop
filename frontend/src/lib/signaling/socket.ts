import { wsURL } from '../../services/api'
import type { RoomCredential } from '../../types'

type DescriptionEvent = { type: 'offer' | 'answer'; generation: string; payload: RTCSessionDescriptionInit }
type IceEvent = { type: 'ice_candidate'; generation: string; payload: RTCIceCandidateInit }
export type Signal = DescriptionEvent | IceEvent |
  { type: 'reconnect' | 'peer_ready' | 'peer_left' | 'peer_joined' | 'peer_waiting' | 'room_changed' |
          'joined' | 'heartbeat' | 'error' }

export function retryDelay(attempt: number, random = Math.random()) {
  return Math.min(15_000, 400 * 2 ** Math.min(attempt, 6)) * (0.7 + 0.3 * random)
}

export class SignalingSocket {
  private socket?: WebSocket
  private heartbeat?: number
  private timer?: number
  private tries = 0
  private stopped = false
  private joined = false
  private lastSeen = 0

  constructor(
    private readonly room: RoomCredential,
    private readonly message: (signal: Signal) => void,
    private readonly status: (state: 'online' | 'reconnecting' | 'closed', code?: number) => void,
  ) {
    window.addEventListener('online', this.online)
    this.connect()
  }

  private online = () => {
    if (!this.socket && !this.stopped) {
      window.clearTimeout(this.timer)
      this.connect()
    }
  }

  private connect() {
    const socket = new WebSocket(wsURL(this.room.id))
    this.socket = socket
    this.lastSeen = Date.now()
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: 'join_room', token: this.room.token }))
    }
    socket.onmessage = ({ data }) => {
      this.lastSeen = Date.now()
      const event = JSON.parse(data) as Signal
      if (event.type === 'joined') {
        this.joined = true
        this.tries = 0
        this.status('online')
      }
      this.message(event)
    }
    this.heartbeat = window.setInterval(() => {
      if (Date.now() - this.lastSeen > 42_000) {
        socket.close()
        return
      }
      this.send({ type: 'heartbeat' })
    }, 14_000)
    socket.onclose = ({ code }) => {
      window.clearInterval(this.heartbeat)
      this.socket = undefined
      this.joined = false
      if (this.stopped) return
      if (code === 4403 || code === 4409) {
        this.status('closed', code)
        return
      }
      this.status('reconnecting')
      this.timer = window.setTimeout(() => this.connect(), retryDelay(this.tries++))
    }
  }

  send(event: Signal) {
    if (this.joined && this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(event))
  }

  close() {
    this.stopped = true
    window.removeEventListener('online', this.online)
    window.clearTimeout(this.timer)
    window.clearInterval(this.heartbeat)
    this.socket?.close()
  }
}
