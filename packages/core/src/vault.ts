import { randomInt, randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'
import type { DataOf, Draft, Entry, OpenedDocument, RequestOf, SaveReceipt, VaultSession } from '@cool-note/contracts'
import { openCatalog, openDrafts, transaction } from './database'
import { fail, hash, identity, errorCode, isInternal, key, prepareRoot, readBytes, safeName, syncDirectory, validateDirectory, writeNew } from './files'
import { decode, encode } from './text'
import { blankDocx, encodeWord, openWord } from './word'
import { carryImages } from './attachments'
import { nativeRename } from './native'
import { setupTree } from './tree'

type Row = Omit<Entry, 'path'> & { diskId: string; digest: string | null; modifiedAt: number }
type Lease = { sessionId: string; epoch: number; token: string; digest: string; diskId: string; editSeq: number; kind: Entry['kind']; draftSource?: string; encoding: string }
export type ResumeLease = { docId: string; lease: Lease; pendingOp?: string }
export type ResumeSession = { sessionId: string; vaultId: string; leases: ResumeLease[] }
type Save = RequestOf<'document.save'>
type Create = RequestOf<'tree.create'> | RequestOf<'document.saveCopy'>
type Intent = {
  opId: string; type: 'save' | 'create' | 'copy'; id: string; parentId: string; name: string;
  kind: Entry['kind']; stage: string; diskToken: string; expected: string; diskId?: string;
  before?: string; priorId?: string; baseRev: number; editSeq: number; leaseEpoch: number;
}
type Journal = { fingerprint: string; state: string; intent: string; receipt: string | null }
type Fault = (phase: 'prepared' | 'replaced' | 'committed') => void

function fingerprint(req: Save | Create | RequestOf<'draft.put'>) {
  const { sessionId, requestId, ...data } = req
  return hash(JSON.stringify(data, Object.keys(data).sort()))
}
const order = new Intl.Collator('zh-CN', { numeric: true })

/** All calls execute serially in the library utility process. */
export class Vault {
  readonly db
  readonly drafts
  readonly name: string
  readonly vaultId: string
  readonly rootId: string
  readonly meta: string
  private readonly rootIdentity: string
  private readonly metaIdentity: string
  private readonly caseInsensitive: boolean
  private readonly leases = new Map<string, Lease>()

  constructor(readonly root: string, dataDir: string, mode: 'create' | 'open', name?: string, private readonly fault?: Fault, expectedId?: string) {
    const { manifest, dbPath, fresh, meta } = prepareRoot(root, mode, name, expectedId)
    this.meta = meta
    this.rootIdentity = identity(root)
    this.metaIdentity = identity(meta)
    this.caseInsensitive = existsSync(join(root, '.COOLNOTE'))
    this.vaultId = manifest.vaultId
    this.rootId = manifest.rootId
    this.name = manifest.name
    this.db = openCatalog(dbPath, manifest, fresh)
    let drafts
    try {
      this.drafts = drafts = openDrafts(dataDir, hash([this.vaultId, this.rootIdentity].join('/')))
      setupTree(this)
      this.recover()
      this.scan()
    } catch (e) {
      drafts?.close()
      this.db.close()
      throw e
    }
  }

  close() { this.drafts.close(); this.db.close() }
  release(sessionId: string) {
    for (const [id, lease] of this.leases) if (lease.sessionId === sessionId) this.leases.delete(id)
  }
  // Only the trusted main process keeps these in-memory capability snapshots.
  leaseHint(docId: string, owner: string): ResumeLease | undefined {
    const lease = this.leases.get(docId)
    if (lease?.sessionId === owner) return { docId, lease: { ...lease } }
  }
  resume({ sessionId, vaultId, leases }: ResumeSession) {
    this.checkRoot()
    if (this.vaultId !== vaultId) fail('OFFLINE')
    for (const { docId, lease } of leases) {
      if (lease.sessionId !== sessionId || this.leases.has(docId)) fail('LEASE_EXPIRED')
    }
    for (const { docId, lease, pendingOp } of leases) {
      const current = { ...lease }
      if (pendingOp) {
        const state = this.status(pendingOp)
        const receipt = state.receipt as SaveReceipt | undefined
        if (receipt?.docId === docId && receipt.opId === pendingOp && receipt.committedEditSeq > lease.editSeq) {
          const row = this.db.prepare("SELECT * FROM entries WHERE id=? AND state='live'").get(docId) as Row | undefined
          if (row?.digest && row.rev === receipt.rev) {
            Object.assign(current, { token: receipt.diskToken, editSeq: receipt.committedEditSeq,
              diskId: row.diskId, digest: row.digest })
          }
        }
      }
      // Retain the original fingerprint if the disk diverged. It permits an
      // explicit saveCopy and causes a normal save to fail its baseline check.
      this.leases.set(docId, current)
    }
  }
  releaseDocument(req: RequestOf<'document.release'>) {
    const signature = hash(JSON.stringify(['document.release', req.docId, req.sessionId, req.leaseEpoch]))
    const prior = this.operation(req.opId)
    if (prior && prior.fingerprint !== signature) fail('OP_MISMATCH')
    if (!prior) {
      const lease = this.leases.get(req.docId)
      if (!lease || lease.sessionId !== req.sessionId || lease.epoch !== req.leaseEpoch) fail('LEASE_EXPIRED')
      this.db.prepare("INSERT INTO journal(opId,fingerprint,state,receipt) VALUES(?,?,'committed',?)")
        .run(req.opId, signature, JSON.stringify({ done: true }))
      this.leases.delete(req.docId)
    }
    return { done: true }
  }
  get seq() { return Number(this.db.prepare('SELECT seq FROM vault').get()!.seq) }
  bump() { this.db.exec('UPDATE vault SET seq=seq+1'); return this.seq }
  transaction<T>(body: () => T): T { return transaction(this.db, body) }
  session(sessionId: string): VaultSession {
    return { sessionId, vaultId: this.vaultId, rootId: this.rootId, name: this.name, seq: this.seq, formatVersion: 1 }
  }
  checkRoot() {
    if (identity(validateDirectory(this.root)) !== this.rootIdentity
      || identity(validateDirectory(this.meta)) !== this.metaIdentity) fail('OFFLINE')
  }
  private row(id: string) {
    const row = this.db.prepare("SELECT * FROM entries WHERE id=? AND state='live'").get(id) as Row | undefined
    if (!row) fail('NOT_FOUND')
    return row
  }
  private path(id: string, checkLast = true) {
    this.checkRoot()
    const rows: Row[] = []
    let current = id
    while (current !== this.rootId) {
      const row = this.row(current)
      if (!row.parentId || rows.length > 512) fail('UNSAFE_PATH')
      rows.push(row)
      current = row.parentId
    }
    let path = this.root
    for (const row of rows.reverse()) {
      path = join(path, safeName(row.name))
      if (row.id !== id || checkLast) {
        if (identity(path) !== row.diskId) fail('CONFLICT')
        if (row.kind === 'folder') validateDirectory(path)
        else if (row.id !== id) fail('UNSAFE_PATH')
      }
    }
    return path
  }
  pathFor(id: string) { return this.path(id) }
  entry(id: string): Entry {
    const { parentId, name, kind, rev } = this.row(id)
    return { id, parentId, name, kind, rev, path: relative(this.root, this.path(id, false)) }
  }
  private folderPath(id: string) {
    if (this.row(id).kind !== 'folder') fail('UNSAFE_PATH')
    return this.pathFor(id)
  }
  nameKey(name: string) { return this.caseInsensitive ? key(name) : name.normalize('NFC') }

  scan() {
    this.checkRoot()
    const seen = new Set<string>([this.rootId])
    const existing = this.db.prepare("SELECT * FROM entries WHERE state='live' AND parentId IS NOT NULL AND kind<>'map'").all() as Row[]
    const byId = new Map(existing.map(r => [r.diskId, r]))
    const changes: Row[] = []
    const pending = [{ path: this.root, parentId: this.rootId }]
    while (pending.length) {
      const { path, parentId } = pending.pop()!
      validateDirectory(path)
      for (const item of readdirSync(path, { withFileTypes: true })) {
        const name = item.name
        if (isInternal(name) || name.startsWith('~$') || name.startsWith('.') || item.isSymbolicLink()) continue
        const ext = extname(name).slice(1).toLowerCase()
        const kind = item.isDirectory() ? 'folder' : item.isFile() && (ext === 'txt' || ext === 'md' || ext === 'docx') ? ext : null
        if (!kind || /[\x00-\x1f\x7f\\:]/.test(name)) continue
        const child = join(path, name)
        const stat = lstatSync(child)
        if (kind !== 'folder' && stat.nlink > 1) continue
        const diskId = identity(child)
        const prev = byId.get(diskId)
        const old = prev?.kind === kind ? prev : null
        const id = old?.id ?? randomUUID()
        if (seen.has(id)) continue
        seen.add(id)
        if (!old || old.name !== name || old.parentId !== parentId || (kind !== 'folder' && old.modifiedAt !== stat.mtimeMs)) {
          changes.push({ id, kind, parentId, name, diskId, rev: (old?.rev ?? 0) + 1, digest: null, modifiedAt: stat.mtimeMs })
        }
        if (kind === 'folder') pending.push({ path: child, parentId: id })
      }
    }
    const removed = existing.filter(r => !seen.has(r.id))
    if (!changes.length && !removed.length) return false
    this.transaction(() => {
      const hide = this.db.prepare("UPDATE entries SET state='missing' WHERE id=?")
      for (const entry of [...changes, ...removed]) hide.run(entry.id)
      for (const row of changes) this.upsert(row)
      this.bump()
    })
    return true
  }
  private upsert(row: Row) {
    this.db.prepare(`INSERT INTO entries(id,parentId,name,nameKey,kind,diskId,digest,rev,modifiedAt)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parentId=excluded.parentId,
      name=excluded.name,nameKey=excluded.nameKey,diskId=excluded.diskId,digest=excluded.digest,
      rev=excluded.rev,modifiedAt=excluded.modifiedAt,state='live'`).run(
      row.id, row.parentId, row.name, this.nameKey(row.name), row.kind, row.diskId, row.digest, row.rev, row.modifiedAt)
  }
  list(parentId: string, cursor?: string): DataOf<'tree.listChildren'> {
    this.folderPath(parentId)
    const offset = Number(cursor ?? 0)
    if (!Number.isSafeInteger(offset) || offset < 0) fail('INVALID_REQUEST')
    const children = this.db.prepare("SELECT id,name,kind FROM entries WHERE parentId=? AND state='live'").all(parentId)
    children.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || order.compare(String(a.name), String(b.name)))
    return { items: children.slice(offset, offset + 250).map(r => this.entry(String(r.id))),
      nextCursor: children.length > offset + 250 ? String(offset + 250) : null }
  }

  open(req: RequestOf<'document.open'>): OpenedDocument {
    const row = this.row(req.docId)
    if (row.kind !== 'txt' && row.kind !== 'md' && row.kind !== 'docx') fail('INVALID_FORMAT')
    const path = this.pathFor(row.id)
    const { bytes, digest, diskId, time, mode } = readBytes(path)
    const requested = 'encoding' in req && typeof req.encoding === 'string' ? req.encoding : undefined
    const { protected: protectedFile, ...text } = row.kind === 'docx' ? openWord(bytes) : { ...decode(bytes, requested), protected: false }
    if (row.digest && row.digest !== digest) {
      row.rev++
      this.bump()
    }
    this.db.prepare('UPDATE entries SET digest=?,modifiedAt=?,rev=? WHERE id=?').run(digest, time, row.rev, row.id)
    const held = this.leases.get(row.id)
    let readOnly = protectedFile || (text.encoding === 'GB18030' && !requested) || !req.writable || !(mode & 0o222) || Boolean(held && held.sessionId !== req.sessionId)
    try { accessSync(path, constants.W_OK) } catch { readOnly = true }
    const lease: Lease = { sessionId: req.sessionId, epoch: randomInt(1, 2 ** 46), token: randomUUID(), digest, diskId, editSeq: -1, kind: row.kind, encoding: text.encoding }
    const latest = this.drafts.prepare('SELECT baseRev,editSeq,savedAt,content FROM drafts WHERE docId=? ORDER BY savedAt DESC,rowid DESC LIMIT 1')
    let draft = latest.get(row.id) as Draft | undefined
    // A replacing editor may have created a new file identity. Offer a detached
    // draft as a conflict, never transfer identity or write access to the new file.
    if (!draft) {
      const candidates = this.db.prepare("SELECT id FROM entries WHERE parentId=? AND nameKey=? AND kind=? AND state='missing'")
        .all(row.parentId, this.nameKey(row.name), row.kind)
      for (const candidate of candidates) {
        const orphan = latest.get(candidate.id) as Draft | undefined
        if (orphan && (!draft || draft.savedAt < orphan.savedAt)) {
          draft = { ...orphan, baseRev: 0 }
          lease.draftSource = String(candidate.id)
        }
      }
    }
    if (!readOnly) this.leases.set(row.id, lease)
    return { docId: row.id, kind: row.kind, rev: row.rev, diskToken: lease.token, leaseEpoch: lease.epoch,
      readOnly, ...text, draft: draft ?? null }
  }
  checkWriter(docId: string, sessionId: string) {
    if (this.leases.get(docId)?.sessionId !== sessionId) fail('LEASE_EXPIRED')
  }
  private requireLease(req: Save | RequestOf<'draft.put'>) {
    const lease = this.leases.get(req.docId)
    if (!lease || lease.sessionId !== req.sessionId || lease.epoch !== req.leaseEpoch) fail('LEASE_EXPIRED')
    if (req.editSeq <= lease.editSeq) fail('CONFLICT')
    return lease
  }
  private operation(opId: string) {
    return this.db.prepare('SELECT * FROM journal WHERE opId=?').get(opId) as Journal | undefined
  }
  status(opId: string): DataOf<'operation.status'> {
    const op = this.operation(opId)
    if (!op) return { state: 'unknown' }
    if (op.state === 'committed') return { state: 'committed', receipt: JSON.parse(op.receipt!) }
    return { state: op.state === 'conflict' ? 'conflict' : 'pending' }
  }
  private duplicate(req: Create | Save | RequestOf<'draft.put'>) {
    const prior = this.operation(req.opId)
    if (!prior) return
    if (prior.fingerprint !== fingerprint(req)) fail('OP_MISMATCH')
    if (prior.state === 'committed') return JSON.parse(prior.receipt!)
    if (prior.state === 'conflict') fail('CONFLICT')
    const intent: Intent = JSON.parse(prior.intent)
    return this.apply(intent)
  }

  draft(req: RequestOf<'draft.put'>): DataOf<'draft.put'> {
    const receipt = this.duplicate(req)
    if (receipt) return receipt
    this.requireLease(req)
    const result = { editSeq: req.editSeq, savedAt: Date.now() }
    this.putDraft(req, result.savedAt)
    this.db.prepare("INSERT INTO journal(opId,fingerprint,state,receipt) VALUES (?,?,'committed',?)")
      .run(req.opId, fingerprint(req), JSON.stringify(result))
    return result
  }
  private putDraft(req: Save | RequestOf<'draft.put'>, savedAt: number) {
    const result = this.drafts.prepare(`INSERT INTO drafts VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(docId,leaseEpoch) DO UPDATE SET opId=excluded.opId,baseRev=excluded.baseRev,leaseEpoch=excluded.leaseEpoch,
      editSeq=excluded.editSeq,savedAt=excluded.savedAt,content=excluded.content
      WHERE drafts.editSeq<=excluded.editSeq`)
      .run(req.docId, req.opId, req.baseRev, req.leaseEpoch, req.editSeq, savedAt, req.content)
    if (!result.changes) fail('CONFLICT')
  }
  save(req: Save): SaveReceipt {
    const receipt = this.duplicate(req)
    if (receipt) return receipt
    const lease = this.requireLease(req)
    if (!this.db.prepare("SELECT id FROM entries WHERE id=? AND state='live'").get(req.docId)) fail('CONFLICT')
    const row = this.row(req.docId)
    if (row.rev !== req.baseRev || req.diskToken !== lease.token || !row.parentId) fail('CONFLICT')
    // A second window can revoke this map's ownership while a preview is open.
    // This check and prepare() run synchronously in the sole vault process.
    if (req.syncGuard) {
      const allowed = this.db.prepare(`SELECT 1 FROM sync_owners s JOIN entries e ON s.mapId=e.id
        WHERE s.docId=? AND s.mapId=? AND e.rev=? AND e.state='live' AND e.kind='map'`)
        .get(req.docId, req.syncGuard.mapId, req.syncGuard.rev)
      if (!allowed) fail('CONFLICT')
    }
    const path = this.pathFor(row.id)
    const disk = readBytes(path)
    if (disk.diskId !== lease.diskId || disk.digest !== lease.digest) fail('CONFLICT')
    if (!(disk.mode & 0o222)) fail('READ_ONLY')
    accessSync(path, constants.W_OK)
    const bytes = row.kind === 'docx' ? encodeWord(req.content, disk.bytes) : encode(req.content, lease.encoding)
    this.putDraft(req, Date.now())
    this.keepVersion(disk.digest, disk.bytes)
    return this.prepare(req, {
      opId: req.opId, type: 'save', id: row.id, parentId: row.parentId, name: row.name, kind: row.kind,
      stage: randomUUID(), expected: hash(bytes), diskToken: randomUUID(), before: disk.digest, priorId: disk.diskId,
      baseRev: row.rev, editSeq: req.editSeq, leaseEpoch: req.leaseEpoch,
    }, bytes, disk.mode) as SaveReceipt
  }
  create(req: Create): DataOf<'tree.create'> | DataOf<'document.saveCopy'> {
    const receipt = this.duplicate(req)
    if (receipt) return receipt
    const source = 'docId' in req ? this.leases.get(req.docId) : undefined
    const owner = source?.sessionId === req.sessionId ? source : undefined
    const kind = 'kind' in req ? req.kind : owner?.kind ?? this.row(req.docId).kind
    if (kind !== 'txt' && kind !== 'md' && kind !== 'folder' && kind !== 'docx') fail('INVALID_FORMAT')
    const parent = this.folderPath(req.parentId)
    let name = safeName(req.name.trim())
    if (kind !== 'folder' && !name.toLowerCase().endsWith('.' + kind)) name = safeName(name + '.' + kind)
    if (name.startsWith('.')) fail('UNSAFE_PATH')
    if (readdirSync(parent).some(n => this.nameKey(n) === this.nameKey(name))) fail('NAME_EXISTS')
    if (kind === 'md' && 'content' in req) {
      const origin = this.db.prepare("SELECT parentId FROM entries WHERE id=? AND state='live'").get(req.docId)
      if (origin?.parentId && origin.parentId !== req.parentId) carryImages(this.folderPath(String(origin.parentId)), parent, req.content)
    }
    const bytes = kind === 'docx'
      ? ('content' in req ? encodeWord(req.content) : blankDocx())
      : encode('content' in req ? req.content : '')
    const result = this.prepare(req, {
      opId: req.opId, type: 'kind' in req ? 'create' : 'copy', kind, parentId: req.parentId,
      id: randomUUID(), name, stage: randomUUID(), expected: hash(bytes), diskToken: randomUUID(),
      baseRev: 0, leaseEpoch: 0, editSeq: 0,
    }, bytes, 0o600) as DataOf<'tree.create'> | DataOf<'document.saveCopy'>
    if (owner && 'content' in req) {
      this.drafts.prepare('DELETE FROM drafts WHERE docId=? AND content=?').run(owner.draftSource ?? req.docId, req.content)
    }
    return result
  }
  private keepVersion(digest: string, bytes: Buffer) {
    const path = join(this.meta, digest + '.history')
    if (!existsSync(path)) writeNew(path, bytes)
    if (readBytes(path).digest !== digest) fail('INVALID_FORMAT')
  }

  private staged(intent: Intent) {
    if (!/^[a-f0-9-]{36}$/.test(intent.stage)) fail('INVALID_FORMAT')
    return join(this.meta, intent.stage + '.pending')
  }
  private prepare(req: Save | Create, intent: Intent, bytes: Buffer, mode: number) {
    const file = this.staged(intent)
    if (intent.kind !== 'folder') {
      writeNew(file, bytes, mode)
      const stage = readBytes(file)
      if (stage.digest !== intent.expected) fail('IO_ERROR')
      intent.diskId = stage.diskId
    }
    this.db.prepare("INSERT INTO journal (opId,fingerprint,state,intent) VALUES (?,?,'prepared',?)")
      .run(req.opId, fingerprint(req), JSON.stringify(intent))
    this.fault?.('prepared')
    return this.apply(intent)
  }
  private apply(intent: Intent) {
    const path = join(this.folderPath(intent.parentId), safeName(intent.name))
    const file = this.staged(intent)
    if (intent.kind !== 'folder') {
      const staged = readBytes(file)
      if (staged.diskId !== intent.diskId || staged.digest !== intent.expected) fail('CONFLICT')
    }
    if (intent.type === 'save') {
      const old = readBytes(path)
      if (old.diskId !== intent.priorId || old.digest !== intent.before || this.row(intent.id).rev !== intent.baseRev) {
        this.conflict(intent)
      }
      if (!(old.mode & 0o222)) fail('READ_ONLY')
      accessSync(path, constants.W_OK)
      if (!nativeRename('x', file, path)) renameSync(file, path)
    } else if (intent.kind === 'folder') {
      mkdirSync(path)
      intent.diskId = identity(path)
      this.db.prepare('UPDATE journal SET intent=? WHERE opId=?').run(JSON.stringify(intent), intent.opId)
    } else if (!nativeRename('n', file, path)) {
      linkSync(file, path)
      unlinkSync(file)
    }
    syncDirectory(this.meta)
    syncDirectory(dirname(path))
    this.fault?.('replaced')
    return this.commit(intent, path)
  }

  private conflict(intent: Intent): never {
    this.db.prepare("UPDATE journal SET state='conflict' WHERE opId=?").run(intent.opId)
    fail('CONFLICT')
  }

  private commit(intent: Intent, path: string) {
    // RENAME_SWAP moves the actual displaced object into our staging area. The
    // pre-save snapshot alone cannot detect an editor racing the final syscall.
    const stage = this.staged(intent)
    if (intent.type === 'save' && existsSync(stage)) {
      const displaced = readBytes(stage)
      if (displaced.diskId !== intent.priorId || displaced.digest !== intent.before) {
        // Restore the external version only while the new file is still ours.
        // Both copies remain present even if another process changed it again.
        if (identity(path) === intent.diskId && readBytes(path).digest === intent.expected) {
          nativeRename('x', stage, path)
          syncDirectory(dirname(path))
          syncDirectory(this.meta)
        }
        this.conflict(intent)
      }
    }
    if (identity(path) !== intent.diskId || (intent.kind !== 'folder' && readBytes(path).digest !== intent.expected)) {
      this.conflict(intent)
    }
    const { id, parentId, name, kind, diskId, opId, diskToken } = intent
    const rev = intent.baseRev + 1
    const savedAt = Date.now()
    const receipt: SaveReceipt = { opId, docId: id, diskToken, committedEditSeq: intent.editSeq, rev, savedAt }
    const result = this.transaction(() => {
      this.upsert({ id, parentId, name, kind, rev, diskId, digest: intent.expected, modifiedAt: lstatSync(path).mtimeMs })
      if (intent.type !== 'save') this.db.prepare('UPDATE entries SET rev=rev+1 WHERE id=?').run(parentId)
      if (intent.before) {
        this.db.prepare('INSERT INTO history(id,docId,rev,digest,createdAt) VALUES(?,?,?,?,?)')
          .run(randomUUID(), id, intent.baseRev, intent.before, savedAt)
      }
      const result = intent.type === 'save' ? receipt : intent.type === 'copy'
        ? { entry: this.entry(id), receipt } : { entry: this.entry(id), parentRev: this.row(parentId).rev, diskToken }
      this.db.prepare("UPDATE journal SET state='committed',receipt=? WHERE opId=?").run(JSON.stringify(result), opId)
      this.bump()
      return result
    })
    const lease = this.leases.get(id)
    if (lease?.epoch === intent.leaseEpoch) {
      Object.assign(lease, { diskId, token: diskToken, digest: intent.expected, editSeq: intent.editSeq })
    }
    this.fault?.('committed')
    this.settle(intent)
    return result
  }
  private settle(intent: Intent) {
    if (intent.type === 'save') {
      const staged = this.staged(intent)
      if (existsSync(staged)) {
        try {
          const previous = readBytes(staged)
          if (previous.diskId === intent.priorId && previous.digest === intent.before) unlinkSync(staged)
        } catch { /* Retain unverifiable versions for inspection. */ }
      }
    }
    const draft = this.drafts.prepare('SELECT content,savedAt FROM drafts WHERE docId=? AND leaseEpoch=? AND editSeq=?')
      .get(intent.id, intent.leaseEpoch, intent.editSeq)
    if (draft) {
      this.drafts.prepare('DELETE FROM drafts WHERE docId=? AND content=? AND savedAt<=? AND (leaseEpoch<>? OR editSeq<=?)')
        .run(intent.id, draft.content, draft.savedAt, intent.leaseEpoch, intent.editSeq)
    }
    this.db.prepare('UPDATE journal SET intent=NULL WHERE opId=?').run(intent.opId)
  }
  private recover() {
    for (const op of this.db.prepare("SELECT * FROM journal WHERE intent IS NOT NULL AND state IN ('prepared','committed')").all() as Journal[]) {
      const intent: Intent = JSON.parse(op.intent)
      if (op.state === 'committed') { this.settle(intent); continue }
      try {
        const path = join(this.folderPath(intent.parentId), safeName(intent.name))
        if (!existsSync(path) && intent.type !== 'save') continue
        const diskId = existsSync(path) ? identity(path) : null
        if (diskId && diskId === intent.diskId) {
          const file = this.staged(intent)
          if (intent.type !== 'save' && existsSync(file) && identity(file) === diskId) unlinkSync(file)
          this.commit(intent, path)
          continue
        }
        if (diskId === intent.priorId && readBytes(path).digest === intent.before) continue
      } catch (error) {
        if (!['NOT_FOUND', 'CONFLICT', 'UNSAFE_PATH', 'OFFLINE'].includes(errorCode(error))) throw error
      }
      this.db.prepare("UPDATE journal SET state='conflict' WHERE opId=?").run(intent.opId)
    }
  }
}
