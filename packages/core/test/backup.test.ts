import { afterEach, beforeEach, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { Vault } from '../src/vault'
import { createBackup, restoreBackup } from '../src/backup'
import { changeTree, historyList, historyRead, trashList } from '../src/tree'

let temp: string, root: string, backup: string, recovered: string, lib: Vault
const sessionId = randomUUID()
const header = () => ({ protocol: 1 as const, requestId: randomUUID(), opId: randomUUID(), sessionId })
beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.sample-'))
  root = join(temp, '学习')
  backup = join(temp, '学习.coolbackup')
  recovered = join(temp, '迁移')
  mkdirSync(root)
  mkdirSync(recovered)
  lib = new Vault(root, join(temp, 'local'), 'create')
})
afterEach(() => {
  lib.close()
  rmSync(temp, { recursive: true, force: true })
})

test.each([false, true])('完整备份恢复实体、历史和附件，草稿隔离，含废纸篓 %s', async includeTrash => {
  const folder = lib.create({ ...header(), parentId: lib.rootId, kind: 'folder', name: '课程' }).entry
  const docId = lib.create({ ...header(), parentId: folder.id, kind: 'md', name: '课程.md' }).entry.id
  const doc = lib.open({ ...header(), docId, writable: true })
  const req = { ...header(), docId, editSeq: 1, baseRev: doc.rev, leaseEpoch: doc.leaseEpoch,
    diskToken: doc.diskToken, content: '# 中文' }
  const saved = lib.save(req)
  lib.draft({ ...req, ...header(), editSeq: 2, baseRev: saved.rev, content: '排除草稿' })
  const deleted = lib.create({ ...header(), parentId: lib.rootId, kind: 'txt', name: '废纸' }).entry
  changeTree(lib, 'trash', { ...header(), id: deleted.id, baseRev: deleted.rev })
  mkdirSync(join(root, '课程', 'assets'))
  writeFileSync(join(root, '课程', 'assets', '附件.png'), '图片样本')
  writeFileSync(join(root, '无关.dat'), '未收录')
  lib.scan()
  const result = await createBackup(root, backup, includeTrash)
  expect(result.bytes).toBe(readFileSync(backup).length)
  expect(() => restoreBackup(backup, root)).toThrow('NAME_EXISTS')
  expect(restoreBackup(backup, recovered)).toEqual({ count: result.count })
  const copy = new Vault(recovered, join(temp, 'local'), 'open')
  try {
    expect(copy.vaultId).toBe(lib.vaultId)
    expect(copy.entry(docId).path).toBe('课程/课程.md')
    expect(copy.open({ ...header(), docId, writable: true })).toMatchObject({ content: req.content, draft: null })
    expect(historyRead(copy, docId, historyList(copy, docId).items[0].id).content).toBe('')
    expect(readFileSync(join(recovered, '课程', 'assets', '附件.png'), 'utf8')).toBe('图片样本')
    expect(readdirSync(recovered)).not.toContain('无关.dat')
    expect(trashList(copy).items).toHaveLength(includeTrash ? 1 : 0)
    if (includeTrash) {
      changeTree(copy, 'restore', { ...header(), id: deleted.id })
      expect(copy.entry(deleted.id).name).toBe('废纸.txt')
    }
  } finally { copy.close() }
  await expect(createBackup(root, backup, false)).rejects.toThrow('NAME_EXISTS')
})

test('损坏、非法路径、嵌套目录和链接在写入之前拒绝，目标空目录不变', async () => {
  await expect(createBackup(root, join(root, '嵌套.coolbackup'), false)).rejects.toThrow('UNSAFE_PATH')
  await createBackup(root, backup, false)
  const original = readFileSync(backup)
  const files = unzipSync(original)
  files['metadata/manifest.json'] = strToU8('{}')
  writeFileSync(backup, zipSync(files))
  expect(() => restoreBackup(backup, recovered)).toThrow('INVALID_FORMAT')
  files['notes/../越界.txt'] = strToU8('越界')
  writeFileSync(backup, zipSync(files))
  expect(() => restoreBackup(backup, recovered)).toThrow('UNSAFE_PATH')
  expect(readdirSync(recovered)).toEqual([])
  const child = join(root, '嵌套')
  mkdirSync(child)
  expect(() => restoreBackup(backup, child)).toThrow('UNSAFE_PATH')
  symlinkSync(temp, join(root, '外部链接'))
  await expect(createBackup(root, join(temp, '无效.coolbackup'), false)).rejects.toThrow('UNSAFE_PATH')
})

import { blank, card } from '../../contracts/src/model'
import type { DataOf } from '@cool-note/contracts'
import { extend } from '../../extras/src/extension'
import { createPoint, exportPoint, listPoints, restorePoint, retained } from '../src/incremental'

test('跨目录移动后完整迁移保留脑图版本、引用、收藏、标签、智能规则，重新建立检索', async () => {
  const docId = lib.create({ ...header(), name: '资料', parentId: lib.rootId, kind: 'txt' }).entry.id
  const doc = lib.open({ ...header(), docId, writable: true })
  const receipt = lib.save({ ...header(), docId, baseRev: doc.rev, editSeq: 1, leaseEpoch: doc.leaseEpoch,
    diskToken: doc.diskToken, content: '线程池参数' })
  const graph = blank()
  const node = card('图文关联', { x: 32, y: 48 })
  node.links.push({ id: randomUUID(), docId, kind: 'file' })
  graph.nodes.push(node)
  const { entry } = extend(lib, 'library.create', { ...header(), name: '课程图', graph, parentId: lib.rootId }) as DataOf<'library.create'>
  node.description = '归档图谱'
  extend(lib, 'library.save', { ...header(), id: entry.id, graph, baseRev: entry.rev })
  extend(lib, 'library.mark', { ...header(), id: docId, favorite: true, tags: ['学习/Java'], visited: true })
  extend(lib, 'library.smart', { ...header(), name: '收藏', query: 'is:favorite' })
  const folder = lib.create({ ...header(), name: '复习', parentId: lib.rootId, kind: 'folder' }).entry
  changeTree(lib, 'move', { ...header(), id: docId, name: '小结.txt', parentId: folder.id, baseRev: receipt.rev })
  await createBackup(root, backup, false)
  restoreBackup(backup, recovered)
  const clone = new Vault(recovered, join(temp, 'local'), 'open')
  try {
    const now = extend(clone, 'library.map', { protocol: 1, requestId: randomUUID(), sessionId, id: entry.id }) as DataOf<'library.map'>
    expect(now.graph.nodes[0].links[0].docId).toBe(docId)
    expect(now.versions).toHaveLength(1)
    const catalog = extend(clone, 'library.catalog', {}) as DataOf<'library.catalog'>
    expect(catalog.items.find(i => i.id === docId)).toMatchObject({ path: '复习/小结.txt', favorite: true, tags: ['学习/Java'] })
    expect(catalog.smart).toEqual([{ name: '收藏', query: 'is:favorite' }])
    const search = (query: string) => extend(clone, 'library.search',
      { protocol: 1, requestId: randomUUID(), sessionId, query, quick: false }) as DataOf<'library.search'>
    expect(search('线程池参数').items[0].entry.id).toBe(docId)
    expect(search('归档图谱').items[0].nodeId).toBe(node.id)
    const history = historyList(clone, docId)
    const health = extend(clone, 'library.check', { protocol: 1, requestId: randomUUID(), sessionId, rebuild: true }) as DataOf<'library.check'>
    expect(health).toMatchObject({ ok: true, maps: 1, files: 1, broken: [], unreadable: [] })
    expect(health.indexed).toBeGreaterThanOrEqual(2)
    expect(search('线程池参数').items[0].entry.id).toBe(docId)
    expect(historyList(clone, docId)).toEqual(history)
    expect(extend(clone, 'library.catalog', {})).toEqual(catalog)
  } finally { clone.close() }
})

test('增量点复用未改对象，无变化不重复创建，缺依赖中止，旧点可合为完整包', async () => {
  const repo = join(temp, '备份')
  mkdirSync(repo)
  const doc = lib.create({ ...header(), name: '课程', parentId: lib.rootId, kind: 'txt' }).entry
  const first = await createPoint(root, repo)
  expect(first.created).toBe(true)
  expect((await createPoint(root, repo)).created).toBe(false)
  const view = lib.open({ ...header(), docId: doc.id, writable: true })
  lib.save({ ...header(), docId: doc.id, baseRev: view.rev, diskToken: view.diskToken, leaseEpoch: view.leaseEpoch,
    editSeq: 1, content: '第二版' })
  const second = await createPoint(root, repo)
  expect(second.created).toBe(true)
  const objects = join(repo, '.coolnote-points', 'objects')
  expect(readdirSync(objects).length).toBeLessThan(first.count + second.count)
  expect(listPoints(repo).map(p => p.id)).toEqual([second.id, first.id])
  expect(exportPoint(repo, first.id, backup).count).toBe(first.count)
  expect(restorePoint(repo, second.id, recovered)).toEqual({ count: second.count })
  expect(readFileSync(join(recovered, '课程.txt'), 'utf8')).toBe('第二版')
  const another = join(temp, '第二目录')
  mkdirSync(another)
  const blob = readdirSync(objects).find(name => readFileSync(join(objects, name), 'utf8') === '第二版')!
  rmSync(join(objects, blob))
  expect(listPoints(repo)[0].complete).toBe(false)
  expect(() => restorePoint(repo, second.id, another)).toThrow('INVALID_FORMAT')
  expect(readdirSync(another)).toEqual([])
  restoreBackup(backup, another)
  expect(readFileSync(join(another, '课程.txt'), 'utf8')).toBe('')
})
test('按日、周、月保留恢复点，重合点只占一份', () => {
  const points = Array.from({ length: 210 }, (_,i) => ({ id: String(i), vaultId: lib.vaultId, count: 1, bytes: 5, complete: true,
    createdAt: Date.UTC(2026, 8, 2 - i) }))
  const keep = retained(points)
  expect(keep.has('0') && keep.has('6')).toBe(true)
  expect(keep.has('155')).toBe(false)
  expect(keep.size).toBeLessThanOrEqual(17)
  expect(new Set(points.filter(p => keep.has(p.id)).map(p => new Date(p.createdAt).getUTCMonth())).size).toBe(6)
})

test('同源恢复副本的增量保留和去重独立，原库的唯一备份仍可恢复', async () => {
  const repo = join(temp, '备份')
  mkdirSync(repo)
  const docId = lib.create({ ...header(), name: '资料', parentId: lib.rootId, kind: 'txt' }).entry.id
  const original = lib.open({ ...header(), docId, writable: true })
  lib.save({ ...header(), docId, baseRev: original.rev, diskToken: original.diskToken,
    leaseEpoch: original.leaseEpoch, editSeq: 1, content: '原库独有' })
  const first = await createPoint(root, repo)
  restorePoint(repo, first.id, recovered)
  const clone = new Vault(recovered, join(temp, 'local'), 'open')
  try {
    const view = clone.open({ ...header(), docId, writable: true })
    let { rev, diskToken } = view
    for (let editSeq = 1; editSeq <= 8; editSeq++) {
      const next = clone.save({ ...header(), docId, baseRev: rev, diskToken, editSeq,
        leaseEpoch: view.leaseEpoch, content: '副本' + editSeq })
      rev = next.rev
      diskToken = next.diskToken
      await createPoint(recovered, repo)
    }
    expect((await createPoint(root, repo)).id).toBe(first.id)
    expect(listPoints(repo).find(p => p.id === first.id)?.complete).toBe(true)
    const another = join(temp, '核对')
    mkdirSync(another)
    restorePoint(repo, first.id, another)
    expect(readFileSync(join(another, '资料.txt'), 'utf8')).toBe('原库独有')
  } finally { clone.close() }
})
