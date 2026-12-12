import type { DiskTask } from '../../workers/disk.worker'

export class DiskWorker {
  private readonly worker = new Worker(new URL('../../workers/disk.worker.ts', import.meta.url), { type: 'module' })
  private next = 0
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

  constructor() {
    this.worker.onmessage = ({ data }) => {
      const job = this.pending.get(data.id)
      if (!job) return
      this.pending.delete(data.id)
      if (data.error) job.reject(new Error(data.error))
      else job.resolve(data.value)
    }
    this.worker.onerror = () => this.dispose()
  }

  call<T>(task: DiskTask, transfers: Transferable[] = []) {
    if (this.next < 0) return Promise.reject<T>(new Error('Disk worker is closed.'))
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as T), reject })
      try {
        this.worker.postMessage({ id, task }, transfers)
      } catch (error) {
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  dispose() {
    this.worker.terminate()
    this.next = -1
    for (const { reject } of this.pending.values()) reject(new Error('Disk operation interrupted.'))
    this.pending.clear()
  }
}
