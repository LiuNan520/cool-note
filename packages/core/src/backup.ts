import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync,
  renameSync, rmSync, statfsSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { zipSync } from 'fflate'
import { z } from 'zod'
import { readArchive } from './archive'
import { openCatalog, transaction } from './database'
import { fail, hash, identity, key, prepareRoot, readBytes, regular, safeName, syncDirectory, validateDirectory, writeNew } from './files'

const limit = 512 * 1024 * 1024
const maxFiles = 50_000
const note = /\.(md|docx|txt)$/i
const image = /\.(png|jpeg|jpg|gif|webp|bmp)$/i
const digest = /^[0-9a-f]{64}$/
const file = z.object({ path: z.string().min(1).max(2048), size: z.number().int().nonnegative().max(limit),
  sha256: z.string().regex(digest) }).strict()
export const snapshotSchema = z.object({
  version: z.literal(1), type: z.literal('full'), packageId: z.string().uuid(),
  vaultId: z.string().uuid(), createdAt: z.number().int().positive(), includeTrash: z.boolean(),
  directories: z.array(z.string().min(1).max(2048)).max(maxFiles), files: z.array(file).max(maxFiles),
  excluded: z.array(z.string().max(2048)).max(maxFiles),
}).strict()
export type Snapshot = z.infer<typeof snapshotSchema>
type Member = { id: string; parentId: string | null; kind: string; name: string; diskId: string; state: string; digest: string | null }

export function outsideVault(path: string) {
  for (let dir = path; dirname(dir) !== dir; dir = dirname(dir)) {
    if (key(basename(dir)) === '.coolnote' || lstatSync(join(dir, '.coolnote'), { throwIfNoEntry: false })) fail('UNSAFE_PATH')
  }
}
function checkSpace(parent: string, required: number) {
  const fs = statfsSync(parent, { bigint: true })
  if (fs.bavail * fs.bsize < BigInt(required)) fail('NO_SPACE')
}

function historyObjects(db: DatabaseSync) {
  const assets = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='history_assets'").get()
  return db.prepare('SELECT DISTINCT digest FROM history' + (assets ? ' UNION SELECT digest FROM history_assets' : ''))
}
function filterSnapshot(path: string, includeTrash: boolean) {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON')
    if (db.prepare("SELECT opId FROM journal WHERE state IN ('prepared','moving') LIMIT 1").get()) fail('BUSY')
    transaction(db, () => {
      db.exec('DELETE FROM journal')
      if (!includeTrash) {
        const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name))
        db.exec("CREATE TEMP TABLE excluded AS SELECT id FROM entries WHERE state='trash' OR state LIKE 'trash:%'")
        for (const [table, id] of [['map_links','mapId'],['map_versions','mapId'],['sync_owners','mapId'],
          ['maps','id'],['collections','id'],['trash','id'],['history','docId']]) {
          if (tables.has(table)) db.exec('DELETE FROM ' + table + ' WHERE ' + id + ' IN excluded')
        }
        db.exec('DELETE FROM entries WHERE id IN excluded')
      }
    })
    db.exec('VACUUM')
    return new Set(historyObjects(db).all().map(r => String(r.digest)))
  } finally { db.close() }
}

function mapPath(path: string, includeTrash: boolean, directory = false) {
  const [category, ...parts] = path.split('/')
  if (!parts.length || parts.length > 96 || parts.some(n => !n || n.startsWith('.'))) fail('UNSAFE_PATH')
  parts.forEach(safeName)
  const value = parts.join('/')
  if (category === 'notes' && (directory || note.test(value))) return value
  if (category === 'objects' && parts[0] === 'assets' && parts.length > 1 &&
    (image.test(value) || parts.slice(1).includes('assets'))) return parts.slice(1).join('/')
  if (category === 'objects' && parts.length === 2 && parts[0] === 'history' && digest.test(parts[1])) {
    return '.coolnote/' + parts[1] + '.history'
  }
  if (category === 'metadata' && (value === 'manifest.json' || value === 'vault.sqlite' ||
    (includeTrash && parts[0] === 'trash' && parts.length > 1))) return '.coolnote/' + value
  fail('UNSAFE_PATH')
}
export function verifyBackup(bytes: Buffer) {
  const files = readArchive(bytes, limit, limit, maxFiles + 1)
  const manifest = files.get('manifest.json')
  if (!manifest || manifest.length > 32 * 1024 * 1024) fail('INVALID_FORMAT')
  let meta: Snapshot
  try { meta = snapshotSchema.parse(JSON.parse(manifest.toString())) } catch { fail('INVALID_FORMAT') }
  files.delete('manifest.json')
  if (!files.has('metadata/manifest.json') || !files.has('metadata/vault.sqlite') || files.size !== meta.files.length) fail('INVALID_FORMAT')
  const used = new Set<string>()
  for (const dir of meta.directories) {
    if (!dir.startsWith('notes/') && !dir.startsWith('metadata/trash/')) fail('UNSAFE_PATH')
    const path = key(mapPath(dir, meta.includeTrash, true))
    if (used.has(path)) fail('INVALID_FORMAT')
    used.add(path)
  }
  for (const item of meta.files) {
    const path = key(mapPath(item.path, meta.includeTrash))
    if (used.has(path)) fail('INVALID_FORMAT')
    used.add(path)
    const data = files.get(item.path)
    if (!data || data.length !== item.size || hash(data) !== item.sha256) fail('INVALID_FORMAT')
  }
  return { meta, files }
}

function validateMembers(db: DatabaseSync, root: string, rootId: string, restore: boolean) {
  if (db.prepare("SELECT name FROM sqlite_master WHERE type IN ('trigger','view') LIMIT 1").get()) fail('INVALID_FORMAT')
  const all = db.prepare("SELECT * FROM entries WHERE state<>'missing'").all() as Member[]
  const rows = new Map(all.map(row => [row.id, row]))
  const rootEntry = rows.get(rootId)
  if (rootEntry?.kind !== 'folder' || rootEntry.parentId !== null) fail('INVALID_FORMAT')
  const update = db.prepare('UPDATE entries SET diskId=?,modifiedAt=? WHERE id=?')
  for (const row of all) {
    if (row.id === rootId) continue
    const path: string[] = []
    let item = row
    while (item.id !== rootId) {
      if (path.length > 96 || !item.parentId) fail('INVALID_FORMAT')
      if (item.state === 'trash') {
        path.unshift('.coolnote', 'trash', safeName(item.id))
        break
      }
      path.unshift(safeName(item.name))
      const parent = rows.get(item.parentId)
      if (!parent || parent.kind !== 'folder') fail('INVALID_FORMAT')
      item = parent
    }
    if (row.kind === 'map') continue
    const target = join(root, ...path)
    if (!existsSync(target)) fail('CONFLICT')
    const stat = lstatSync(target)
    if (row.kind === 'folder' ? !stat.isDirectory() : !stat.isFile()) fail('INVALID_FORMAT')
    const actual = identity(target)
    if (!restore && actual !== row.diskId) fail('CONFLICT')
    if (row.kind !== 'folder' && row.digest && readBytes(target, limit).digest !== row.digest) fail('CONFLICT')
    if (restore) update.run(actual, stat.mtimeMs, row.id)
  }
  if (db.prepare("SELECT name FROM sqlite_master WHERE name='maps'").get()) {
    for (const value of db.prepare('SELECT * FROM maps').iterate()) {
      if (hash(String(value.body)) !== value.digest) fail('INVALID_FORMAT')
    }
  }
  for (const value of historyObjects(db).iterate()) {
    const name = String(value.digest)
    if (!digest.test(name) || readBytes(join(root, '.coolnote', name + '.history')).digest !== name) fail('INVALID_FORMAT')
  }
}

function marker(path: string) {
  const s = lstatSync(path, { bigint: true })
  return [s.dev,s.ino,s.size,s.ctimeNs].join(':')
}

export async function createBackup(root: string, target: string, includeTrash: boolean) {
  validateDirectory(root)
  const parent = realpathSync.native(dirname(resolve(target)))
  outsideVault(parent)
  const destination = join(parent, safeName(basename(target)))
  if (lstatSync(destination, { throwIfNoEntry: false })) fail('NAME_EXISTS')
  const dbPath = join(root, '.coolnote', 'vault.sqlite')
  validateDirectory(join(root, '.coolnote'))
  if (regular(dbPath).size > limit) fail('INVALID_FORMAT')
  const { manifest } = prepareRoot(root, 'open')
  const temp = mkdtempSync(join(parent, '.coolnote-backup-'))
  const snapshot = join(temp, 'vault.sqlite')
  const packed = join(temp, 'archive')
  let source: DatabaseSync | undefined
  try {
    source = new DatabaseSync(dbPath, { readOnly: true })
    source.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000')
    const initial = source.prepare('PRAGMA data_version').get()?.data_version
    const sourceId = identity(dbPath)
    await backup(source, snapshot)
    const history = filterSnapshot(snapshot, includeTrash)
    const db = openCatalog(snapshot, manifest, false)
    try { validateMembers(db, root, manifest.rootId, false) } finally { db.close() }
    const meta: Snapshot = { version: 1, type: 'full', packageId: randomUUID(), vaultId: manifest.vaultId,
      createdAt: Date.now(), includeTrash, files: [], directories: [], excluded: [] }
    const entries: Record<string, Uint8Array> = Object.create(null)
    const markers = new Map<string,string>()
    let size = 0
    function add(path: string, name: string) {
      mapPath(name, includeTrash)
      markers.set(path, marker(path))
      const { bytes, digest } = readBytes(path, limit - size)
      size += bytes.length
      if (meta.files.length >= maxFiles) fail('INVALID_FORMAT')
      meta.files.push({ path: name, size: bytes.length, sha256: digest })
      entries[name] = bytes
    }
    add(snapshot, 'metadata/vault.sqlite')
    add(join(root, '.coolnote', 'manifest.json'), 'metadata/manifest.json')
    for (const value of history) {
      if (!digest.test(value)) fail('INVALID_FORMAT')
      add(join(root, '.coolnote', value + '.history'), 'objects/history/' + value)
    }
    function visit(dir: string, trash = false, depth = 0) {
      if (depth > 96 || meta.directories.length > maxFiles) fail('INVALID_FORMAT')
      validateDirectory(dir)
      markers.set(dir, marker(dir))
      for (const item of readdirSync(dir, { withFileTypes: true })) {
        const file = join(dir, item.name)
        const relpath = relative(root, file)
        if (relpath === '.coolnote') continue
        if (key(item.name) === '.coolnote' || item.isSymbolicLink()) fail('UNSAFE_PATH')
        if (item.name.startsWith('.') || item.name.startsWith('~$')) continue
        const archive = trash ? 'metadata/' + relative(join(root, '.coolnote'), file) : 'notes/' + relpath
        if (item.isDirectory()) {
          meta.directories.push(archive)
          visit(file, trash, depth + 1)
        } else if (item.isFile() && (trash || note.test(item.name))) add(file, archive)
        else if (item.isFile() && (image.test(item.name) || relpath.split('/').includes('assets'))) add(file, 'objects/assets/' + relpath)
        else meta.excluded.push(relpath)
      }
    }
    visit(root)
    const trash = join(root, '.coolnote', 'trash')
    if (includeTrash && existsSync(trash)) visit(trash, true)
    entries['manifest.json'] = Buffer.from(JSON.stringify(meta))
    if (size + entries['manifest.json'].length > limit) fail('INVALID_FORMAT')
    checkSpace(parent, size + entries['manifest.json'].length + 4096)
    const packedBytes = Buffer.from(zipSync(entries, { level: 1 }))
    if (packedBytes.length > limit) fail('INVALID_FORMAT')
    writeNew(packed, packedBytes)
    verifyBackup(readBytes(packed, limit).bytes)
    if (sourceId !== identity(dbPath) || source.prepare('PRAGMA data_version').get()?.data_version !== initial) fail('CONFLICT')
    for (const [path, expected] of markers) if (marker(path) !== expected) fail('CONFLICT')
    linkSync(packed, destination)
    syncDirectory(parent)
    return { count: meta.files.length, bytes: packedBytes.length }
  } finally {
    source?.close()
    rmSync(temp, { recursive: true, force: true })
  }
}

export function restoreBackup(source: string, emptyRoot: string) {
  validateDirectory(emptyRoot)
  if (readdirSync(emptyRoot).length) fail('NAME_EXISTS')
  outsideVault(emptyRoot)
  const targetId = identity(emptyRoot)
  const { files, meta } = verifyBackup(readBytes(source, limit).bytes)
  checkSpace(emptyRoot, meta.files.reduce((sum, row) => sum + row.size, 0) + 65536)
  const parent = dirname(emptyRoot)
  const stage = mkdtempSync(join(parent, '.cn-restore-'))
  let committed = false
  try {
    for (const dir of meta.directories) mkdirSync(join(stage, mapPath(dir, meta.includeTrash, true)), { recursive: true, mode: 0o700 })
    for (const item of meta.files) {
      const path = join(stage, mapPath(item.path, meta.includeTrash))
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeNew(path, files.get(item.path)!)
      if (readBytes(path, limit).digest !== item.sha256) fail('INVALID_FORMAT')
    }
    const { manifest, dbPath } = prepareRoot(stage, 'open')
    if (manifest.vaultId !== meta.vaultId) fail('INVALID_FORMAT')
    const db = openCatalog(dbPath, manifest, false)
    try {
      if (db.prepare('SELECT opId FROM journal LIMIT 1').get()) fail('INVALID_FORMAT')
      transaction(db, () => validateMembers(db, stage, manifest.rootId, true))
    } finally { db.close() }
    if (identity(emptyRoot) !== targetId || readdirSync(emptyRoot).length) fail('CONFLICT')
    renameSync(stage, emptyRoot)
    committed = true
    syncDirectory(parent)
    return { count: meta.files.length }
  } finally {
    if (!committed) rmSync(stage, { recursive: true, force: true })
  }
}
