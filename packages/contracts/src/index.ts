import { z } from 'zod'
import { graphSchema, type Graph } from './graph'
export * from './graph'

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
  'system.initial': base,
  'system.newWindow': session.extend({ id: id.optional() }),
  'system.reveal': session.extend({ id }),
  'vault.recent': base,
  'vault.reopen': base.extend({ id }),
  'vault.forget': base.extend({ id }),
  'tree.move': write.extend({ id, baseRev: seq, parentId: id, name }),
  'tree.trash': write.extend({ id, baseRev: seq }),
  'tree.trashList': session,
  'tree.restore': write.extend({ id, parentId: id.optional(), name: name.optional() }),
  'history.create': write.extend({docId:id,baseRev:seq,name,important:z.boolean().optional()}),
  'history.mark': write.extend({docId:id,id,name:name.optional(),important:z.boolean()}),
  'history.list': session.extend({ docId: id }),
  'history.read': session.extend({ docId: id, id }),
  'attachment.put': write.extend({ docId: id, name, content: text }),
  'attachment.read': session.extend({ docId: id, path: z.string().min(1).max(1024) }),
  'library.catalog': session,
  'library.text': session.extend({ id }),
  'library.map': session.extend({ id, version: id.optional() }),
  'library.create': write.extend({ parentId: id, name, graph: graphSchema }),
  'library.save': write.extend({ id, baseRev: seq, graph: graphSchema }),
  'library.mark': write.extend({ id, favorite: z.boolean().optional(), tags: z.array(name).max(100).optional(), visited: z.boolean().optional() }),
  'library.search': session.extend({ query: z.string().max(1024), quick: z.boolean(), offset: seq.optional() }),
  'library.smart': write.extend({ name, query: z.string().max(1024).nullable() }),
  'library.check': session.extend({rebuild:z.boolean().optional()}),
  'library.import': write.extend({ parentId: id, maps: z.array(z.object({ name, graph: graphSchema })).min(1).max(100) }),
  'transfer.plan': session,
  'transfer.schedule': write.extend({action:z.enum(['select','disable','run']), includeTrash:z.boolean().optional()}),
  'transfer.points': session,
  'transfer.snapshot': write.extend({includeTrash:z.boolean()}),
  'transfer.recoverPoint': write.extend({pointId:id}),
  'transfer.mergePoint': write.extend({pointId:id}),
  'transfer.encode': session.extend({maps:z.array(z.object({name,graph:graphSchema})).min(1).max(100), format:z.enum(['json','md','txt','xmind'])}),
  'transfer.backup': write.extend({ includeTrash: z.boolean() }),
  'transfer.restore': base.extend({ opId: id }),
  'transfer.import': session,
  'transfer.export': write.extend({ name, format: z.enum(['svg','png','jpg','json','md','txt','xmind','pdf']), data: text }),
  'transfer.print': session,
  'vault.choose': base.extend({ mode }),
  'vault.open': base.extend({ grantId: id, mode, name: name.optional() }),
  'tree.listChildren': session.extend({ parentId: id, cursor: z.string().max(160).optional() }),
  'tree.create': write.extend({ parentId: id, name, kind }),
  'document.open': session.extend({ docId: id, writable: z.boolean(), encoding: z.enum(['GB18030','UTF-8']).optional() }),
  'document.release': write.extend({docId:id, leaseEpoch:seq}),
  'document.save': edit.extend({ diskToken: z.string().min(1).max(256),syncGuard:z.object({mapId:id,rev:seq}).strict().optional() }),
  'document.saveCopy': write.extend({ docId: id, parentId: id, name, content: text, historyId:id.optional() }),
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
export interface CatalogItem extends Entry {
  favorite: boolean
  tags: string[]
  visited: number
  modifiedAt: number
}
export interface SearchHit {
  entry: CatalogItem
  snippet: string
  count: number
  start?: number
  end?: number
  nodeId?: string
}
export interface AutoBackupStatus {
  enabled:boolean;includeTrash:boolean;location?:string;lastAt?:number;nextAt?:number;lastError?:ErrorCode;running:boolean
}
export interface RecoveryPoint {
  id:string; vaultId:string; createdAt:number; bytes:number; count:number; complete:boolean
}
export interface Results {
  'transfer.plan': AutoBackupStatus
  'transfer.schedule': AutoBackupStatus
  'transfer.points': {items:RecoveryPoint[]}
  'transfer.snapshot': RecoveryPoint & {created:boolean}
  'transfer.recoverPoint': {count:number}
  'transfer.mergePoint': {count:number;bytes:number}
  'transfer.encode': { data:string }
  'library.catalog': { items: CatalogItem[]; smart: { name:string; query:string }[] }
  'library.text': { entry:Entry; content:string }
  'library.map': { entry: Entry; graph: Graph; versions:{id:string;rev:number;createdAt:number}[] }
  'library.create': { entry: Entry }
  'library.save': { entry: Entry }
  'library.mark': { done:boolean }
  'library.search': { items: SearchHit[]; total: number; failed: number }
  'library.smart': { done:boolean }
  'library.check': { files:number; maps:number; broken:string[]; ok:boolean; indexed?:number
    bytes:{notes:number;images:number;history:number;trash:number};duplicates:string[][];unreferenced:string[];unreadable:string[] }
  'library.import': { entries: Entry[] }
  'transfer.backup': { count: number; bytes:number }
  'transfer.restore': { count: number }
  'transfer.import': { name: string; maps:{name:string;graph:Graph}[]; warnings:string[] }
  'transfer.export': { done:boolean }
  'transfer.print': { done:boolean }
  'system.initial': { session?: VaultSession; id?: string; entry?: Entry }
  'system.newWindow': { done: boolean }
  'system.reveal': { done: boolean }
  'vault.recent': { items: { id: string; name: string }[] }
  'vault.reopen': VaultSession
  'vault.forget': { done: boolean }
  'tree.move': { entry: Entry }
  'tree.trash': { id: string }
  'tree.trashList': { items: Entry[] }
  'tree.restore': { entry: Entry }
  'history.create': {id:string;rev:number;createdAt:number;name:string|null}
  'history.mark': {done:boolean}
  'history.list': { items: { id: string; rev: number; createdAt: number; name?: string | null;important?:boolean }[] }
  'history.read': { content: string }
  'attachment.put': { path: string }
  'attachment.read': { mime: string; content: string }
  'vault.choose': { grantId: string; displayName: string }
  'vault.open': VaultSession
  'tree.listChildren': { items: Entry[]; nextCursor?: string | null }
  'tree.create': { entry: Entry; parentRev: number; diskToken?: string }
  'document.open': OpenedDocument
  'document.release': {done:boolean}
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
  library: Group<'library'>
  transfer: Group<'transfer'>
  attachment: Group<'attachment'>
  history: Group<'history'>
  system: Group<'system'> & { onCommand(listener:(command:string)=>void): () => void }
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
