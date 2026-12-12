import type { RoomCredential } from '../../types'
import { BLOCK_SIZE, VERSION } from '../transfer/protocol'
import type { Offer } from '../transfer/protocol'

export interface Checkpoint {
  id: string
  version: number
  offer: Offer
  offset: number
  acknowledgedChunk: number
  timestamp: number
  storageKey: string
  status: 'partial' | 'completed' | 'skipped'
  reported?: boolean
}
export interface BlockRecord { id: string; index: number; digest: string }

let opening: Promise<IDBDatabase> | undefined

function openDB() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('flowdrop-v1', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      for (const name of ['rooms', 'checkpoints', 'sources']) db.createObjectStore(name, { keyPath: 'id' })
      db.createObjectStore('blocks', { keyPath: ['id', 'index'] })
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        opening = undefined
      }
      resolve(db)
    }
    request.onerror = () => {
      opening = undefined
      reject(request.error)
    }
  })
  return opening
}

async function read<T>(store: string, query?: IDBValidKey | IDBKeyRange, limit?: number): Promise<T> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const table = db.transaction(store).objectStore(store)
    const request = query === undefined || query instanceof IDBKeyRange ? table.getAll(query, limit) : table.get(query)
    request.onsuccess = () => resolve(request.result as T)
    request.onerror = () => reject(request.error)
  })
}

async function write(stores: string[], work: (tx: IDBTransaction) => void) {
  const db = await openDB()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite', { durability: 'strict' })
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error || new Error('Browser storage transaction rolled back.'))
    try {
      work(tx)
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}

const blocksFrom = (id: string, from = 0) => IDBKeyRange.bound([id, from], [id, Number.MAX_SAFE_INTEGER])

export function createCheckpoint(offer: Offer): Checkpoint {
  return {
    id: offer.fileId, version: VERSION, offer, offset: 0, acknowledgedChunk: -1,
    timestamp: Date.now(), storageKey: offer.fileId + '.part', status: 'partial',
  }
}

export function putCheckpoint(checkpoint: Checkpoint, block?: BlockRecord) {
  return write(block ? ['checkpoints', 'blocks'] : ['checkpoints'], tx => {
    tx.objectStore('checkpoints').put(checkpoint)
    if (block) tx.objectStore('blocks').put(block)
  })
}

export function rollBackCheckpoint(checkpoint: Checkpoint) {
  return write(['checkpoints', 'blocks'], tx => {
    tx.objectStore('blocks').delete(blocksFrom(checkpoint.id, Math.ceil(checkpoint.offset / BLOCK_SIZE)))
    tx.objectStore('checkpoints').put(checkpoint)
  })
}

export const getCheckpoint = (id: string) => read<Checkpoint | undefined>('checkpoints', id)
export const getCheckpoints = () => read<Checkpoint[]>('checkpoints')
export const getBlocks = (id: string, from = 0, limit = 256) =>
  read<BlockRecord[]>('blocks', blocksFrom(id, from), limit)
export const getSource = (id: string) => read<Offer | undefined>('sources', id)
export const saveSource = (offer: Offer) =>
  write(['sources'], tx => tx.objectStore('sources').put({ ...offer, id: offer.fileId }))
export const loadRoom = (id: string) => read<RoomCredential | undefined>('rooms', id)
export const listRooms = () => read<RoomCredential[]>('rooms')
export const saveRoom = (room: RoomCredential) => write(['rooms'], tx => tx.objectStore('rooms').put(room))

export function forgetCheckpoint(checkpoint: Checkpoint) {
  return write(['checkpoints', 'blocks'], tx => {
    tx.objectStore('checkpoints').delete(checkpoint.id)
    tx.objectStore('blocks').delete(blocksFrom(checkpoint.id))
  })
}

export function forgetRoom(id: string) {
  return write(['rooms'], tx => tx.objectStore('rooms').delete(id))
}
