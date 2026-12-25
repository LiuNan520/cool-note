import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Vault } from '../src/vault'
import { changeTree } from '../src/tree'
import { editHistory, historyList, historyRead } from '../src/history'
import { createBackup, restoreBackup } from '../src/backup'
import { putAttachment, readAttachment } from '../src/attachments'

let temp: string, root: string, local: string, lib: Vault
const sessionId = randomUUID()
const header = () => ({ protocol: 1 as const, requestId: randomUUID(), sessionId, opId: randomUUID() })
beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.versions-'))
  root = join(temp, '原件')
  local = join(temp, 'local')
  mkdirSync(root)
  lib = new Vault(root, local, 'create')
})
afterEach(() => {
  vi.restoreAllMocks()
  lib.close()
  rmSync(temp, { recursive: true, force: true })
})
function openNote(kind: 'txt' | 'md' = 'txt') {
  const docId = lib.create({ ...header(), kind, name: '课程', parentId: lib.rootId }).entry.id
  const doc = lib.open({ ...header(), docId, writable: true })
  let { rev, diskToken } = doc
  let editSeq = 0
  function write(content: string) {
    const receipt = lib.save({ ...header(), docId, content, editSeq: ++editSeq,
      baseRev: rev, diskToken, leaseEpoch: doc.leaseEpoch })
    rev = receipt.rev
    diskToken = receipt.diskToken
    return rev
  }
  return { docId, write }
}

test('五分钟内合并自动版本，无修改不重复，重要版和命名版超过 30 天仍可读取', () => {
  const { docId, write } = openNote()
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const versions = () => historyList(lib, docId).items
  const values = () => versions().map(v => historyRead(lib, docId, v.id).content)
  write('甲')
  write('乙')
  write('丙')
  expect(values()).toEqual(['乙', ''])
  now += 310_000
  const rev = write('丁')
  write('丁')
  expect(values()).toEqual(['丙', ''])
  expect(() => editHistory(lib, { ...header(), docId, baseRev: rev, name: '过期请求' })).toThrow('CONFLICT')
  const req = { ...header(), docId, baseRev: lib.entry(docId).rev, name: '保留' }
  const named = editHistory(lib, req)
  expect(editHistory(lib, req)).toEqual(named)
  expect(() => editHistory(lib, { ...req, name: '另一个' })).toThrow('OP_MISMATCH')
  const mark = { ...header(), docId, id: versions()[1].id, important: true }
  expect(editHistory(lib, mark)).toEqual({ done: true })
  expect(editHistory(lib, mark)).toEqual({ done: true })
  now += 31 * 86_400_000
  expect(versions()).toMatchObject([{ name: '保留' }, { important: true }])
  expect(values()).toEqual(['丁', '丙'])
})

test('移动并改写图片后，历史随完整包在新库恢复为副本，不改写现有图片或正文', async () => {
  const { docId, write } = openNote('md')
  const content = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8zwAAAgEBAScY42YAAAAASUVORK5CYII='
  const { path } = putAttachment(lib, { ...header(), docId, name: '截图.png', content })
  const body = '原始路径 ' + path + '\n![](' + path + ')\n<img src="' + path + '">'
  const rev = write(body)
  editHistory(lib, { ...header(), docId, baseRev: rev, name: '含图' })
  const historyId = historyList(lib, docId).items[0].id
  write('新正文')
  const folder = lib.create({ ...header(), name: '归档', parentId: lib.rootId, kind: 'folder' }).entry
  changeTree(lib, 'move', { ...header(), id: docId, parentId: folder.id, name: '已移.md', baseRev: lib.entry(docId).rev })
  writeFileSync(join(root, path), '共享图片后续变更')
  lib.scan()
  const backup = join(temp, '整库.coolbackup')
  await createBackup(root, backup, false)
  const other = join(temp, '迁移')
  mkdirSync(other)
  restoreBackup(backup, other)
  const copy = new Vault(other, local, 'open')
  try {
    const parentId = copy.entry(docId).parentId!
    const text = historyRead(copy, docId, historyId).content
    expect(text).toBe(body)
    expect(() => copy.create({ ...header(), docId, parentId, historyId, name: '恢复.md', content: '跟原版不一致' })).toThrow('CONFLICT')
    const restore = copy.create({ ...header(), docId, parentId, historyId, name: '恢复.md', content: text })
    const restored = readFileSync(copy.pathFor(restore.entry.id), 'utf8')
    const match = restored.match(/!\[\]\((.+?)\)/)!
    expect(restored).toBe('原始路径 ' + path + '\n![](' + match[1] + ')\n<img src="' + match[1] + '">')
    expect(readAttachment(copy, { ...header(), docId: restore.entry.id, path: match[1] }).content).toBe(content)
    expect(readFileSync(join(other, path), 'utf8')).toBe('共享图片后续变更')
    expect(readFileSync(copy.pathFor(docId), 'utf8')).toBe('新正文')
  } finally { copy.close() }
})

test('较新的草稿与磁盘完全相同时，仍可找回另一会话未处理的草稿', () => {
  const { docId } = openNote()
  for (const content of ['未处理版本', '']) {
    const doc = lib.open({ ...header(), docId, writable: true })
    lib.draft({ ...header(), docId, content, editSeq: 1, baseRev: doc.rev, leaseEpoch: doc.leaseEpoch })
    lib.release(sessionId)
  }
  const latest = lib.open({ ...header(), docId, writable: true })
  expect(latest.draft?.content).toBe('未处理版本')
  const copy = lib.create({ ...header(), docId, parentId: lib.rootId, name: '草稿', content: latest.draft!.content })
  expect(readFileSync(lib.pathFor(copy.entry.id), 'utf8')).toBe('未处理版本')
  expect(lib.open({ ...header(), docId, writable: true }).draft).toBeNull()
})

test.each(['另存', '确认保存'])('崩溃后%s恢复草稿，旧写入不能重放，完整备份可继续', async action => {
  const { docId } = openNote()
  lib.close()
  lib = new Vault(root, local, 'open', undefined, phase => {
    if (phase === 'prepared') throw new Error('模拟写入中断')
  })
  const doc = lib.open({ ...header(), docId, writable: true })
  const interrupted = { ...header(), docId, baseRev: doc.rev, editSeq: 1, leaseEpoch: doc.leaseEpoch,
    diskToken: doc.diskToken, content: '中断前的编辑' }
  expect(() => lib.save(interrupted)).toThrow('模拟写入中断')
  lib.close()
  lib = new Vault(root, local, 'open')
  expect(lib.status(interrupted.opId).state).toBe('pending')
  const latest = lib.open({ ...header(), docId, writable: true })
  const content = latest.draft!.content
  expect(content).toBe(interrupted.content)
  if (action === '另存') {
    lib.create({ ...header(), docId, parentId: lib.rootId, name: '草稿', content })
    expect(readFileSync(lib.pathFor(docId), 'utf8')).toBe('')
  } else {
    lib.save({ ...header(), docId, baseRev: latest.rev, diskToken: latest.diskToken, editSeq: 1,
      leaseEpoch: latest.leaseEpoch, content })
    expect(readFileSync(lib.pathFor(docId), 'utf8')).toBe(content)
  }
  expect(lib.status(interrupted.opId).state).toBe('conflict')
  expect(() => lib.save(interrupted)).toThrow('CONFLICT')
  expect(lib.open({ ...header(), docId, writable: true }).draft).toBeNull()
  const backup = join(temp, '整库.coolbackup')
  expect((await createBackup(root, backup, false)).count).toBeGreaterThan(2)
})
