export const VERSION = 1
export const BLOCK_SIZE = 1024 * 1024
export const DEFAULT_CHUNK = 16 * 1024
export const HEADER_SIZE = 20
export const HIGH_WATER = 512 * 1024
export const LOW_WATER = 128 * 1024
const MAGIC = 0x4644

export interface Offer {
  type: 'offer'
  version: 1
  transferId: string
  fileId: string
  name: string
  size: number
  modified: number
  fingerprint: string
  chunkSize: number
}

export type Control = Offer | ({ fileId: string } & (
  | { type: 'resume_request'; transferId: string; fingerprint: string; offset: number; version: 1 }
  | { type: 'resume_accepted' | 'ack'; offset: number }
  | { type: 'block'; offset: number; length: number; digest: string }
  | { type: 'end' | 'skip' }
  | { type: 'done'; digest: string }
)) | { type: 'pause' | 'resume' | 'cancel' | 'error' }

const isNatural = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
export const isDigest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)

export function validChunkSize(size: unknown): size is number {
  return isNatural(size) && size >= 256 && size <= DEFAULT_CHUNK && (size & (size - 1)) === 0
}

export function negotiateChunk(maxMessageSize: number, configured = DEFAULT_CHUNK) {
  if (!validChunkSize(configured)) throw new Error('Chunk configuration must be a power of two from 256 to 16384.')
  const available = maxMessageSize === 0 ? Infinity : maxMessageSize - HEADER_SIZE
  const size = Math.min(configured, 2 ** Math.floor(Math.log2(available)))
  if (!validChunkSize(size)) throw new Error('This connection supports only very small messages.')
  return size
}

export function parseControl(text: string): Control {
  if (text.length > 4096) throw new Error('Transfer control message is too large.')
  const data = JSON.parse(text) as Record<string, unknown> | null
  if (!data || typeof data !== 'object') throw new Error('Invalid transfer control message.')
  const simple = ['pause', 'resume', 'cancel', 'error']
  if (typeof data.type === 'string' && simple.includes(data.type)) return data as Control
  if (!isId(data.fileId)) throw new Error('Invalid file identifier.')
  switch (data.type) {
    case 'offer':
      if (data.version === VERSION && isId(data.transferId) && isDigest(data.fingerprint) &&
          isNatural(data.size) && isNatural(data.modified) && validChunkSize(data.chunkSize) &&
          typeof data.name === 'string' && data.name.length <= 240) return data as unknown as Offer
      break
    case 'resume_request':
      if (data.version === VERSION && isId(data.transferId) && isDigest(data.fingerprint) &&
          isNatural(data.offset)) return data as Control
      break
    case 'resume_accepted':
    case 'ack':
      if (isNatural(data.offset)) return data as Control
      break
    case 'block':
      if (isNatural(data.offset) && isNatural(data.length) && data.length > 0 &&
          data.length <= BLOCK_SIZE && isDigest(data.digest)) return data as Control
      break
    case 'done':
      if (isDigest(data.digest)) return data as Control
      break
    case 'end':
    case 'skip':
      return data as Control
  }
  throw new Error('Invalid transfer control message.')
}

export function validResumeOffset(offset: number, size: number) {
  return isNatural(offset) && offset <= size && (offset === size || offset % BLOCK_SIZE === 0)
}

export function encodeChunk(offset: number, size: number, bytes: Uint8Array): ArrayBuffer {
  const packet = new ArrayBuffer(HEADER_SIZE + bytes.length)
  const header = new DataView(packet)
  header.setUint16(0, MAGIC)
  header.setUint8(2, VERSION)
  header.setBigUint64(4, BigInt(offset))
  // The full sequence is derivable from the 64-bit offset. The field catches header mismatch.
  header.setUint32(12, Math.floor(offset / size) % 2 ** 32)
  header.setUint32(16, bytes.length)
  new Uint8Array(packet, HEADER_SIZE).set(bytes)
  return packet
}

export function decodeChunk(packet: ArrayBuffer, chunkSize: number, size: number) {
  if (packet.byteLength <= HEADER_SIZE || packet.byteLength > HEADER_SIZE + chunkSize) {
    throw new Error('Invalid binary frame length.')
  }
  const header = new DataView(packet)
  const offset = Number(header.getBigUint64(4))
  const length = header.getUint32(16)
  if (header.getUint16(0) !== MAGIC || header.getUint8(2) !== VERSION ||
      header.getUint8(3) !== 0 || !isNatural(offset) || offset >= size ||
      offset % chunkSize || header.getUint32(12) !== Math.floor(offset / chunkSize) % 2 ** 32 ||
      length !== packet.byteLength - HEADER_SIZE || length !== Math.min(chunkSize, size - offset)) {
    throw new Error('Invalid binary chunk header or sequence.')
  }
  return { offset, bytes: new Uint8Array(packet, HEADER_SIZE) }
}

export function blockLength(offset: number, size: number) {
  return Math.min(BLOCK_SIZE, size - offset)
}

export function acceptChunk(expected: number, offset: number, length: number, blockEnd: number) {
  if (offset < expected && offset + length <= expected) return false
  if (offset !== expected || offset + length > blockEnd) {
    throw new Error('Received a missing, overlapping or out-of-window chunk.')
  }
  return true
}
