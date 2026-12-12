import { BLOCK_SIZE, HIGH_WATER, LOW_WATER, encodeChunk, parseControl } from './protocol'
import type { Control } from './protocol'

export class TransferWire {
  private chain = Promise.resolve()
  private queued = 0
  private messages = 0
  private readonly abort = new AbortController()

  constructor(
    private readonly channel: RTCDataChannel,
    receive: (message: Control | ArrayBuffer) => Promise<void>,
    private readonly onError: (error: unknown) => void,
  ) {
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = LOW_WATER
    channel.onmessage = ({ data }) => {
      if (!this.active) return
      if (!(data instanceof ArrayBuffer || typeof data === 'string')) {
        this.fail(new Error('Unexpected message format.'))
        return
      }
      const size = typeof data === 'string' ? data.length : data.byteLength
      if (this.queued + size > 2 * BLOCK_SIZE || this.messages >= 8192) {
        this.fail(new Error('The peer exceeded the receiver window.'))
        return
      }
      this.queued += size
      this.messages += 1
      this.chain = this.chain.then(async () => {
        if (this.active) await receive(typeof data === 'string' ? parseControl(data) : data)
      }).catch(error => this.fail(error)).finally(() => {
        this.queued -= size
        this.messages -= 1
      })
    }
  }

  get active() {
    return !this.abort.signal.aborted && this.channel.readyState === 'open'
  }

  send(data: Control) {
    if (this.active) this.channel.send(JSON.stringify(data))
  }

  async sendBlock(bytes: Uint8Array, offset: number, chunkSize: number, progress: (offset: number) => void) {
    for (let start = 0; start < bytes.length && this.active; start += chunkSize) {
      if (this.channel.bufferedAmount > HIGH_WATER) await this.waitForCapacity()
      if (!this.active) return
      const chunk = bytes.subarray(start, start + chunkSize)
      this.channel.send(encodeChunk(offset + start, chunkSize, chunk))
      if (start + chunk.length === bytes.length) progress(offset + start + chunk.length)
    }
  }

  private waitForCapacity() {
    const signal = this.abort.signal
    return new Promise<void>(resolve => {
      const channel = this.channel
      const done = () => {
        channel.removeEventListener('bufferedamountlow', done)
        channel.removeEventListener('close', done)
        signal.removeEventListener('abort', done)
        resolve()
      }
      channel.addEventListener('bufferedamountlow', done)
      channel.addEventListener('close', done)
      signal.addEventListener('abort', done)
      if (!this.active || channel.bufferedAmount <= LOW_WATER) done()
    })
  }

  fail(error: unknown) {
    if (!this.active) return
    this.send({ type: 'error' })
    this.dispose()
    this.onError(error)
  }

  dispose() {
    this.abort.abort()
    this.channel.onmessage = null
  }
}
