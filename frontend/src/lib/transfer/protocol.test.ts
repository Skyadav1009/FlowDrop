import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { digestBlock } from '../crypto/digest'
import { createCheckpoint, getBlocks, getCheckpoint, putCheckpoint, rollBackCheckpoint } from '../storage/database'
import { retryDelay } from '../signaling/socket'
import { transition } from './flow'
import { BLOCK_SIZE, VERSION, acceptChunk, decodeChunk, encodeChunk, negotiateChunk, parseControl, validResumeOffset } from './protocol'
import type { Offer } from './protocol'
import { Meter, percentage } from './stats'
import { TransferWire } from './wire'

const offer: Offer = {
  type: 'offer', version: VERSION, transferId: 'f3811cc0-ca07-42a6-b2e3-f96149f28215',
  fileId: '4697f88c-0be3-4642-b5ff-722dfb36be28', name: 'large.bin',
  size: 10 * 1024 ** 3, chunkSize: 16_384, modified: 1, fingerprint: 'a'.repeat(64),
}

describe('FlowDrop transfer protocol', () => {
  it('round trips a frame above the 32-bit byte limit', () => {
    const offset = 6 * 1024 ** 3
    const payload = new Uint8Array(16_384).fill(87)
    const frame = encodeChunk(offset, offer.chunkSize, payload)
    expect(decodeChunk(frame, offer.chunkSize, offer.size)).toEqual({ offset, bytes: payload })
    new DataView(frame).setUint32(16, 5)
    expect(() => decodeChunk(frame, offer.chunkSize, offer.size)).toThrow(/header/)
  })

  it('validates negotiated sizes, final chunks and resume offsets', () => {
    expect(negotiateChunk(16_384)).toBe(8192)
    expect(negotiateChunk(0)).toBe(16_384)
    expect(decodeChunk(encodeChunk(0, 8192, new Uint8Array(3)), 8192, 3).bytes.length).toBe(3)
    expect(validResumeOffset(6 * BLOCK_SIZE, offer.size)).toBe(true)
    expect(validResumeOffset(2 ** 32 + 1, offer.size)).toBe(false)
    expect(validResumeOffset(55, 55)).toBe(true)
    expect(parseControl(JSON.stringify(offer))).toEqual(offer)
    expect(() => parseControl(JSON.stringify({ ...offer, fingerprint: 'x' }))).toThrow()
  })

  it('ignores duplicates and rejects gaps or window overruns', () => {
    expect(acceptChunk(16, 0, 16, 32)).toBe(false)
    expect(acceptChunk(16, 16, 16, 32)).toBe(true)
    expect(() => acceptChunk(16, 24, 8, 32)).toThrow()
    expect(() => acceptChunk(16, 16, 24, 32)).toThrow()
  })

  it('uses SHA-256 and distinguishes altered data', () => {
    expect(digestBlock(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(digestBlock(new Uint8Array([1]))).not.toBe(digestBlock(new Uint8Array([2])))
  })

  it('stores block and checkpoint atomically and drops invalid trailing blocks', async () => {
    const initial = createCheckpoint(offer)
    const advanced = { ...initial, offset: BLOCK_SIZE, acknowledgedChunk: 63 }
    await putCheckpoint(advanced, { id: offer.fileId, index: 0, digest: 'b'.repeat(64) })
    expect((await getCheckpoint(offer.fileId))?.offset).toBe(BLOCK_SIZE)
    expect(await getBlocks(offer.fileId)).toHaveLength(1)
    await rollBackCheckpoint(initial)
    expect((await getCheckpoint(offer.fileId))?.offset).toBe(0)
    expect(await getBlocks(offer.fileId)).toEqual([])
  })

  it('waits for the DataChannel low threshold and aborts cleanly', async () => {
    class FakeChannel extends EventTarget {
      bufferedAmount = BLOCK_SIZE
      readyState = 'open'
      send = viSend
    }
    const sent: ArrayBuffer[] = []
    function viSend(frame: ArrayBuffer) { sent.push(frame) }
    const channel = new FakeChannel()
    const wire = new TransferWire(channel as unknown as RTCDataChannel, async () => {}, () => {})
    const writing = wire.sendBlock(new Uint8Array(512), 0, 256, () => {})
    expect(sent).toHaveLength(0)
    channel.bufferedAmount = 0
    channel.dispatchEvent(new Event('bufferedamountlow'))
    await writing
    expect(sent).toHaveLength(2)
    channel.bufferedAmount = BLOCK_SIZE
    const cancelled = wire.sendBlock(new Uint8Array(256), 0, 256, () => {})
    wire.dispose()
    await cancelled
    expect(sent).toHaveLength(2)
  })

  it('calculates throughput and keeps terminal states terminal', () => {
    const meter = new Meter()
    meter.reset(10, 1000)
    expect(meter.sample(510, 1010, 1500)).toMatchObject({ current: 1000, average: 1000, eta: 0.5 })
    expect(percentage(5, 10)).toBe(50)
    expect(percentage(0, 0, true)).toBe(100)
    expect(transition('paused', 'transferring')).toBe('transferring')
    expect(transition('completed', 'transferring')).toBe('completed')
    expect(() => transition('ready', 'verifying')).toThrow()
    expect(retryDelay(20, 1)).toBe(15_000)
  })
})
