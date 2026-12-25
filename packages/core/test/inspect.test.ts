import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { Vault } from '../src/vault'
import { inspect } from '../src/inspect'
import { changeTree } from '../src/tree'
import { editHistory, historyRead } from '../src/history'
import { extend } from '../../extras/src/extension'
import { blank, card } from '../../contracts/src/model'

let temp: string, root: string, lib: Vault
const sessionId = randomUUID()
const header = () => ({ protocol: 1 as const, requestId: randomUUID(), sessionId, opId: randomUUID() })

beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.inspect-'))
  root = join(temp, '资料')
  mkdirSync(root)
  lib = new Vault(root, join(temp, 'local'), 'create')
})
afterEach(() => {
  lib.close()
  rmSync(temp, { recursive: true, force: true })
})

test('只读统计重复文件与孤立候选，排除共享、历史、草稿、脑图及废纸篓引用', () => {
  const names = ['共享', '曾用', '已删笔记', '草稿', '脑图', '闲置']
  const files = names.map((name, i) => {
    const data = Buffer.from('89504e470d0a1a0a0' + i, 'hex')
    writeFileSync(join(root, name + '.png'), data)
    return data
  })
  for (const n of ['甲.md','乙.md']) writeFileSync(join(root, n), '![](共享.png)')
  writeFileSync(join(root, '删除.md'), '![](已删笔记.png)')
  writeFileSync(join(root, '重要.md'), '![](曾用.png)')
  writeFileSync(join(root, '曾用图的副本.png'), files[1])
  lib.scan()
  const entries = lib.list(lib.rootId).items
  const trash = entries.find(entry => entry.name === '删除.md')!
  changeTree(lib, 'trash', { ...header(), id: trash.id, baseRev: trash.rev })
  const docId = entries.find(entry => entry.name === '重要.md')!.id
  const doc = lib.open({ ...header(), docId, writable: true })
  const saved = editHistory(lib, { ...header(), docId, baseRev: doc.rev, name: '手动' })
  const rev = lib.save({ ...header(), docId, diskToken: doc.diskToken, baseRev: doc.rev, editSeq: 1,
    leaseEpoch: doc.leaseEpoch, content: '新版' }).rev
  lib.draft({ ...header(), docId, baseRev: rev, leaseEpoch: doc.leaseEpoch, editSeq: 2, content: '![](草稿.png)' })
  const graph = blank()
  graph.nodes.push({ ...card('节点', { x: 0, y: 0 }), description: '看图 ![](脑图.png)' })
  extend(lib, 'library.create', { ...header(), name: '复习', parentId: lib.rootId, graph })
  const before = readdirSync(root)
  const db = readFileSync(join(lib.meta, 'vault.sqlite'))
  const result = inspect(lib)
  expect(result.unreadable).toEqual([])
  expect(result.unreferenced).toEqual(['闲置.png'])
  expect(result.duplicates).toContainEqual(['乙.md','甲.md'])
  expect(result.bytes).toEqual({ notes: Buffer.byteLength('![](共享.png)![](共享.png)新版'), images: 7 * 9,
    trash: Buffer.byteLength('![](已删笔记.png)'), history: Buffer.byteLength('![](曾用.png)') + 9 })
  expect(inspect(lib)).toEqual(result)
  expect(readdirSync(root)).toEqual(before)
  expect(readFileSync(join(lib.meta, 'vault.sqlite'))).toEqual(db)
  expect(historyRead(lib, docId, 'id' in saved ? saved.id : '').content).toBe('![](曾用.png)')
})

test('扫描不完整时不给出孤立候选，不跟随链接读取库外内容', () => {
  writeFileSync(join(root, '图片.png'), '未引用')
  symlinkSync(temp, join(root, '不可读'))
  expect(inspect(lib)).toMatchObject({ unreferenced: [], unreadable: ['不可读'] })
})
