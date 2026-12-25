import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { changeTree } from '../src/tree'
import { Vault } from '../src/vault'
import { putAttachment, readAttachment } from '../src/attachments'
import { encode } from '../src/text'
import { blankDocx, docxText, encodeWord, openWord } from '../src/word'

let temp: string, root: string, lib: Vault
const sessionId = randomUUID()
const header = () => ({ protocol: 1 as const, requestId: randomUUID(), opId: randomUUID(), sessionId })
beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.sample-'))
  root = join(temp, '资料')
  mkdirSync(root)
  lib = new Vault(root, join(temp, 'local'), 'create')
})
afterEach(() => {
  lib.close()
  rmSync(temp, { recursive: true, force: true })
})

test.each(['UTF-8', 'UTF-8 BOM', 'UTF-16LE', 'UTF-16BE', 'GB18030'])('保留 %s 和混合换行，只改目标文字', encoding => {
  const path = join(root, '课程.txt')
  const original = '第一行\r\n第二行\r第三行\n'
  writeFileSync(path, encode(original, encoding))
  lib.scan()
  const docId = lib.list(lib.rootId).items[0].id
  const view = { ...header(), docId, writable: true }
  let doc = lib.open(view)
  expect(doc.encoding).toBe(encoding)
  expect(doc.content).toBe(original)
  expect(doc.readOnly).toBe(encoding === 'GB18030')
  if (doc.readOnly) doc = lib.open({ ...view, encoding: 'GB18030' })
  const content = original.replace('第二行', '改一行')
  lib.save({ ...header(), docId, baseRev: doc.rev, editSeq: 1, leaseEpoch: doc.leaseEpoch, diskToken: doc.diskToken, content })
  expect(readFileSync(path)).toEqual(encode(content, encoding))
})

test('Markdown 新建、同名附件去重、读取和路径限制', () => {
  const docId = lib.create({ ...header(), kind: 'md', parentId: lib.rootId, name: '课程' }).entry.id
  const note = lib.open({ ...header(), docId, writable: true })
  const content = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8zwAAAgEBAScY42YAAAAASUVORK5CYII='
  const req = { ...header(), docId, content, name: '截图.png' }
  const attachment = putAttachment(lib, req)
  expect(attachment.path).toMatch(/^assets\/课程\/.+-截图.png$/)
  expect(putAttachment(lib, req)).toEqual(attachment)
  expect(readAttachment(lib, { ...header(), docId, ...attachment })).toEqual({ mime: 'image/png', content })
  expect(() => readAttachment(lib, { ...header(), docId, path: '../截图.png' })).toThrow('UNSAFE_PATH')
  symlinkSync(temp, join(root, 'outside'))
  expect(() => readAttachment(lib, { ...header(), docId, path: 'outside/截图.png' })).toThrow('UNSAFE_PATH')
  const body = '---\r\ntitle: 保留\r\n---\r\n\n![](' + attachment.path + ')\r\n'
  lib.save({ ...header(), docId, baseRev: note.rev, editSeq: 1, leaseEpoch: note.leaseEpoch, diskToken: note.diskToken, content: body })
  expect(readFileSync(lib.pathFor(docId), 'utf8')).toEqual(body)
  const folder = lib.create({ ...header(), parentId: lib.rootId, kind: 'folder', name: '迁移' }).entry
  changeTree(lib, 'move', { ...header(), id: docId, baseRev: lib.entry(docId).rev, name: '新的课程.md', parentId: folder.id })
  expect(readAttachment(lib, { ...header(), docId, ...attachment }).content).toBe(content)
  expect(readFileSync(join(root, attachment.path)).toString('base64')).toBe(content)
})

test('本地 A4 DOCX 创建、内容检查、改一段并重开；损坏或缺少关键部件拒绝覆盖', () => {
  const docId = lib.create({ ...header(), kind: 'docx', parentId: lib.rootId, name: '会议' }).entry.id
  const view = { ...header(), docId, writable: true }
  const doc = lib.open(view)
  expect(doc.readOnly).toBe(false)
  const parts = unzipSync(Buffer.from(doc.content, 'base64'))
  const main = strFromU8(parts['word/document.xml'])
  expect(main).toContain('w:w="11906" w:h="16838"')
  parts['word/document.xml'] = strToU8(main.replace('<w:p/>', '<w:p><w:r><w:t>年度目标</w:t></w:r></w:p>'))
  const content = Buffer.from(zipSync(parts)).toString('base64')
  const req = { ...header(), docId, baseRev: doc.rev, editSeq: 1, leaseEpoch: doc.leaseEpoch, diskToken: doc.diskToken, content }
  expect(() => lib.save({ ...req, content: '垃圾' })).toThrow('INVALID_FORMAT')
  expect(readFileSync(lib.pathFor(docId)).toString('base64')).toBe(doc.content)
  lib.save(req)
  expect(docxText(Buffer.from(lib.open(view).content, 'base64'))).toBe('年度目标')
  parts['word/media/image1.png'] = strToU8('fixture')
  const withImage = Buffer.from(zipSync(parts))
  expect(() => encodeWord(content, withImage)).toThrow('READ_ONLY')
  parts['word/charts/chart1.xml'] = strToU8('<chart/>')
  expect(openWord(Buffer.from(zipSync(parts))).protected).toBe(true)
  expect(() => openWord(blankDocx().subarray(5))).toThrow('INVALID_FORMAT')
})
