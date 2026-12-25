import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, realpathSync, writeFileSync, fchmodSync,
} from 'node:fs'
import { basename, dirname, join, parse } from 'node:path'
import type { ErrorCode } from '@cool-note/contracts'

export class VaultError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code)
  }
}
export function fail(code: ErrorCode): never {
  throw new VaultError(code)
}
export function errorCode(error: unknown): ErrorCode {
  if (error instanceof VaultError) return error.code
  const e = error as NodeJS.ErrnoException & { errcode?: number }
  switch (e?.code) {
    case 'ENOSPC': case 'EDQUOT': return 'NO_SPACE'
    case 'EACCES': case 'EPERM': return 'PERMISSION_DENIED'
    case 'ENOENT': case 'ENOTDIR': case 'ENODEV': case 'ESTALE': return 'OFFLINE'
    case 'EROFS': return 'READ_ONLY'
    case 'ELOOP': return 'UNSAFE_PATH'
    case 'EISDIR': case 'EEXIST': return 'NAME_EXISTS'
    case 'ERR_SQLITE_ERROR':
      switch ((e.errcode ?? 0) & 0xff) {
        case 8: return 'READ_ONLY'
        case 13: return 'NO_SPACE'
        case 11: case 26: return 'INVALID_FORMAT'
      }
  }
  return 'IO_ERROR'
}
export function hash(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex')
}
export const key = (name: string) => name.normalize('NFC').toLowerCase()
export const isInternal = (name: string) => key(name) === '.coolnote' || name.startsWith('.coolnote-')

export function safeName(name: string) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || isInternal(name)
    || /[\x00-\x1f\x7f/\\:]/.test(name) || Buffer.byteLength(name) > 255
    || Buffer.from(name).toString() !== name) fail('UNSAFE_PATH')
  return name
}
export function identity(path: string) {
  const s = lstatSync(path, { bigint: true })
  if (s.isSymbolicLink() || !(s.isDirectory() || s.isFile())) fail('UNSAFE_PATH')
  return s.dev + ':' + s.ino + ':' + s.birthtimeNs
}
export function regular(path: string) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) fail('UNSAFE_PATH')
  return stat
}
export function syncDirectory(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}
export function writeNew(path: string, bytes: Buffer | string, mode = 0o600) {
  const fd = openSync(path, 'wx', mode)
  try {
    writeFileSync(fd, bytes)
    fchmodSync(fd, mode & 0o777)
    fsyncSync(fd)
  } finally { closeSync(fd) }
  syncDirectory(dirname(path))
}
export function readBytes(path: string, maxSize = 64 * 1024 * 1024) {
  const stat = regular(path)
  if (stat.size > maxSize) fail('INVALID_FORMAT')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const before = fstatSync(fd, { bigint: true })
    if (before.size > maxSize || !before.isFile() || before.nlink !== 1n) fail('UNSAFE_PATH')
    const bytes = readFileSync(fd)
    const after = fstatSync(fd, { bigint: true })
    if (after.ctimeNs !== before.ctimeNs || after.size !== before.size) fail('CONFLICT')
    const diskId = before.dev + ':' + before.ino + ':' + before.birthtimeNs
    if (diskId !== identity(path)) fail('CONFLICT')
    return { bytes, digest: hash(bytes), diskId, mode: stat.mode & 0o777, time: stat.mtimeMs }
  } finally { closeSync(fd) }
}

export function validateDirectory(path: string) {
  if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== path) fail('UNSAFE_PATH')
  return path
}

function rejectNestedLibrary(root: string) {
  for (let p = dirname(root); p !== dirname(p); p = dirname(p)) {
    if (isInternal(basename(p)) || existsSync(join(p, '.coolnote'))) fail('UNSAFE_PATH')
  }
  const pending = [root]
  while (pending.length) {
    const path = pending.pop()!
    for (const item of readdirSync(path, { withFileTypes: true })) {
      if (key(item.name) === '.coolnote') fail('UNSAFE_PATH')
      if (item.isDirectory()) pending.push(join(path, item.name))
    }
  }
}

export interface Manifest {
  vaultId: string
  rootId: string
  name: string
  formatVersion: 1
  createdAt: number
}
export function prepareRoot(root: string, mode: 'create' | 'open', name?: string, expectedId?: string) {
  if (root === parse(root).root || isInternal(basename(root))) fail('UNSAFE_PATH')
  validateDirectory(root)
  const meta = join(root, '.coolnote')
  const file = join(meta, 'manifest.json')
  const dbPath = join(meta, 'vault.sqlite')
  if (existsSync(meta)) {
    if (mode === 'create') fail('NAME_EXISTS')
    validateDirectory(meta)
    if (!existsSync(file) || !existsSync(dbPath)) fail('INVALID_FORMAT')
    let manifest: Manifest
    try { manifest = JSON.parse(readBytes(file, 16384).bytes.toString()) }
    catch { fail('INVALID_FORMAT') }
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
    if (!manifest || manifest.formatVersion !== 1 || !uuid.test(manifest.vaultId)
      || !uuid.test(manifest.rootId) || typeof manifest.name !== 'string') fail('INVALID_FORMAT')
    if (expectedId && manifest.vaultId !== expectedId) fail('OFFLINE')
    regular(dbPath)
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (lstatSync(dbPath + suffix, { throwIfNoEntry: false })) regular(dbPath + suffix)
    }
    return { meta, dbPath, manifest, fresh: false }
  }
  if (expectedId) fail('OFFLINE')
  if (mode === 'create' && readdirSync(root).some(n => n !== '.DS_Store')) fail('NAME_EXISTS')
  rejectNestedLibrary(root)
  const manifest: Manifest = {
    vaultId: randomUUID(), rootId: randomUUID(), formatVersion: 1,
    name: safeName(name?.trim() || basename(root)), createdAt: Date.now(),
  }
  mkdirSync(meta, { mode: 0o700 })
  writeNew(file, JSON.stringify(manifest))
  return { meta, dbPath, manifest, fresh: true }
}
