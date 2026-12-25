import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DataOf, RequestOf } from '@cool-note/contracts'
import type { Vault } from './vault'
import { imageReferences, restoreImage, snapshotImage } from './attachments'
import { errorCode, fail, hash, readBytes, writeNew } from './files'
import { decode } from './text'

const interval = 300_000
const lifetime = 30 * 86_400_000
export type Image = { path: string; digest: string }

export function setupHistory(v: Vault) {
  v.db.exec(`CREATE INDEX IF NOT EXISTS byDocument ON history(docId,createdAt);
    CREATE TABLE IF NOT EXISTS history_assets(
      historyId TEXT NOT NULL REFERENCES history(id) ON DELETE CASCADE, path TEXT NOT NULL, digest TEXT NOT NULL,
      PRIMARY KEY(historyId,path))`)
  expire(v)
}

function expire(v: Vault) {
  // Only expire managed references. Never remove a user's original, shared
  // image, staged write or unknown file while pruning a timeline.
  v.db.prepare('DELETE FROM history WHERE name IS NULL AND important=0 AND createdAt<?').run(Date.now() - lifetime)
}

function object(v: Vault, digest: string) {
  if (!/^[0-9a-f]{64}$/.test(digest)) fail('INVALID_FORMAT')
  const disk = readBytes(join(v.meta, digest + '.history'))
  if (disk.digest !== digest) fail('INVALID_FORMAT')
  return disk.bytes
}
function keep(v: Vault, digest: string, bytes: Buffer) {
  const path = join(v.meta, digest + '.history')
  if (!existsSync(path)) writeNew(path, bytes)
  object(v, digest)
}
export function capture(v: Vault, file: string, kind: string, disk: { digest: string; bytes: Buffer }) {
  keep(v, disk.digest, disk.bytes)
  const assets: Image[] = []
  if (kind !== 'md') return assets
  const refs = new Set(imageReferences(decode(disk.bytes).content).map(r => r.path))
  let total = 0
  for (const path of refs) {
    let image
    try { image = snapshotImage(dirname(file), path) }
    catch (e) {
      // A broken or unsupported external link must not disable saving Markdown.
      if (['OFFLINE', 'INVALID_FORMAT', 'UNSAFE_PATH'].includes(errorCode(e))) continue
      throw e
    }
    total += image.bytes.length
    if (total > 128 * 1024 * 1024) fail('INVALID_FORMAT')
    keep(v, image.digest, image.bytes)
    assets.push({ path, digest: image.digest })
  }
  return assets
}

function insert(v: Vault, docId: string, rev: number, digest: string, createdAt: number,
  assets: Image[], name: string | null = null, important = false) {
  const id = randomUUID()
  v.db.prepare('INSERT INTO history(id,docId,rev,digest,createdAt,name,important) VALUES(?,?,?,?,?,?,?)')
    .run(id, docId, rev, digest, createdAt, name, Number(important))
  const add = v.db.prepare('INSERT INTO history_assets(historyId,path,digest) VALUES(?,?,?)')
  for (const asset of assets) add.run(id, asset.path, asset.digest)
  return { id, rev, createdAt, name }
}

export function recordPrevious(v: Vault, docId: string, rev: number, digest: string, at: number,
  assets: Image[], forced = false) {
  // Preserve a rolling pre-save safety copy between five-minute checkpoints.
  // Never coalesce named, important or pre-sync versions.
  if (!forced) {
    const [last, previous] = v.db.prepare(`SELECT id,digest,createdAt FROM history
      WHERE docId=? AND name IS NULL AND important=0 ORDER BY createdAt DESC,rowid DESC LIMIT 2`).all(docId)
    if (last?.digest === digest) return
    if (previous && Number(last.createdAt) - Number(previous.createdAt) < interval) {
      v.db.prepare('DELETE FROM history WHERE id=?').run(last.id)
    }
  }
  insert(v, docId, rev, digest, at, assets, forced ? '同步回写前' : null)
}

export function historyList(v: Vault, docId: string): DataOf<'history.list'> {
  v.entry(docId)
  expire(v)
  const rows = v.db.prepare('SELECT id,rev,createdAt,name,important FROM history WHERE docId=? ORDER BY rev DESC,createdAt DESC,rowid DESC')
    .all(docId) as { id: string; rev: number; createdAt: number; name: string | null; important: number }[]
  return { items: rows.map(row => ({ ...row, important: Boolean(row.important) })) }
}
export function historyRead(v: Vault, docId: string, id: string) {
  const kind = v.entry(docId).kind
  const digest = v.db.prepare('SELECT digest FROM history WHERE docId=? AND id=?').get(docId, id)?.digest
  if (typeof digest !== 'string') fail('NOT_FOUND')
  const bytes = object(v, digest)
  return { content: kind === 'docx' ? bytes.toString('base64') : decode(bytes).content }
}

export function restoreContent(v: Vault, docId: string, id: string, content: string, target: string) {
  if (historyRead(v, docId, id).content !== content) fail('CONFLICT')
  if (v.entry(docId).kind !== 'md') return content
  const rows = v.db.prepare('SELECT path,digest FROM history_assets WHERE historyId=?').all(id) as Image[]
  const saved = new Map(rows.map(row => [row.path, row.digest]))
  const restored = new Map<string, string>()
  const parts = []
  let cursor = 0
  for (const { path, start, end } of imageReferences(content)) {
    const digest = saved.get(path)
    if (!digest) continue
    if (!restored.has(path)) restored.set(path, restoreImage(target, path, object(v, digest)))
    parts.push(content.slice(cursor, start), restored.get(path)!)
    cursor = end
  }
  return parts.join('') + content.slice(cursor)
}

type Edit = RequestOf<'history.create'> | RequestOf<'history.mark'>
export function editHistory(v: Vault, req: Edit): DataOf<'history.create'> | DataOf<'history.mark'> {
  const { docId, opId, name, important } = req
  const fingerprint = hash(JSON.stringify(['history', docId, 'id' in req ? req.id : req.baseRev, name, important]))
  const prior = v.db.prepare('SELECT fingerprint,receipt FROM journal WHERE opId=?').get(opId)
  if (prior) {
    if (prior.fingerprint !== fingerprint) fail('OP_MISMATCH')
    return JSON.parse(String(prior.receipt))
  }
  const entry = v.entry(docId)
  if (entry.kind === 'folder' || entry.kind === 'map' || (name !== undefined && !name.trim())) fail('INVALID_REQUEST')
  return v.transaction(() => {
    let result
    if ('id' in req) {
      const changed = v.db.prepare('UPDATE history SET name=coalesce(?,name),important=? WHERE id=? AND docId=?')
        .run(name?.trim() ?? null, Number(important), req.id, docId)
      if (!changed.changes) fail('NOT_FOUND')
      result = { done: true }
    } else {
      const path = v.pathFor(docId)
      const disk = readBytes(path)
      const row = v.db.prepare('SELECT * FROM entries WHERE id=?').get(docId)!
      if (entry.rev !== req.baseRev || row.diskId !== disk.diskId ||
        (row.digest ? row.digest !== disk.digest : row.modifiedAt !== disk.time)) fail('CONFLICT')
      const assets = capture(v, path, entry.kind, disk)
      result = insert(v, docId, entry.rev, disk.digest, Date.now(), assets, req.name.trim(), req.important)
    }
    v.db.prepare("INSERT INTO journal(opId,fingerprint,state,receipt) VALUES(?,?,'committed',?)")
      .run(opId, fingerprint, JSON.stringify(result))
    v.bump()
    return result
  })
}
