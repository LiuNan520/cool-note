import { z } from 'zod'

export const PROTOCOL = 1 as const
const id = z.string().min(1).max(160).regex(/^[a-zA-Z0-9_-]+$/)
const seq = z.number().int().nonnegative().safe()
const name = z.string().min(1).max(255)
const mode = z.enum(['create', 'open'])
const kind = z.enum(['folder', 'txt', 'md', 'docx', 'map'])
const text = z.string().max(64 * 1024 * 1024)
const base = z.object({ protocol: z.literal(PROTOCOL), requestId: id }).strict()
const session = base.extend({ sessionId: id })
const write = session.extend({ opId: id })
const edit = write.extend({ docId: id, baseRev: seq, leaseEpoch: seq, editSeq: seq, content: text })

export const schemas = {
  'vault.choose': base.extend({ mode }),
  'vault.open': base.extend({ grantId: id, mode, name: name.optional() }),
  'tree.listChildren': session.extend({ parentId: id, cursor: z.string().max(160).optional() }),
  'tree.create': write.extend({ parentId: id, name, kind }),
  'document.open': session.extend({ docId: id, writable: z.boolean() }),
  'document.save': edit.extend({ diskToken: z.string().min(1).max(256) }),
  'document.saveCopy': write.extend({ docId: id, parentId: id, name, content: text }),
  'draft.put': edit,
  'operation.status': session.extend({ opId: id }),
  'events.subscribe': session.extend({ afterSeq: seq })
}

export interface Entry {
  id: string
  parentId: string | null
  name: string
  kind: z.infer<typeof kind>
  rev: number
  path: string
}
export interface VaultSession {
  sessionId: string
  vaultId: string
  rootId: string
  name: string
  seq: number
  formatVersion: number
}
export interface Draft {
  baseRev: number
  content: string
  editSeq: number
  savedAt: number
}
export interface OpenedDocument {
  docId: string
  kind: 'txt' | 'md' | 'docx'
  rev: number
  diskToken: string
  leaseEpoch: number
  readOnly: boolean
  content: string
  encoding: string
  newline: string
  draft?: Draft | null
}
export interface SaveReceipt {
  opId: string
  docId: string
  rev: number
  diskToken: string
  committedEditSeq: number
  savedAt: number
}
export interface VaultEvent {
  sessionId: string
  seq: number
  type: 'changed' | 'offline' | 'recovered' | 'permission' | 'service-down'
  origin?: string
  opId?: string
  entityId?: string
  rev?: number
}
export interface Results {
  'vault.choose': { grantId: string; displayName: string }
  'vault.open': VaultSession
  'tree.listChildren': { items: Entry[]; nextCursor?: string | null }
  'tree.create': { entry: Entry; parentRev: number; diskToken?: string }
  'document.open': OpenedDocument
  'document.save': SaveReceipt
  'document.saveCopy': { entry: Entry; receipt: SaveReceipt }
  'draft.put': { editSeq: number; savedAt: number }
  'operation.status': { state: 'unknown' | 'pending' | 'committed' | 'conflict'; receipt?: unknown }
  'events.subscribe': { seq: number }
}
export type ErrorCode = 'CONFLICT' | 'LEASE_EXPIRED' | 'OFFLINE' | 'NO_SPACE' | 'READ_ONLY' |
  'PERMISSION_DENIED' | 'NAME_EXISTS' | 'UNSAFE_PATH' | 'INVALID_FORMAT' | 'SERVICE_DOWN' | 'CANCELLED' |
  'NOT_FOUND' | 'IO_ERROR' | 'INVALID_REQUEST' | 'OP_MISMATCH' | 'BUSY'
export type Method = keyof typeof schemas
export interface ApiError {
  code: ErrorCode
  operation: Method
  retryable: boolean
  entityId?: string
  latestRev?: number
  actions?: string[]
  message?: string
}
export type RequestOf<M extends Method> = z.infer<(typeof schemas)[M]>
export type DataOf<M extends Method> = Results[M]
type Envelope = { protocol: 1; requestId: string }
export type Reply<M extends Method> = Envelope & ({ ok: true; data: DataOf<M> } | { ok: false; error: ApiError })
export function success<M extends Method>(_method: M, requestId: string, data: DataOf<M>): Reply<M> {
  return { protocol: PROTOCOL, requestId, ok: true, data }
}
export function failure<M extends Method>(method: M, requestId: string, code: ErrorCode,
  details: Partial<Omit<ApiError, 'code' | 'operation'>> = {}): Reply<M> {
  return { protocol: PROTOCOL, requestId, ok: false, error: {
    code, operation: method, retryable: ['BUSY', 'NO_SPACE', 'SERVICE_DOWN', 'OFFLINE', 'IO_ERROR'].includes(code), ...details
  } }
}
type Group<G extends string> = {
  [M in Method as M extends `${G}.${infer K}` ? K : never]:
    (request: RequestOf<M>) => Promise<Reply<M>>
}
export interface Bridge {
  vault: Group<'vault'>
  tree: Group<'tree'>
  document: Group<'document'>
  draft: Group<'draft'>
  operation: Group<'operation'>
  events: { subscribe(request: RequestOf<'events.subscribe'>, listener: (ev: VaultEvent) => void): () => void }
  lifecycle: { onClose(listener: () => Promise<boolean>): () => void }
}
declare global {
  interface Window { coolNote: Bridge }
}
