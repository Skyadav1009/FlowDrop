import type { ListedFile } from '../../types'
import type { Checkpoint } from '../storage/database'
import type { Offer } from './protocol'

export type Phase =
  | 'ready' | 'select_source' | 'preparing' | 'offered' | 'resuming'
  | 'transferring' | 'paused' | 'verifying' | 'completed' | 'cancelled' | 'failed'

export const TRANSITIONS: Record<Phase, Phase[]> = {
  ready: ['select_source', 'preparing', 'offered', 'completed'],
  select_source: ['preparing', 'ready'],
  preparing: ['offered', 'select_source'],
  offered: ['resuming', 'ready'],
  resuming: ['transferring', 'paused', 'verifying', 'ready'],
  transferring: ['paused', 'verifying', 'ready'],
  paused: ['transferring', 'verifying', 'ready', 'resuming'],
  verifying: ['ready', 'completed'],
  completed: [],
  cancelled: [],
  failed: [],
}

export function transition(from: Phase, to: Phase): Phase {
  if (from === to || TRANSITIONS[from].includes(to)) return to
  if (['completed', 'cancelled', 'failed'].includes(from)) return from
  if (to === 'cancelled' || to === 'failed') return to
  throw new Error('Unexpected transfer state change from ' + from + ' to ' + to + '.')
}

export interface FlowCallbacks {
  phase: (phase: Phase, offer?: Offer) => void
  progress: (moved: number, verified: number, checkpointTime?: number) => void
  resumed: (offset: number) => void
  sourceFile: (id: string) => File | undefined
  nextFile: () => ListedFile | undefined
  result: (fileId: string, result: 'completed' | 'skipped') => void
  checkpoint: (checkpoint: Checkpoint) => void
  error: (error: unknown) => void
}
