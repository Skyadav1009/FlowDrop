import { createCheckpoint, getBlocks, getCheckpoint, putCheckpoint, rollBackCheckpoint } from '../storage/database'
import type { Checkpoint } from '../storage/database'
import { hasStorage } from '../storage/opfs'
import { DiskWorker } from '../storage/worker'
import { BLOCK_SIZE, VERSION, acceptChunk, blockLength, decodeChunk, validResumeOffset } from './protocol'
import type { Control, Offer } from './protocol'
import type { FlowCallbacks } from './flow'
import type { TransferWire } from './wire'
import type { ListedFile } from '../../types'

export class ReceiverFlow {
  private offer?: Offer
  private checkpoint?: Checkpoint
  private disk?: DiskWorker
  private block?: Uint8Array<ArrayBuffer>
  private received = 0
  private started = false
  private opening = false
  private paused = false
  private verifying = false

  constructor(
    private readonly wire: TransferWire,
    private readonly transferId: string,
    private readonly getFile: (id: string) => ListedFile | undefined,
    private readonly ui: FlowCallbacks,
  ) {}

  async receive(message: Control | ArrayBuffer) {
    if (message instanceof ArrayBuffer) return this.chunk(message)
    if (!('fileId' in message)) {
      if (message.type === 'pause' || message.type === 'resume') this.setPaused(message.type === 'pause')
      return
    }
    if (message.type === 'offer') return this.receiveOffer(message)
    const { offer, checkpoint } = this
    if (!offer || !checkpoint || message.fileId !== offer.fileId) throw new Error('File data arrived before acceptance.')
    switch (message.type) {
      case 'resume_accepted':
        if (message.offset !== checkpoint.offset) throw new Error('The sender accepted a different checkpoint.')
        if (this.started) return
        this.started = true
        this.ui.phase(this.paused ? 'paused' : 'transferring', offer)
        return
      case 'block':
        return this.commit(message.offset, message.length, message.digest)
      case 'end':
        return this.finish(checkpoint, offer)
      default:
        throw new Error('Unexpected sender message.')
    }
  }

  private async receiveOffer(offer: Offer) {
    if (this.offer?.fileId === offer.fileId && this.offer.fingerprint === offer.fingerprint) return
    const listed = this.getFile(offer.fileId)
    if (this.offer || offer.transferId !== this.transferId || !listed ||
        offer.name !== listed.name || offer.size !== listed.size) throw new Error('Unexpected incoming file.')
    const saved = await getCheckpoint(offer.fileId)
    if (!this.wire.active) return
    if (saved && (saved.offer.fingerprint !== offer.fingerprint || saved.offer.size !== offer.size ||
        saved.offer.transferId !== offer.transferId || saved.version !== VERSION ||
        !validResumeOffset(saved.offset, offer.size))) throw new Error('The offer does not match the saved checkpoint.')
    if (saved && saved.status !== 'partial') {
      this.ui.checkpoint(saved)
      this.wire.send(saved.status === 'completed'
        ? { type: 'done', fileId: offer.fileId, digest: offer.fingerprint }
        : { type: 'skip', fileId: offer.fileId })
      return
    }
    this.offer = offer
    this.ui.phase('offered', offer)
    if (saved) await this.accept(saved)
  }

  async accept(saved?: Checkpoint) {
    const offer = this.offer
    if (!offer || this.checkpoint || this.opening || !this.wire.active) return
    this.opening = true
    try {
      const record = saved || await getCheckpoint(offer.fileId) || createCheckpoint(offer)
      await hasStorage(Math.max(0, offer.size - record.offset))
      // Persisting permission is advisory. A browser may decline it.
      void navigator.storage.persist?.().catch(() => false)
      this.disk = new DiskWorker()
      const offset = await this.recover(this.disk, record)
      if (!this.wire.active) return
      this.checkpoint = {
        ...record, offer, offset, acknowledgedChunk: Math.ceil(offset / offer.chunkSize) - 1,
        timestamp: Date.now(),
      }
      if (record.offset !== offset) await rollBackCheckpoint(this.checkpoint)
      else await putCheckpoint(this.checkpoint)
      this.received = offset
      this.ui.resumed(offset)
      this.ui.phase('resuming', offer)
      this.wire.send({
        type: 'resume_request', version: VERSION, transferId: offer.transferId, fileId: offer.fileId,
        fingerprint: offer.fingerprint, offset,
      })
    } catch (error) {
      this.checkpoint = undefined
      this.disk?.dispose()
      this.disk = undefined
      if (this.wire.active) this.ui.error(error)
    } finally {
      this.opening = false
    }
  }

  private async recover(disk: DiskWorker, record: Checkpoint) {
    const physical = await disk.call<number>({
      action: 'open', key: record.storageKey, offset: record.offset,
    })
    const limit = Math.min(record.offset, physical)
    let offset = 0
    while (offset < limit && this.wire.active) {
      const blocks = await getBlocks(record.id, offset / BLOCK_SIZE)
      if (!blocks.length) break
      const next = await disk.call<number>({
        action: 'scan', size: record.offer.size, offset, limit, blocks,
      })
      const entirePage = next === Math.min(record.offer.size, offset + blocks.length * BLOCK_SIZE)
      offset = next
      if (!entirePage) break
    }
    if (this.wire.active && offset !== physical) await disk.call({ action: 'truncate', size: offset })
    return offset
  }

  async skip() {
    if (!this.offer || this.checkpoint || this.opening) return
    this.opening = true
    try {
      const checkpoint = { ...createCheckpoint(this.offer), status: 'skipped' as const }
      await putCheckpoint(checkpoint)
      this.clear()
      this.ui.checkpoint(checkpoint)
      this.ui.phase('ready')
      this.wire.send({ type: 'skip', fileId: checkpoint.id })
    } finally {
      this.opening = false
    }
  }

  private chunk(packet: ArrayBuffer) {
    const { offer, checkpoint } = this
    if (!offer || !checkpoint || !this.started || this.verifying) {
      throw new Error('Binary data arrived outside the active receive window.')
    }
    const chunk = decodeChunk(packet, offer.chunkSize, offer.size)
    const length = blockLength(checkpoint.offset, offer.size)
    if (!acceptChunk(this.received, chunk.offset, chunk.bytes.length, checkpoint.offset + length)) return
    this.block ??= new Uint8Array(length)
    this.block.set(chunk.bytes, chunk.offset - checkpoint.offset)
    this.received += chunk.bytes.length
    if (this.received === checkpoint.offset + length) this.ui.progress(this.received, checkpoint.offset)
  }

  private async commit(offset: number, length: number, digest: string) {
    const { checkpoint, offer, block, disk } = this
    if (!checkpoint || !offer || !disk || !this.started) throw new Error('No accepted destination.')
    if (offset < checkpoint.offset && offset + length <= checkpoint.offset) {
      this.wire.send({ type: 'ack', fileId: offer.fileId, offset: checkpoint.offset })
      return
    }
    if (offset !== checkpoint.offset || block?.length !== length || this.received !== offset + length) {
      throw new Error('The block did not arrive in full.')
    }
    await disk.call({ action: 'commit', offset, bytes: block.buffer, digest }, [block.buffer])
    const next = {
      ...checkpoint, offset: this.received, timestamp: Date.now(),
      acknowledgedChunk: Math.ceil(this.received / offer.chunkSize) - 1,
    }
    await putCheckpoint(next, { id: offer.fileId, index: offset / BLOCK_SIZE, digest })
    if (!this.wire.active) return
    this.checkpoint = next
    this.block = undefined
    this.ui.progress(this.received, next.offset, next.timestamp)
    this.ui.checkpoint(next)
    this.wire.send({ type: 'ack', fileId: offer.fileId, offset: next.offset })
  }

  private async finish(checkpoint: Checkpoint, offer: Offer) {
    if (!this.started || !this.disk || checkpoint.offset !== offer.size) {
      throw new Error('The file ended before all bytes were checkpointed.')
    }
    this.verifying = true
    this.ui.phase('verifying', offer)
    const digest = await this.disk.call<string>({ action: 'verify', size: offer.size })
    if (digest !== offer.fingerprint) {
      throw new Error('Final SHA-256 verification failed. Delete the staged partial from Recovery before starting over.')
    }
    await this.disk.call({ action: 'close' })
    const complete: Checkpoint = { ...checkpoint, status: 'completed', timestamp: Date.now() }
    await putCheckpoint(complete)
    if (!this.wire.active) return
    this.clear()
    this.ui.checkpoint(complete)
    this.ui.phase('ready')
    this.wire.send({ type: 'done', fileId: offer.fileId, digest })
  }

  private clear() {
    this.disk?.dispose()
    this.disk = this.offer = this.checkpoint = this.block = undefined
    this.received = 0
    this.started = this.verifying = false
  }

  setPaused(paused: boolean) {
    if (this.paused === paused || this.verifying) return
    this.paused = paused
    if (this.started) this.ui.phase(paused ? 'paused' : 'transferring', this.offer)
  }

  dispose() {
    this.disk?.dispose()
  }
}
