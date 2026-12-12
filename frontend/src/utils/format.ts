export function bytes(count: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const index = count > 0 ? Math.min(Math.floor(Math.log(count) / Math.log(1024)), units.length - 1) : 0
  const value = count / 1024 ** index
  return value.toLocaleString(undefined, { maximumFractionDigits: index === 0 ? 0 : 2 }) + ' ' + units[index]
}

export function duration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return '—'
  const rounded = Math.ceil(seconds)
  if (rounded < 60) return rounded + 's'
  if (rounded < 3600) return Math.floor(rounded / 60) + 'm ' + rounded % 60 + 's'
  return Math.floor(rounded / 3600) + 'h ' + Math.floor(rounded % 3600 / 60) + 'm'
}

export const peerCode = (id: string) => id.replaceAll('-', '').slice(0, 8).toUpperCase()
export const message = (error: unknown) => error instanceof Error ? error.message : 'An unexpected error occurred.'
