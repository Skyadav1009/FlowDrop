export type Role = 'sender' | 'receiver'
export type ConnectionType = '' | 'direct' | 'relay'

export interface ListedFile {
  id: string
  position: number
  name: string
  size: number
  mime_type: string
  status: 'queued' | 'completed' | 'skipped'
  confirmed_bytes: number
  checksum: string
}

export interface Transfer {
  id: string
  room_id: string
  total_size: number
  confirmed_bytes: number
  status: 'waiting' | 'transferring' | 'paused' | 'completed' | 'cancelled' | 'expired'
  connection_type: ConnectionType
  created_at: string
  completed_at: string | null
  files: ListedFile[]
}

export interface Room {
  id: string
  role: Role
  code: string | null
  invite_expires_at: string
  expires_at: string
  participant_id: string
  peer_id: string | null
  approved: boolean
  transfer: Transfer | null
}

export interface RoomCredential {
  id: string
  role: Role
  token: string
  invitation?: string
  expires_at: string
}

export interface User {
  id: string
  username: string
  email: string
  date_joined: string
}
