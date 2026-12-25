import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { zipSync } from 'fflate'
import { z } from 'zod'
import { createBackup, outsideVault, restoreBackup, snapshotSchema, verifyBackup, type Snapshot } from './backup'
import { fail, hash, identity, readBytes, safeName, syncDirectory, validateDirectory, writeNew } from './files'

const max = 512 * 1024 * 1024
const idPattern = /^[a-f0-9]{64}$/
const active = new Set<string>()
export type Point = {
  id: string; vaultId: string; createdAt: number; bytes: number; count: number; complete: boolean
}
// A restored vault keeps its logical vaultId. Its physical root has a separate
// retention lineage. Legacy points without an instanceId are never auto-pruned.
const pointSchema = snapshotSchema.extend({ instanceId: z.string().regex(idPattern).optional() })
type StoredSnapshot = z.infer<typeof pointSchema>
type Stored = { info: Point; snapshot: StoredSnapshot }

function repositoryPath(directory: string, create = false) {
  const path = validateDirectory(directory)
  outsideVault(path)
  const base = join(path, '.coolnote-points')
  for (const folder of [base, join(base, 'points'), join(base, 'objects')]) {
    if (!existsSync(folder)) {
      if (!create) fail('NOT_FOUND')
      mkdirSync(folder, { mode: 0o700 })
    }
    validateDirectory(folder)
  }
  return base
}
function readPoint(base: string, id: string) {
  if (!idPattern.test(id)) fail('INVALID_REQUEST')
  const data = readBytes(join(base, 'points', id), 32 * 1024 * 1024)
  if (data.digest !== id) fail('INVALID_FORMAT')
  let snapshot: StoredSnapshot
  try { snapshot = pointSchema.parse(JSON.parse(data.bytes.toString())) }
  catch { fail('INVALID_FORMAT') }
  if (snapshot.files.reduce((n, f) => n + f.size, data.bytes.length) > max) fail('INVALID_FORMAT')
  return snapshot
}
function objectBytes(base: string, item: Snapshot['files'][number]) {
  const path = join(base, 'objects', item.sha256)
  if (!existsSync(path)) fail('INVALID_FORMAT')
  const data = readBytes(path, item.size)
  if (data.digest !== item.sha256 || data.bytes.length !== item.size) fail('INVALID_FORMAT')
  return data.bytes
}
function pointInfo(id: string, snapshot: Snapshot, complete: boolean): Point {
  return { id, vaultId: snapshot.vaultId, createdAt: snapshot.createdAt, count: snapshot.files.length,
    bytes: snapshot.files.reduce((n, f) => n + f.size, 0), complete }
}
function inventory(base: string): Stored[] {
  const checked = new Map<string, number>()
  const points: Stored[] = []
  for (const id of readdirSync(join(base, 'points'))) {
    if (!idPattern.test(id)) continue
    const snapshot = readPoint(base, id)
    const complete = snapshot.files.every(item => {
      if (!checked.has(item.sha256)) {
        try { checked.set(item.sha256, objectBytes(base, item).length) }
        catch { checked.set(item.sha256, -1) }
      }
      return checked.get(item.sha256) === item.size
    })
    points.push({ info: pointInfo(id, snapshot, complete), snapshot })
  }
  return points.sort((a,b) => b.info.createdAt - a.info.createdAt)
}
export function listPoints(repository: string): Point[] {
  validateDirectory(repository)
  outsideVault(repository)
  if (!existsSync(join(repository, '.coolnote-points'))) return []
  return inventory(repositoryPath(repository)).map(point => point.info)
}
function sameContent(a: Snapshot, b: Snapshot) {
  const summary = (s: Snapshot) => JSON.stringify([s.includeTrash, [...s.directories].sort(),
    s.files.map(f => [f.path, f.sha256]).sort(([a], [b]) => a.localeCompare(b))])
  return a.vaultId === b.vaultId && summary(a) === summary(b)
}

/** Keep recent manual points plus the newest point in each retained UTC day, week and month. */
export function retained(points: Point[]) {
  const keep = new Set<string>()
  const days = new Set<number>(), weeks = new Set<number>(), months = new Set<number>()
  function select(set: Set<number>, key: number, limit: number, id: string) {
    if (set.size < limit && !set.has(key)) { set.add(key); keep.add(id) }
  }
  const ordered = [...points].sort((a,b) => b.createdAt - a.createdAt)
  for (const [index, point] of ordered.entries()) {
    if (index < 7) keep.add(point.id)
    const time = new Date(point.createdAt)
    const day = Math.floor(point.createdAt / 86_400_000)
    select(days, day, 7, point.id)
    select(weeks, Math.floor((day + 3) / 7), 4, point.id)
    select(months, time.getUTCFullYear() * 12 + time.getUTCMonth(), 6, point.id)
  }
  return keep
}

function prune(base: string, instanceId: string) {
  const points = inventory(base)
  if (points.some(p => !p.info.complete)) return
  const keep = retained(points.filter(p => p.snapshot.instanceId === instanceId).map(p => p.info))
  const expired = points.filter(p => p.snapshot.instanceId === instanceId && !keep.has(p.info.id))
  const live = new Set(points.filter(p => !expired.includes(p)).flatMap(p => p.snapshot.files.map(f => f.sha256)))
  for (const p of expired) unlinkSync(join(base, 'points', p.info.id))
  syncDirectory(join(base, 'points'))
  const stale = new Set(expired.flatMap(p => p.snapshot.files.map(f => f.sha256)))
  for (const id of stale) if (!live.has(id)) unlinkSync(join(base, 'objects', id))
  syncDirectory(join(base, 'objects'))
}
function publish(work: string, dest: string, bytes: Buffer) {
  const staged = join(work, 'next')
  writeNew(staged, bytes)
  linkSync(staged, dest)
  unlinkSync(staged)
  syncDirectory(dirname(dest))
}
export async function createPoint(root: string, repository: string, includeTrash = false): Promise<Point & { created: boolean }> {
  const base = repositoryPath(repository, true)
  if (active.has(base)) fail('BUSY')
  const work = mkdtempSync(join(base, '.writing-'))
  active.add(base)
  try {
    const source = identity(root)
    const temp = join(work, 'whole.coolbackup')
    await createBackup(root, temp, includeTrash)
    const { meta, files } = verifyBackup(readBytes(temp, max).bytes)
    if (identity(root) !== source) fail('CONFLICT')
    const instanceId = hash(meta.vaultId + ':' + source)
    const latest = inventory(base).find(p => p.snapshot.instanceId === instanceId)
    if (latest?.info.complete && sameContent(meta, latest.snapshot)) return { ...latest.info, created: false }
    for (const item of meta.files) {
      const dest = join(base, 'objects', item.sha256)
      if (!existsSync(dest)) publish(work, dest, files.get(item.path)!)
      objectBytes(base, item)
    }
    const bytes = Buffer.from(JSON.stringify({ ...meta, instanceId }))
    const id = hash(bytes)
    publish(work, join(base, 'points', id), bytes)
    readPoint(base, id)
    // No cleanup during a concurrent writer or an interrupted backup.
    if (readdirSync(base).filter(n => n.startsWith('.writing-')).length === 1) prune(base, instanceId)
    return { ...pointInfo(id, meta, true), created: true }
  } finally {
    active.delete(base)
    rmSync(work, { recursive: true, force: true })
  }
}

export function exportPoint(repository: string, pointId: string, target: string) {
  const base = repositoryPath(repository)
  const { instanceId: _instanceId, ...point } = readPoint(base, pointId)
  const parent = realpathSync.native(dirname(target))
  outsideVault(parent)
  const dest = join(parent, safeName(basename(target)))
  if (lstatSync(dest, { throwIfNoEntry: false })) fail('NAME_EXISTS')
  const files: Record<string, Uint8Array> = Object.create(null)
  for (const item of point.files) files[item.path] = objectBytes(base, item)
  files['manifest.json'] = Buffer.from(JSON.stringify(point))
  const bytes = Buffer.from(zipSync(files, { level: 1 }))
  if (bytes.length > max) fail('INVALID_FORMAT')
  verifyBackup(bytes)
  const work = mkdtempSync(join(parent, '.cn-export-'))
  try { publish(work, dest, bytes) }
  finally { rmSync(work, { recursive: true, force: true }) }
  return { count: point.files.length, bytes: bytes.length }
}
export function restorePoint(repository: string, pointId: string, emptyRoot: string) {
  validateDirectory(emptyRoot)
  outsideVault(emptyRoot)
  if (readdirSync(emptyRoot).length) fail('NAME_EXISTS')
  const work = mkdtempSync(join(dirname(emptyRoot), '.cn-point-'))
  try {
    const full = join(work, 'recovery.coolbackup')
    exportPoint(repository, pointId, full)
    return restoreBackup(full, emptyRoot)
  } finally { rmSync(work, { recursive: true, force: true }) }
}
