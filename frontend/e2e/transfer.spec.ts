import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import type { Browser, Page, TestInfo } from '@playwright/test'

const digest = (file: Buffer) => createHash('sha256').update(file).digest('hex')
const origin = 'http://127.0.0.1:5173'

declare global {
  interface Window {
    flowDropFrames: number[]
    flowDropPayload: number
    cutFlowDropSocket: () => void
    cutFlowDropPeer: () => void
    flowDropAllowStorage: () => void
    flowDropReleaseWrite: (() => void) | undefined
  }
}

async function openPair(browser: Browser) {
  const sending = await browser.newContext({ baseURL: origin })
  const receiving = await browser.newContext({ baseURL: origin, acceptDownloads: true })
  return { sending, receiving, sender: await sending.newPage(), receiver: await receiving.newPage() }
}

async function inspectTransport(page: Page) {
  await page.addInitScript(() => {
    window.flowDropFrames = []
    window.flowDropPayload = 0
    const tracked = new WeakSet<RTCDataChannel>()
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (data: string | Blob | ArrayBuffer | ArrayBufferView) {
      if (this.label === 'flowdrop-v1' && data instanceof ArrayBuffer) {
        window.flowDropPayload += data.byteLength - 20
        if (!tracked.has(this)) {
          tracked.add(this)
          window.flowDropFrames.push(Number(new DataView(data).getBigUint64(4)))
        }
      }
      Reflect.apply(send, this, [data])
    }
    let socket: WebSocket | undefined
    const NativeSocket = window.WebSocket
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        if (String(url).includes('/ws/rooms/')) socket = this
      }
    }
    let peer: RTCPeerConnection | undefined
    let channel: RTCDataChannel | undefined
    const NativePeer = window.RTCPeerConnection
    window.RTCPeerConnection = class extends NativePeer {
      constructor(configuration?: RTCConfiguration) {
        super(configuration)
        peer = this
        this.addEventListener('datachannel', event => { channel = event.channel })
      }
    }
    window.cutFlowDropSocket = () => socket?.close()
    window.cutFlowDropPeer = () => {
      if (channel?.readyState === 'open') channel.close()
      else peer?.close()
    }
  })
}

function firstFrameOffsets(page: Page) {
  return page.evaluate(() => window.flowDropFrames)
}

async function start(sender: Page, receiver: Page, paths: string[], viaLink = false) {
  await sender.goto('/send')
  await sender.getByTestId('source-files').setInputFiles(paths)
  await sender.getByRole('button', { name: 'Create transfer' }).click()
  const code = sender.getByTestId('pairing-code')
  await expect(code).toHaveText(/^\d{6}$/)
  if (viaLink) await receiver.goto(await sender.getByRole('textbox', { name: 'Invitation link' }).inputValue())
  else {
    await receiver.goto('/receive')
    await receiver.getByRole('textbox', { name: 'Pairing code' }).fill((await code.textContent())!)
  }
  await receiver.getByRole('button', { name: 'Join transfer' }).click()
  await expect(receiver.getByText('Waiting for the sender to approve this device.', { exact: false })).toBeVisible()
  await sender.getByRole('button', { name: 'Approve receiver' }).click()
  await expect(receiver.getByRole('button', { name: 'Accept file' })).toBeVisible()
}

async function fixture(info: TestInfo, name: string, content: Buffer) {
  await mkdir(info.outputDir, { recursive: true })
  const path = info.outputPath(name)
  await writeFile(path, content)
  return path
}

async function verifyDownload(receiver: Page, name: string, expected: string) {
  const row = receiver.getByRole('listitem').filter({ has: receiver.getByRole('button', { name: 'Download', exact: true }) }).filter({ hasText: name })
  const download = receiver.waitForEvent('download', { timeout: 25_000 })
  await row.getByRole('button', { name: 'Download', exact: true }).click()
  const result = await download
  expect(result.suggestedFilename()).toBe(name)
  expect(digest(await readFile((await result.path())!))).toBe(expected)
}

test('link pairing transfers two real files, including a zero-byte file', async ({ browser }, info) => {
  const { sending, receiving, sender, receiver } = await openPair(browser)
  try {
    const source = Buffer.from('FlowDrop sends these bytes directly.\n'.repeat(900))
    const first = await fixture(info, 'hello.txt', source)
    const second = await fixture(info, 'empty.bin', Buffer.alloc(0))
    await start(sender, receiver, [first, second], true)
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await verifyDownload(receiver, 'hello.txt', digest(source))
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await verifyDownload(receiver, 'empty.bin', digest(Buffer.alloc(0)))
    await expect(receiver.getByText('Transfer completed and verified.')).toBeVisible()
    await expect(sender.getByText('Transfer completed and verified.')).toBeVisible()
  } finally {
    await Promise.all([sending.close(), receiving.close()])
  }
})

test('pause, reload the sender, restart the receiver process, and reject the wrong source', async ({ browser }, info) => {
  const sending = await browser.newContext({ baseURL: origin })
  const sender = await sending.newPage()
  await inspectTransport(sender)
  const createReceiver = () => chromium.launchPersistentContext(info.outputPath('receiver-profile'), {
    baseURL: origin, acceptDownloads: true, executablePath: process.env.FLOWDROP_CHROMIUM,
  })
  let receiving = await createReceiver()
  const receiver = receiving.pages()[0]
  const size = 40 * 1024 ** 2
  const source = randomBytes(size)
  const original = await fixture(info, 'checkpoint.bin', source)
  const wrong = await fixture(info, 'wrong.bin', Buffer.alloc(size, 17))
  try {
    await start(sender, receiver, [original])
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await receiver.waitForFunction(() =>
      Number(document.querySelector('[data-testid="verified-offset"]')?.getAttribute('data-offset')) > 0,
    )
    await receiver.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect(receiver.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
    const saved = Number(await receiver.getByTestId('verified-offset').getAttribute('data-offset'))
    expect(saved).toBeGreaterThan(0)
    expect(saved).toBeLessThan(size)
    await sender.reload()
    const roomUrl = receiver.url()
    await receiving.close()
    receiving = await createReceiver()
    const reopened = receiving.pages()[0]
    await reopened.goto(roomUrl)
    await expect(sender.getByRole('button', { name: 'Reselect original file' })).toBeVisible()
    await sender.getByTestId('resume-source').setInputFiles(wrong)
    await expect(sender.getByRole('alert')).toContainText('does not match the original SHA-256')
    await sender.getByTestId('resume-source').setInputFiles(original)
    await expect(reopened.getByTestId('resume-offset')).toBeVisible()
    const resumeAt = Number(await reopened.getByTestId('resume-offset').getAttribute('data-offset'))
    expect(resumeAt).toBeGreaterThanOrEqual(saved)
    expect(resumeAt).toBeLessThan(size)
    await reopened.getByRole('button', { name: 'Resume', exact: true }).click()
    await verifyDownload(reopened, 'checkpoint.bin', digest(source))
    expect((await firstFrameOffsets(sender))[0]).toBe(resumeAt)
    await expect(reopened.getByText('Transfer completed and verified.')).toBeVisible()
    await info.attach('resume-offset.json', { body: JSON.stringify({ size, checkpointBytes: saved, resumedAt: resumeAt }), contentType: 'application/json' })
  } finally {
    await Promise.all([sending.close(), receiving.close()])
  }
})

test('signaling reconnects and a failed peer renegotiates from the confirmed offset', async ({ browser }, info) => {
  const { sending, receiving, sender, receiver } = await openPair(browser)
  await inspectTransport(sender)
  await inspectTransport(receiver)
  const size = 24 * 1024 ** 2
  const source = randomBytes(size)
  try {
    const first = await fixture(info, 'skip-me.txt', Buffer.from('skip'))
    const original = await fixture(info, 'network.bin', source)
    await start(sender, receiver, [first, original])
    await receiver.getByRole('button', { name: 'Skip file' }).click()
    await expect(receiver.getByRole('heading', { name: 'Accept network.bin?' })).toBeVisible()
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await receiver.waitForFunction(() =>
      Number(document.querySelector('[data-testid="verified-offset"]')?.getAttribute('data-offset')) > 0,
    )
    await receiver.evaluate(() => {
      window.cutFlowDropSocket()
      window.cutFlowDropPeer()
    })
    await expect(receiver.getByTestId('resume-offset')).toBeVisible()
    const resumeAt = Number(await receiver.getByTestId('resume-offset').getAttribute('data-offset'))
    expect(resumeAt).toBeGreaterThan(0)
    expect(resumeAt).toBeLessThan(size)
    await verifyDownload(receiver, 'network.bin', digest(source))
    expect(await firstFrameOffsets(sender)).toEqual([0, resumeAt])
    await info.attach('peer-interruption.json', { body: JSON.stringify({ size, resumedAt: resumeAt }), contentType: 'application/json' })
  } finally {
    await Promise.all([sending.close(), receiving.close()])
  }
})

test('cancel preserves a partial checkpoint and denies another receiver', async ({ browser }, info) => {
  const { sending, receiving, sender, receiver } = await openPair(browser)
  const source = await fixture(info, 'cancel.bin', randomBytes(12 * 1024 ** 2))
  try {
    await sender.goto('/send')
    await sender.getByTestId('source-files').setInputFiles(source)
    await sender.getByRole('button', { name: 'Create transfer' }).click()
    const codeLabel = sender.getByTestId('pairing-code')
    await expect(codeLabel).toHaveText(/^\d{6}$/)
    const code = (await codeLabel.textContent())!
    await receiver.goto('/receive')
    await receiver.getByRole('textbox', { name: 'Pairing code' }).fill(code)
    await receiver.getByRole('button', { name: 'Join transfer' }).click()
    await sender.getByRole('button', { name: 'Approve receiver' }).click()
    const denied = await sender.request.post(origin + '/api/v1/rooms/join/', { data: { code } })
    expect(denied.status()).toBe(409)
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await receiver.waitForFunction(() =>
      Number(document.querySelector('[data-testid="verified-offset"]')?.getAttribute('data-offset')) > 0,
    )
    receiver.once('dialog', dialog => dialog.accept())
    await receiver.getByRole('button', { name: 'Cancel transfer' }).click()
    await expect(sender.getByText('Transfer cancelled.', { exact: false })).toBeVisible()
    await receiver.getByRole('link', { name: 'Recovery', exact: true }).click()
    await expect(receiver.getByText('Incomplete', { exact: false })).toBeVisible()
  } finally {
    await Promise.all([sending.close(), receiving.close()])
  }
})

test('storage quota errors are recoverable and a stalled writer bounds the sender', async ({ browser }, info) => {
  const { sending, receiving, sender, receiver } = await openPair(browser)
  const source = randomBytes(3 * 1024 ** 2)
  try {
    await inspectTransport(sender)
    await receiver.addInitScript(() => {
      const estimate = navigator.storage.estimate.bind(navigator.storage)
      navigator.storage.estimate = async () => ({ quota: 1, usage: 0 })
      window.flowDropAllowStorage = () => { navigator.storage.estimate = estimate }
      const post = Worker.prototype.postMessage
      let held = false
      Worker.prototype.postMessage = function (data: unknown, transfers?: Transferable[] | StructuredSerializeOptions) {
        const request = data as { task?: { action?: string } } | undefined
        if (request?.task?.action === 'commit' && !held) {
          held = true
          window.flowDropReleaseWrite = () => {
            Reflect.apply(post, this, [data, transfers])
            window.flowDropReleaseWrite = undefined
          }
        } else {
          Reflect.apply(post, this, [data, transfers])
        }
      }
    })
    await start(sender, receiver, [
      await fixture(info, 'slow.bin', source),
      await fixture(info, 'future.txt', Buffer.from('remove this before transfer')),
    ])
    await sender.getByRole('button', { name: 'Skip queued future.txt' }).click()
    await expect(receiver.getByRole('listitem').filter({ hasText: 'future.txt' })).toContainText('skipped')
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await expect(receiver.getByRole('alert')).toContainText('available browser storage quota')
    await receiver.evaluate(() => window.flowDropAllowStorage())
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await receiver.waitForFunction(() => Boolean(window.flowDropReleaseWrite))
    expect(await sender.evaluate(() => window.flowDropPayload)).toBe(1024 ** 2)
    expect(await receiver.getByTestId('verified-offset').getAttribute('data-offset')).toBe('0')
    await receiver.evaluate(() => window.flowDropReleaseWrite?.())
    await verifyDownload(receiver, 'slow.bin', digest(source))
  } finally {
    await Promise.all([sending.close(), receiving.close()])
  }
})

async function streamDigest(path: string) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex')
}

test('opt-in file benchmark', async ({ browser }, info) => {
  test.skip(!process.env.FLOWDROP_BENCH_FILE, 'Set FLOWDROP_BENCH_FILE to a prepared benchmark fixture.')
  test.setTimeout(60 * 60_000)
  const file = resolve(process.env.FLOWDROP_BENCH_FILE!)
  const size = (await stat(file)).size
  const expected = await streamDigest(file)
  const { sending, receiving, sender, receiver } = await openPair(browser)
  let sample: ReturnType<typeof setInterval> | undefined
  try {
    await inspectTransport(sender)
    await start(sender, receiver, [file])
    const cdp = await receiving.newCDPSession(receiver)
    await cdp.send('Performance.enable')
    let peakReceiverPageHeapBytes = 0
    sample = setInterval(() => {
      void cdp.send('Performance.getMetrics').then(({ metrics }) => {
        const heap = metrics.find(metric => metric.name === 'JSHeapUsedSize')?.value ?? 0
        peakReceiverPageHeapBytes = Math.max(peakReceiverPageHeapBytes, heap)
      }).catch(() => {})
    }, 500)
    const startTime = performance.now()
    await receiver.getByRole('button', { name: 'Accept file' }).click()
    await expect(receiver.getByText('Transfer completed and verified.')).toBeVisible({ timeout: 50 * 60_000 })
    const seconds = (performance.now() - startTime) / 1000
    const exported = receiver.waitForEvent('download', { timeout: 10 * 60_000 })
    await receiver.getByRole('button', { name: 'Download', exact: true }).click()
    const download = await exported
    expect(download.suggestedFilename()).toBe(basename(file))
    expect(await streamDigest((await download.path())!)).toBe(expected)
    const counters = await sender.evaluate(() => ({ bytes: window.flowDropPayload, channels: window.flowDropFrames }))
    const report = {
      size, seconds, averageBytesPerSecond: size / seconds, peakReceiverPageHeapBytes,
      reconnects: counters.channels.length - 1, retransmittedBytes: Math.max(0, counters.bytes - size), sha256: expected,
    }
    await info.attach('benchmark', { body: JSON.stringify(report, null, 2), contentType: 'application/json' })
    console.log(JSON.stringify(report))
  } finally {
    clearInterval(sample)
    await Promise.all([sending.close(), receiving.close()])
  }
})
