import type { RoomCredential } from '../types'

const root = '/api/v1/'
let access = ''
let refreshing: Promise<boolean> | undefined

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

function errorText(body: unknown): string {
  if (typeof body === 'string') return body
  if (Array.isArray(body)) return body.map(errorText).filter(Boolean).join(' ')
  if (body && typeof body === 'object') return Object.values(body).map(errorText).filter(Boolean).join(' ')
  return ''
}

async function request<T>(path: string, options: { method?: string; body?: unknown; room?: RoomCredential } = {}): Promise<T> {
  const headers = new Headers()
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  if (access && !options.room) headers.set('Authorization', 'Bearer ' + access)
  if (options.room) headers.set('X-Room-Token', options.room.token)
  const response = await fetch(root + path, {
    method: options.method ?? 'GET', headers, credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: 'no-store',
  })
  if (response.status === 204) return undefined as T
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(response.status, errorText(data) || 'The service is unavailable. Try again.')
  }
  if (data === null) throw new ApiError(503, 'The signaling service is starting. Try again shortly.')
  return data as T
}

export function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      // A browser lock also serializes refresh-token rotation across open tabs.
      const rotate = () => request<{ access: string }>('auth/refresh/', { method: 'POST' })
      const result = navigator.locks ? await navigator.locks.request('flowdrop-auth', rotate) : await rotate()
      access = result.access
      return true
    } catch {
      access = ''
      return false
    } finally {
      refreshing = undefined
    }
  })()
  return refreshing
}

export async function api<T>(path: string, options?: Parameters<typeof request>[1]): Promise<T> {
  try {
    return await request<T>(path, options)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || options?.room ||
        path.startsWith('auth/') || !await refresh()) throw error
    return request<T>(path, options)
  }
}

export async function authenticate(mode: 'login' | 'register', fields: unknown) {
  const result = await request<{ access: string }>('auth/' + mode + '/', { method: 'POST', body: fields })
  access = result.access
}

export async function logout() {
  await request('auth/logout/', { method: 'POST' })
  access = ''
}

export function roomPath(id: string) {
  return 'rooms/' + id + '/'
}

export function wsURL(id: string) {
  const url = new URL('/ws/rooms/' + id + '/', import.meta.env.VITE_WS_ORIGIN || location.origin)
  url.protocol = url.protocol === 'https:' || url.protocol === 'wss:' ? 'wss:' : 'ws:'
  return url.href
}
