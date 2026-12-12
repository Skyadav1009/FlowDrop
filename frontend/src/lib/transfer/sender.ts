import { digestBlock } from '../crypto/digest'
import { getSource, saveSource } from '../storage/database'
import { DiskWorker } from '../storage/worker'
import { BLOCK_SIZE, VERSION, blockLength, validResumeOffset } from './protocol'
import type { Control, Offer } from './protocol'
import type { FlowCallbacks } from './flow'
import type { TransferWire } from './wire'

export class SenderFlow {
  private offer?: Offer
  private file?: File
  private hashing?: DiskWorker
  private loading = false
  private pumping = false
  private ended = false
  private paused = false
  private acked: number | undefined
  private sent = 0

  constructor(
    private readonly wire: TransferWire,
    private readonly transferId: string,
    private readonly chunkSize: number,
    private readonly ui: FlowCallbacks,
  ) {}

  async start() {
    if (!this.wire.active || this.loading || this.offer) return
    const next = this.ui.nextFile()
    if (!next) {
      this.ui.phase('completed')
      return
    }
    const file = this.ui.sourceFile(next.id)
    if (!file) {
      this.ui.phase('select_source')
      return
    }
    this.loading = true
    this.ui.phase('preparing')
    let offer: Offer
    try {
      const recorded = await getSource(next.id)
      if (file.size !== next.size) {
        throw new Error('This file does not match the original size. Reselect the original file.')
      }
      this.hashing = new DiskWorker()
      const fingerprint = await this.hashing.call<string>({ action: 'hash', file })
      if (recorded && (recorded.fingerprint !== fingerprint || recorded.size !== file.size)) {
        throw new Error('This file does not match the original SHA-256 digest. Reselect the original file.')
      }
      offer = {
        type: 'offer', version: VERSION, transferId: this.transferId, fileId: next.id,
        name: next.name, size: file.size, modified: recorded?.modified ?? file.lastModified,
        fingerprint, chunkSize: this.chunkSize,
      }
      await saveSource(offer)
    } catch (error) {
      if (this.wire.active) {
        this.ui.error(error)
        this.ui.phase('select_source')
      }
      return
    } finally {
      this.hashing?.dispose()
      this.hashing = undefined
      this.loading = false
    }
    if (!this.wire.active) return
    this.offer = offer
    this.file = file
    this.ui.phase('offered', offer)
    this.wire.send(offer)
  }

  async receive(message: Control | ArrayBuffer) {
    if (message instanceof ArrayBuffer) throw new Error('A sender cannot receive binary chunks.')
    if (!('fileId' in message)) {
      if (message.type === 'pause' || message.type === 'resume') this.setPaused(message.type === 'pause')
      return
    }
    const offer = this.offer
    if (!offer || message.fileId !== offer.fileId) return
    switch (message.type) {
      case 'resume_request':
        if (message.transferId !== this.transferId || message.fingerprint !== offer.fingerprint ||
            !validResumeOffset(message.offset, offer.size)) throw new Error('The requested checkpoint is invalid.')
        if (this.acked !== undefined) return
        this.acked = this.sent = message.offset
        this.ui.phase('resuming', offer)
        this.ui.resumed(message.offset)
        this.wire.send({ type: 'resume_accepted', fileId: offer.fileId, offset: message.offset })
        this.ui.phase(this.paused ? 'paused' : 'transferring', offer)
        this.pump()
        return
      case 'ack':
        if (this.acked === undefined || message.offset <= this.acked) return
        if (message.offset !== this.sent || message.offset !== Math.min(offer.size, this.acked + BLOCK_SIZE)) {
          throw new Error('The receiver acknowledged an unexpected checkpoint.')
        }
        this.acked = message.offset
        this.ui.progress(this.sent, this.acked, Date.now())
        this.pump()
        return
      case 'done':
        if (message.digest !== offer.fingerprint) throw new Error('The receiver reported a different SHA-256 digest.')
        this.finish(offer.fileId, 'completed')
        return
      case 'skip':
        this.finish(offer.fileId, 'skipped')
        return
      default:
        throw new Error('Unexpected receiver message.')
    }
  }

  private finish(fileId: string, result: 'completed' | 'skipped') {
    this.offer = this.file = undefined
    this.acked = undefined
    this.sent = 0
    this.ended = false
    this.ui.result(fileId, result)
    this.ui.phase('ready')
    void this.start()
  }

  private pump() {
    if (this.pumping || this.paused || this.ended || this.acked === undefined || this.acked !== this.sent) return
    this.pumping = true
    void this.sendNext(this.acked).catch(error => this.wire.fail(error)).finally(() => {
      this.pumping = false
      if (this.wire.active && this.offer && this.file) this.pump()
    })
  }

  private async sendNext(offset: number) {
    const offer = this.offer
    const file = this.file
    if (!offer || !file || !this.wire.active) return
    if (offset === file.size) {
      this.ended = true
      this.ui.phase('verifying', offer)
      this.wire.send({ type: 'end', fileId: offer.fileId })
      return
    }
    const block = new Uint8Array(await file.slice(offset, offset + blockLength(offset, file.size)).arrayBuffer())
    if (!this.wire.active || this.offer !== offer || this.paused) return
    this.sent = offset + block.length
    await this.wire.sendBlock(block, offset, offer.chunkSize, moved => this.ui.progress(moved, offset))
    if (this.offer === offer) {
      this.wire.send({ type: 'block', fileId: offer.fileId, offset, length: block.length, digest: digestBlock(block) })
    }
  }

  setPaused(paused: boolean) {
    if (this.paused === paused || this.ended) return
    this.paused = paused
    if (this.offer && this.acked !== undefined) {
      this.ui.phase(paused ? 'paused' : 'transferring', this.offer)
    }
    if (!paused) this.pump()
  }

  dispose() {
    this.hashing?.dispose()
  }
}
