import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Entry } from '@cool-note/contracts'
import type { Vault } from './vault'
import { fail, hash, identity, readBytes, safeName, syncDirectory, validateDirectory } from './files'
import { carryImages } from './attachments'
import { nativeRename } from './native'
import { decode } from './text'

type Action = 'move' | 'trash' | 'restore'
type Params = { opId: string; id: string; baseRev?: number; parentId?: string; name?: string }
type Saved = { id: string; parentId: string; kind: Entry['kind']; name: string; rev: number; diskId: string; state: string }
type Plan = { action: Action; original: Saved; parentId: string; name: string; oldPath: string }

function trashPath(v: Vault, id: string) {
  if (!/^[\w-]{1,160}$/.test(id)) fail('INVALID_FORMAT')
  const dir = join(v.meta, 'trash')
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 })
  return join(validateDirectory(dir), id)
}

function checkedParent(v: Vault, id: string) {
  if (v.entry(id).kind !== 'folder') fail('UNSAFE_PATH')
  return v.pathFor(id)
}
function paths(v: Vault, plan: Plan) {
  const { action, original, parentId, name } = plan
  const from = action === 'restore' ? trashPath(v, original.id)
    : join(checkedParent(v, original.parentId), safeName(original.name))
  const to = action === 'trash' ? trashPath(v, original.id) : join(checkedParent(v, parentId), safeName(name))
  return { from, to }
}
export function setupTree(v: Vault) {
  v.db.exec(`CREATE TABLE IF NOT EXISTS trash(id TEXT PRIMARY KEY REFERENCES entries(id), path TEXT NOT NULL, deletedAt INTEGER NOT NULL)`)
  for (const row of v.db.prepare("SELECT opId,intent FROM journal WHERE state='moving'").all()) {
    const plan: Plan = JSON.parse(String(row.intent))
    const opId = String(row.opId)
    try {
      const { from, to } = paths(v, plan)
      if (!existsSync(from) && existsSync(to) && identity(to) === plan.original.diskId) {
        commit(v, plan, opId)
        continue
      }
    } catch {
      // An external move or a now-missing parent is a conflict for just this operation.
    }
    v.db.prepare("UPDATE journal SET state='conflict' WHERE opId=?").run(opId)
  }
}
export function changeTree(v: Vault, action: Action, req: Params) {
  const { id, opId, baseRev } = req
  const fingerprint = hash(JSON.stringify([action, id, baseRev, req.name, req.parentId]))
  const prior = v.db.prepare('SELECT fingerprint,receipt FROM journal WHERE opId=?').get(opId)
  if (prior) {
    if (prior.fingerprint !== fingerprint) fail('OP_MISMATCH')
    if (!prior.receipt) fail('CONFLICT')
    return JSON.parse(String(prior.receipt))
  }
  const original = v.db.prepare('SELECT * FROM entries WHERE id=?').get(id) as Saved | undefined
  if (!original || original.id === v.rootId || original.state !== (action === 'restore' ? 'trash' : 'live')) fail('NOT_FOUND')
  if (action !== 'restore' && original.rev !== baseRev) fail('CONFLICT')
  const parentId = req.parentId ?? original.parentId
  const name = safeName((req.name ?? original.name).trim())
  if (name.startsWith('.') || (original.kind !== 'folder' && original.kind !== 'map'
      && !name.toLowerCase().endsWith('.' + original.kind))) fail('UNSAFE_PATH')
  if (action !== 'trash') {
    checkedParent(v, parentId)
    const descendants = v.db.prepare(`WITH RECURSIVE sub(id) AS (
      SELECT ? UNION SELECT e.id FROM entries e JOIN sub s ON e.parentId=s.id)
      SELECT id FROM sub WHERE id=?`).get(id, parentId)
    if (descendants) fail('UNSAFE_PATH')
    if (v.db.prepare("SELECT id FROM entries WHERE parentId=? AND nameKey=? AND state='live' AND id<>?")
      .get(parentId, v.nameKey(name), id)) fail('NAME_EXISTS')
  }
  const plan: Plan = { action, original, name, parentId, oldPath: action === 'restore' ? '' : v.entry(id).path }
  const logical = original.kind === 'map'
  let caseOnly = false
  if (!logical) {
    const { from, to } = paths(v, plan)
    if (identity(from) !== original.diskId) fail('CONFLICT')
    if (from !== to && lstatSync(to, { throwIfNoEntry: false })) {
      caseOnly = dirname(from) === dirname(to) && v.nameKey(basename(from)) === v.nameKey(basename(to))
        && identity(to) === original.diskId && !readdirSync(dirname(to)).includes(basename(to))
      if (!caseOnly) fail('NAME_EXISTS')
    }
    if (action !== 'trash' && original.kind === 'md' && original.parentId !== parentId) {
      const oldParent = v.db.prepare("SELECT id FROM entries WHERE id=? AND state='live'").get(original.parentId)
      if (oldParent) carryImages(checkedParent(v, original.parentId), dirname(to), decode(readBytes(from).bytes).content)
    }
  }
  v.db.prepare("INSERT INTO journal(opId,fingerprint,state,intent) VALUES(?,?,'moving',?)")
    .run(opId, fingerprint, JSON.stringify(plan))
  if (!logical) {
    let moved = false
    try {
      const { from, to } = paths(v, plan)
      if (from !== to) {
        if (identity(from) !== original.diskId) fail('CONFLICT')
        if (caseOnly) {
          if (identity(to) !== original.diskId || readdirSync(dirname(to)).includes(basename(to))) fail('NAME_EXISTS')
          renameSync(from, to)
        } else if (nativeRename('n', from, to)) {
          // Exclusive move completed by the volume, including directories.
        } else if (original.kind === 'folder') {
          // Reserve a previously absent directory. A competing mkdir must win exclusively.
          mkdirSync(to, { mode: 0o700 })
          const reservation = identity(to)
          try { renameSync(from, to) }
          catch (error) {
            if (existsSync(to) && identity(to) === reservation && !readdirSync(to).length) rmdirSync(to)
            throw error
          }
        } else {
          linkSync(from, to)
          if (identity(to) !== original.diskId || identity(from) !== original.diskId) fail('CONFLICT')
          unlinkSync(from)
        }
        moved = true
        syncDirectory(dirname(to))
        syncDirectory(dirname(from))
        if (identity(to) !== original.diskId) fail('CONFLICT')
      }
    } catch (error) {
      if (!moved) v.db.prepare("UPDATE journal SET state='conflict' WHERE opId=?").run(opId)
      throw error
    }
  }
  return commit(v, plan, opId)
}

function commit(v: Vault, plan: Plan, opId: string) {
  const { original, name, parentId, action } = plan
  const id = original.id
  return v.transaction(() => {
    if (action === 'trash') {
      v.db.prepare("UPDATE entries SET state='trash',rev=rev+1 WHERE id=?").run(id)
      v.db.prepare(`WITH RECURSIVE children(id) AS (SELECT id FROM entries WHERE parentId=? AND state='live'
        UNION SELECT e.id FROM entries e JOIN children c ON e.parentId=c.id WHERE e.state='live')
        UPDATE entries SET state=? WHERE id IN children`).run(id, 'trash:' + id)
      v.db.prepare('INSERT INTO trash VALUES (?,?,?)').run(id, plan.oldPath, Date.now())
    } else {
      v.db.prepare("UPDATE entries SET parentId=?,name=?,nameKey=?,rev=rev+1,state='live' WHERE id=?")
        .run(parentId, name, v.nameKey(name), id)
      if (action === 'restore') {
        v.db.prepare("UPDATE entries SET state='live' WHERE state=?").run('trash:' + id)
        v.db.prepare('DELETE FROM trash WHERE id=?').run(id)
      }
    }
    v.db.prepare('UPDATE entries SET rev=rev+1 WHERE id IN (?,?)').run(original.parentId, parentId)
    const result = action === 'trash' ? { id } : { entry: v.entry(id) }
    v.bump()
    v.db.prepare("UPDATE journal SET state='committed',intent=NULL,receipt=? WHERE opId=?").run(JSON.stringify(result), opId)
    return result
  })
}

export function trashList(v: Vault) {
  return { items: v.db.prepare(`SELECT e.id,parentId,name,kind,rev,t.path FROM entries e JOIN trash t ON e.id=t.id
    WHERE e.state='trash' ORDER BY t.deletedAt DESC`).all() as unknown as Entry[] }
}

export function historyList(v: Vault, docId: string) {
  v.entry(docId)
  return { items: v.db.prepare('SELECT id,rev,createdAt,name FROM history WHERE docId=? ORDER BY rev DESC,createdAt DESC')
    .all(docId) as { id: string; rev: number; createdAt: number; name: string | null }[] }
}
export function historyRead(v: Vault, docId: string, id: string) {
  const kind = v.entry(docId).kind
  const digest = v.db.prepare('SELECT digest FROM history WHERE docId=? AND id=?').get(docId, id)?.digest
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) fail('NOT_FOUND')
  const disk = readBytes(join(v.meta, digest + '.history'))
  if (digest !== disk.digest) fail('INVALID_FORMAT')
  return { content: kind === 'docx' ? disk.bytes.toString('base64') : decode(disk.bytes).content }
}
