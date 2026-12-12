export interface Rate {
  current: number
  average: number
  eta: number | null
  duration: number
}

export class Meter {
  private start = 0
  private last = 0
  private bytes = 0
  private elapsed = 0
  private moved = 0
  private smoothed = 0

  reset(bytes: number, now = performance.now()) {
    this.start = this.last = now
    this.bytes = bytes
    this.smoothed = 0
  }

  sample(bytes: number, total: number, now = performance.now()): Rate {
    const seconds = (now - this.last) / 1000
    if (seconds >= 0.25) {
      const delta = Math.max(0, bytes - this.bytes)
      const instant = delta / seconds
      this.smoothed = this.smoothed ? 0.7 * this.smoothed + 0.3 * instant : instant
      this.moved += delta
      this.elapsed += seconds
      this.last = now
      this.bytes = bytes
    }
    return {
      current: this.smoothed,
      average: this.elapsed ? this.moved / this.elapsed : 0,
      eta: this.smoothed && bytes < total ? (total - bytes) / this.smoothed : null,
      duration: this.elapsed + (this.start ? (now - this.last) / 1000 : 0),
    }
  }
}

export function percentage(bytes: number, total: number, complete = false) {
  return complete ? 100 : total ? Math.min(100, Math.max(0, 100 * bytes / total)) : 0
}
