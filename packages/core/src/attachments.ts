import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { RequestOf } from '@cool-note/contracts'
import type { Vault } from './vault'
import { fail, hash, readBytes, safeName, validateDirectory, writeNew } from './files'

const MAX_IMAGE = 24 * 1024 * 1024
function imageType(bytes: Buffer, filename: string) {
  const ext = extname(filename).toLowerCase()
  const prefix = bytes.subarray(0, 12).toString('hex')
  if (ext === '.png' && prefix.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (['.jpg', '.jpeg'].includes(ext) && prefix.startsWith('ffd8ff')) return 'image/jpeg'
  if (ext === '.webp' && prefix.startsWith('52494646') && prefix.endsWith('57454250')) return 'image/webp'
  if (ext === '.gif' && /^47494638(37|39)61/.test(prefix)) return 'image/gif'
  if (ext === '.bmp' && prefix.startsWith('424d')) return 'image/bmp'
  fail('INVALID_FORMAT')
}

function directory(path: string, create = false) {
  if (create && !existsSync(path)) mkdirSync(path, { mode: 0o700 })
  return validateDirectory(path)
}
function location(lib: Vault, docId: string) {
  if (lib.entry(docId).kind !== 'md') fail('INVALID_REQUEST')
  return lib.pathFor(docId)
}

export function readAttachment(lib: Vault, req: RequestOf<'attachment.read'>) {
  const path = location(lib, req.docId)
  const parts = req.path.replace(/^\.\//, '').split('/').map(safeName)
  if (parts.some(n => n.startsWith('.'))) fail('UNSAFE_PATH')
  const name = parts.pop()!
  const dir = parts.reduce((parent, part) => directory(join(parent, part)), dirname(path))
  const { bytes } = readBytes(join(dir, name), MAX_IMAGE)
  return { mime: imageType(bytes, name), content: bytes.toString('base64') }
}

export function putAttachment(lib: Vault, req: RequestOf<'attachment.put'>) {
  const path = location(lib, req.docId)
  const name = safeName(req.name)
  const bytes = Buffer.from(req.content, 'base64')
  if (name.startsWith('.') || bytes.length > MAX_IMAGE || bytes.toString('base64') !== req.content) fail('INVALID_FORMAT')
  imageType(bytes, name)
  const digest = hash(bytes)
  const fingerprint = hash(JSON.stringify(['attachment', req.docId, name, digest]))
  const prior = lib.db.prepare('SELECT fingerprint, receipt FROM journal WHERE opId=?').get(req.opId)
  if (prior) {
    if (prior.fingerprint !== fingerprint) fail('OP_MISMATCH')
    return JSON.parse(String(prior.receipt)) as { path: string }
  }
  lib.checkWriter(req.docId, req.sessionId)
  const stem = safeName(basename(path, extname(path)))
  const dir = directory(join(directory(join(dirname(path), 'assets'), true), stem), true)
  const filename = safeName(digest.slice(0, 16) + '-' + name)
  const file = join(dir, filename)
  if (!existsSync(file)) writeNew(file, bytes)
  if (readBytes(file, MAX_IMAGE).digest !== digest) fail('CONFLICT')
  const result = { path: ['assets', stem, filename].join('/') }
  lib.db.prepare("INSERT INTO journal(opId,fingerprint,state,receipt) VALUES(?,?,'committed',?)")
    .run(req.opId, fingerprint, JSON.stringify(result))
  return result
}
