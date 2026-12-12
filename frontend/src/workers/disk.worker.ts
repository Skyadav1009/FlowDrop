import { bytesToHex, digestBlock, sha256 } from '../lib/crypto/digest'
import type { BlockRecord } from '../lib/storage/database'
import { stagingDirectory } from '../lib/storage/opfs'
import { BLOCK_SIZE } from '../lib/transfer/protocol'

export type DiskTask =
  | { action: 'hash'; file: File }
  | { action: 'open'; key: string; offset: number }
  | { action: 'scan'; size: number; offset: number; limit: number; blocks: BlockRecord[] }
  | { action: 'truncate'; size: number }
  | { action: 'commit'; offset: number; bytes: ArrayBuffer; digest: string }
  | { action: 'verify'; size: number }
  | { action: 'close' }

let handle: FileSystemSyncAccessHandle | undefined
const worker = self as unknown as DedicatedWorkerGlobalScope

function opened() {
  if (!handle) throw new Error('Destination storage is unavailable.')
  return handle
}

async function hashFile(file: File) {
  const hash = sha256.create()
  for (let offset = 0; offset < file.size; offset += BLOCK_SIZE) {
    hash.update(new Uint8Array(await file.slice(offset, offset + BLOCK_SIZE).arrayBuffer()))
  }
  return bytesToHex(hash.digest())
}

async function open(task: Extract<DiskTask, { action: 'open' }>) {
  handle?.close()
  handle = undefined
  const directory = await stagingDirectory()
  let file: FileSystemFileHandle
  try {
    file = await directory.getFileHandle(task.key, { create: task.offset === 0 })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      throw new Error('The saved partial file is missing. Delete its local checkpoint to start over.')
    }
    throw error
  }
  if (!file.createSyncAccessHandle) throw new Error('This browser cannot flush resumable local files.')
  // The preceding peer's disk worker can take a moment to release its lease.
  for (let attempt = 0; ; attempt++) {
    try {
      handle = await file.createSyncAccessHandle()
      return handle.getSize()
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NoModificationAllowedError') || attempt >= 3) throw error
      await new Promise(resolve => setTimeout(resolve, 60 * (attempt + 1)))
    }
  }
}

function scan(task: Extract<DiskTask, { action: 'scan' }>) {
  const storage = opened()
  let verified = task.offset
  const buffer = new Uint8Array(Math.min(task.size - verified, BLOCK_SIZE))
  for (const block of task.blocks) {
    const length = Math.min(BLOCK_SIZE, task.size - verified)
    if (length <= 0 || block.index !== verified / BLOCK_SIZE ||
        verified + length > task.limit) break
    const bytes = buffer.subarray(0, length)
    if (storage.read(bytes, { at: verified }) !== length || digestBlock(bytes) !== block.digest) break
    verified += length
  }
  return verified
}

function verify(size: number) {
  const storage = opened()
  if (storage.getSize() !== size) throw new Error('The staged file length does not match the offer.')
  const hash = sha256.create()
  const buffer = new Uint8Array(Math.min(BLOCK_SIZE, size))
  for (let offset = 0; offset < size; offset += BLOCK_SIZE) {
    const bytes = buffer.subarray(0, Math.min(buffer.length, size - offset))
    if (storage.read(bytes, { at: offset }) !== bytes.length) throw new Error('The staged file could not be read.')
    hash.update(bytes)
  }
  return bytesToHex(hash.digest())
}

async function run(task: DiskTask) {
  switch (task.action) {
    case 'hash': return hashFile(task.file)
    case 'open': return open(task)
    case 'scan': return scan(task)
    case 'truncate': {
      const storage = opened()
      storage.truncate(task.size)
      storage.flush()
      return null
    }
    case 'commit': {
      const storage = opened()
      const bytes = new Uint8Array(task.bytes)
      if (storage.getSize() !== task.offset || digestBlock(bytes) !== task.digest) {
        throw new Error('The block digest or destination offset did not match.')
      }
      if (storage.write(bytes, { at: task.offset }) !== bytes.length) {
        throw new Error('A short disk write occurred. Check the available space.')
      }
      storage.flush()
      return null
    }
    case 'verify': return verify(task.size)
    case 'close':
      handle?.close()
      handle = undefined
      return null
  }
}

let previous = Promise.resolve()
worker.onmessage = ({ data }: MessageEvent<{ id: number; task: DiskTask }>) => {
  previous = previous.then(async () => {
    try {
      worker.postMessage({ id: data.id, value: await run(data.task) })
    } catch (error) {
      const normalized = error instanceof Error ? error : new Error(String(error))
      const message = normalized.name === 'QuotaExceededError'
        ? 'The browser ran out of storage. Free some space, then retry.'
        : normalized.message
      worker.postMessage({ id: data.id, error: message })
    }
  })
}
