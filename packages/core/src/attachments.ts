import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import type { RequestOf } from '@cool-note/contracts'
import type { Vault } from './vault'
import { fail, hash, readBytes, safeName, validateDirectory, writeNew } from './files'

const MAX_IMAGE = 32 * 1024 * 1024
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

/** Preserve relative image references when a note moves to another folder.
 * Old copies stay reachable by shared references and historical versions.
 */
export function carryImages(sourceDir: string, targetDir: string, markdown: string) {
  if (sourceDir === targetDir) return
  const refs = new Set(imageReferences(markdown).map(ref => ref.path))
  const images: { file: string; bytes: Buffer }[] = []
  let total = 0
  for (const path of refs) {
    const parts = path.split('/').map(safeName)
    if (parts.some(name => name.startsWith('.'))) fail('UNSAFE_PATH')
    const filename = parts.pop()!
    const from = parts.reduce((parent, part) => directory(join(parent, part)), sourceDir)
    const { bytes, digest } = readBytes(join(from, filename), MAX_IMAGE)
    imageType(bytes, filename)
    total += bytes.length
    if (total > 128 * 1024 * 1024) fail('INVALID_FORMAT')
    const to = parts.reduce((parent, part) => directory(join(parent, part), true), targetDir)
    const file = join(to, filename)
    if (!existsSync(file)) images.push({ file, bytes })
    else if (readBytes(file, MAX_IMAGE).digest !== digest) fail('NAME_EXISTS')
  }
  for (const { file, bytes } of images) {
    writeNew(file, bytes)
    if (!readBytes(file, MAX_IMAGE).bytes.equals(bytes)) fail('IO_ERROR')
  }
}

// Only local image URLs supported by readAttachment participate. Retain the
// exact token offset so a restored version never rewrites surrounding prose.
export function imageReferences(markdown: string) {
  const refs: { path: string; start: number; end: number }[] = []
  for (const match of markdown.matchAll(/!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^\s)>]+))|<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const raw = match[1] ?? match[2] ?? match[3]
    let path: string
    try { path = decodeURIComponent(raw).replace(/^\.\//, '') }
    catch { continue }
    if (!path || /^([a-z]+:|\/|#)/i.test(path) || !/\.(png|jpe?g|bmp|webp|gif)$/i.test(path)) continue
    const start = match.index + match[0].lastIndexOf(raw)
    refs.push({ path, start, end: start + raw.length })
  }
  return refs
}

export function snapshotImage(parent: string, path: string) {
  const parts = path.split('/').map(safeName)
  if (parts.some(name => name.startsWith('.'))) fail('UNSAFE_PATH')
  const filename = parts.pop()!
  const dir = parts.reduce((p, n) => directory(join(p, n)), parent)
  const image = readBytes(join(dir, filename), MAX_IMAGE)
  imageType(image.bytes, filename)
  return image
}

export function restoreImage(parent: string, path: string, bytes: Buffer) {
  imageType(bytes, path)
  const digest = hash(bytes)
  const filename = safeName(digest + extname(path).toLowerCase())
  const dir = directory(join(directory(join(parent, 'assets'), true), 'restored'), true)
  const file = join(dir, filename)
  if (!existsSync(file)) writeNew(file, bytes)
  if (readBytes(file, MAX_IMAGE).digest !== digest) fail('NAME_EXISTS')
  return 'assets/restored/' + filename
}
