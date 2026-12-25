import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { Vault } from './vault'
import { imageReferences } from './attachments'
import { decode } from './text'
import { isInternal, key, readBytes, validateDirectory } from './files'

const note = /\.(md|txt|docx)$/i
const image = /\.(png|gif|jpe?g|bmp|webp)$/i
const historyObject = /^([0-9a-f]{64})\.history$/

/** A read-only report. A candidate is never sufficient authorization to remove a file. */
export function inspect(v: Vault) {
  v.checkRoot()
  const bytes = { notes: 0, images: 0, history: 0, trash: 0 }
  const unreadable = new Set<string>()
  const groups = new Map<string, string[]>()
  const pictures = new Map<string, string>()
  const references = new Set<string>()
  const protectedObjects = new Set<string>()
  const required = new Set<string>()
  const markdown = new Set<string>()
  const trashMD = new Set(v.db.prepare("SELECT id FROM entries WHERE kind='md' AND state='trash'").all().map(r => r.id))

  // Referenced files may have moved. Conservatively protect all same-name
  // candidates as well as all copies of a historical image's exact bytes.
  function protect(path: string) { references.add(key(basename(path))) }
  function collect(text: string) {
    for (const { path } of imageReferences(text)) protect(path)
    for (const m of text.matchAll(/(?:^|[\s"'<(\/:])([^\s"'<>()/]+\.(?:png|gif|jpe?g|bmp|webp))(?=$|[\s"'>)?#])/gi)) {
      try { protect(decodeURIComponent(m[1])) } catch { protect(m[1]) }
    }
  }
  for (const row of v.db.prepare('SELECT h.digest,e.kind FROM history h JOIN entries e ON e.id=h.docId').iterate()) {
    required.add(String(row.digest))
    if (row.kind === 'md') markdown.add(String(row.digest))
  }
  for (const row of v.db.prepare('SELECT path,digest FROM history_assets').iterate()) {
    required.add(String(row.digest))
    protectedObjects.add(String(row.digest))
    protect(String(row.path))
  }
  for (const row of v.drafts.prepare('SELECT docId,content FROM drafts').iterate()) {
    if (v.db.prepare('SELECT kind FROM entries WHERE id=?').get(row.docId)?.kind === 'md') collect(String(row.content))
  }
  const tables = new Set(v.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name))
  if (tables.has('maps')) {
    for (const row of v.db.prepare('SELECT m.body,e.state FROM maps m JOIN entries e ON e.id=m.id').iterate()) {
      const body = String(row.body)
      if (String(row.state).startsWith('trash')) bytes.trash += Buffer.byteLength(body)
      collect(body)
    }
  }
  if (tables.has('map_versions')) {
    for (const row of v.db.prepare('SELECT body FROM map_versions').iterate()) {
      const body = String(row.body)
      bytes.history += Buffer.byteLength(body)
      collect(body)
    }
  }

  let remaining = 512 * 1024 * 1024
  function read(path: string) {
    const data = readBytes(path, Math.min(remaining, 64 * 1024 * 1024))
    remaining -= data.bytes.length
    return data
  }
  function visit(dir: string, trash = false, depth = 0) {
    if (depth > 96) { unreadable.add(relative(v.root, dir)); return }
    validateDirectory(dir)
    const time = lstatSync(dir).ctimeMs
    for (const child of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, child.name)
      const label = relative(v.root, path)
      if (!trash && (isInternal(child.name) || child.name.startsWith('.') || child.name.startsWith('~$'))) continue
      try {
        if (child.isSymbolicLink()) { unreadable.add(label); continue }
        if (child.isDirectory()) { visit(path, trash, depth + 1); continue }
        if (!child.isFile() || (!trash && !note.test(label) && !image.test(label))) continue
        const stat = lstatSync(path)
        const type = trash ? 'trash' : note.test(label) ? 'notes' : 'images'
        if (!stat.isFile() || stat.nlink !== 1) { unreadable.add(label); continue }
        bytes[type] += stat.size
        const parse = /\.md$/i.test(label) || (trash && depth === 0 && trashMD.has(child.name))
        if (trash && !parse) continue
        const data = read(path)
        if (parse) collect(decode(data.bytes).content)
        if (trash) continue
        const id = type + data.digest
        const group = groups.get(id) ?? []
        group.push(label)
        groups.set(id, group)
        if (type === 'images') pictures.set(label, data.digest)
      } catch { unreadable.add(label) }
    }
    if (lstatSync(dir).ctimeMs !== time) unreadable.add(relative(v.root, dir) || '.')
  }
  try { visit(v.root) } catch { unreadable.add('.') }
  const trash = join(v.meta, 'trash')
  if (existsSync(trash)) {
    try { visit(trash, true) } catch { unreadable.add('.coolnote/trash') }
  }
  for (const name of readdirSync(v.meta)) {
    const hit = historyObject.exec(name)
    if (!hit) continue
    const path = join(v.meta, name)
    try {
      const data = read(path)
      bytes.history += data.bytes.length
      if (data.digest !== hit[1]) { unreadable.add(relative(v.root, path)); continue }
      required.delete(data.digest)
      if (markdown.has(data.digest)) collect(decode(data.bytes).content)
    } catch { unreadable.add(relative(v.root, path)) }
  }
  for (const digest of required) unreadable.add('.coolnote/' + digest + '.history')
  v.checkRoot()
  const pending = v.db.prepare("SELECT 1 FROM journal WHERE state IN ('prepared','moving') LIMIT 1").get()
  const duplicates = [...groups.values()].filter(g => g.length > 1).map(g => g.sort())
  const unreferenced = unreadable.size || pending ? [] : [...pictures]
    .filter(([path, digest]) => !references.has(key(basename(path))) && !protectedObjects.has(digest))
    .map(([path]) => path).sort()
  return { bytes, duplicates, unreferenced, unreadable: [...unreadable].sort() }
}
