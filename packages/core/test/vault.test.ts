import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildSync } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Vault } from '../src/vault'
import { errorCode } from '../src/files'

let temp: string, root: string, local: string, lib: Vault
let sessionId: string
const header = () => ({ protocol: 1 as const, requestId: randomUUID(), opId: randomUUID(), sessionId })

beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.sample-'))
  root = join(temp, '学习')
  local = join(temp, 'local')
  mkdirSync(root)
  lib = new Vault(root, local, 'create', '学习')
  sessionId = randomUUID()
})
afterEach(() => {
  lib.close()
  rmSync(temp, { recursive: true, force: true })
})
function reopen() {
  lib.close()
  lib = new Vault(root, local, 'open')
  sessionId = randomUUID()
}
function init() {
  const parentId = lib.create({ ...header(), kind: 'folder', parentId: lib.rootId, name: 'Java' }).entry.id
  const create = { ...header(), parentId, name: '运行记录.txt', kind: 'txt' as const }
  const docId = lib.create(create).entry.id
  const path = join(root, 'Java', '运行记录.txt')
  const doc = lib.open({ ...header(), docId, writable: true })
  const save = { ...header(), docId, editSeq: 41, leaseEpoch: doc.leaseEpoch,
    diskToken: doc.diskToken, baseRev: doc.rev, content: '线程池参数' }
  return { create, save, parentId, path, docId }
}
test('真实 UTF-8 文件、持久化身份与操作回执，重复提交无副作用', () => {
  const { create, path, save, docId, parentId } = init()
  expect(lib.create({ ...create, requestId: randomUUID() }).entry.id).toBe(docId)
  expect(() => lib.create({ ...create, name: '不同' })).toThrow('OP_MISMATCH')
  expect(() => lib.create({ ...create, opId: randomUUID() })).toThrow('NAME_EXISTS')
  const receipt = lib.save(save)
  expect(readFileSync(path, 'utf8')).toBe('线程池参数')
  reopen()
  expect(lib.list(parentId).items).toMatchObject([{ id: docId, rev: 2, path: 'Java/运行记录.txt' }])
  expect(lib.open({ ...header(), docId, writable: true }).content).toBe('线程池参数')
  expect(lib.save({ ...save, ...header(), opId: save.opId })).toEqual(receipt)
  expect(lib.status(save.opId)).toEqual({ state: 'committed', receipt })
})
test('旧回执不回退版本，草稿重启可恢复，过期写令牌被拒绝', () => {
  const { save, docId } = init()
  const first = lib.save(save)
  const next = { ...save, ...header(), baseRev: first.rev, editSeq: 42, diskToken: first.diskToken, content: '第二版' }
  lib.draft(next)
  lib.save(save)
  expect(() => lib.save({ ...next, ...header(), editSeq: 39 })).toThrow('CONFLICT')
  reopen()
  const opened = lib.open({ ...header(), docId, writable: true })
  expect(opened.draft).toMatchObject({ editSeq: 42, content: next.content })
  expect(() => lib.save({ ...next, ...header() })).toThrow('LEASE_EXPIRED')
  lib.save({ ...next, ...header(), leaseEpoch: opened.leaseEpoch, diskToken: opened.diskToken })
  expect(lib.open({ ...header(), docId, writable: true }).draft).toBeNull()
})
test('检测磁盘改写，另存保留两份，读权限会话不能保存', () => {
  const { save, docId, path, parentId } = init()
  expect(lib.open({ ...header(), docId, writable: true, sessionId: randomUUID() }).readOnly).toBe(true)
  writeFileSync(path, '第三方')
  expect(() => lib.save(save)).toThrow('CONFLICT')
  const copy = lib.create({ ...header(), docId, parentId, name: '本机版本.txt', content: save.content })
  expect(readFileSync(path, 'utf8')).toBe('第三方')
  expect(readFileSync(lib.pathFor(copy.entry.id), 'utf8')).toBe(save.content)
})
test('拒绝越界、嵌套库、跨库 ID、已关闭会话和软链接替换', () => {
  const { create, save, docId } = init()
  expect(() => lib.create({ ...create, ...header(), name: '../逃逸' })).toThrow('UNSAFE_PATH')
  expect(() => new Vault(join(root, 'Java'), local, 'open')).toThrow('UNSAFE_PATH')
  const other = join(temp, '另一库')
  mkdirSync(other)
  const sibling = new Vault(other, local, 'open')
  expect(() => sibling.open({ ...header(), docId, writable: true })).toThrow('NOT_FOUND')
  sibling.close()
  lib.release(sessionId)
  expect(() => lib.save(save)).toThrow('LEASE_EXPIRED')
  renameSync(join(root, 'Java'), join(root, '备份'))
  symlinkSync(other, join(root, 'Java'))
  expect(() => lib.create({ ...create, ...header(), name: '新建' })).toThrow('UNSAFE_PATH')
})
test.each(['prepared', 'replaced', 'committed'])('服务在 %s 时被 SIGKILL，重开核对原件、草稿、回执并幂等重试', phase => {
  const { docId, save, path } = init()
  lib.close()
  const modulePath = join(temp, 'vault.cjs')
  buildSync({ entryPoints: [join(import.meta.dirname, '../src/vault.ts')], outfile: modulePath, platform: 'node', bundle: true })
  const child = spawnSync(process.execPath, ['-e', `
    const {Vault} = require('./vault.cjs')
    const {root,local,save,phase} = JSON.parse(require('node:fs').readFileSync(0))
    const lib = new Vault(root,local,'open',undefined, step => { if(step === phase) process.kill(process.pid, 'SIGKILL') })
    const {leaseEpoch,diskToken} = lib.open({...save,writable:true})
    const req={...save,leaseEpoch,diskToken}
    require('node:fs').writeFileSync('request.json', JSON.stringify(req))
    lib.save(req)
  `], { cwd: temp, input: JSON.stringify({ root, local, save, phase }) })
  lib = new Vault(root, local, 'open')
  expect(child.signal, child.stderr.toString()).toBe('SIGKILL')
  const req = JSON.parse(readFileSync(join(temp, 'request.json'), 'utf8'))
  expect(lib.status(req.opId).state).toBe(phase === 'prepared' ? 'pending' : 'committed')
  const opened = lib.open({ ...header(), docId, writable: true })
  expect(opened.content).toBe(phase === 'prepared' ? '' : save.content)
  if (phase === 'prepared') expect(opened.draft?.content).toBe(save.content)
  else expect(opened.draft).toBeNull()
  const receipt = lib.save(req)
  expect(lib.save(req)).toEqual(receipt)
  expect(readFileSync(path, 'utf8')).toBe(save.content)
  expect(lib.list(lib.entry(docId).parentId!).items).toHaveLength(1)
  expect(lib.db.prepare('SELECT count(*) AS n FROM history').get()?.n).toBe(1)
})
test.each([['ENOSPC', 'NO_SPACE'], ['EACCES', 'PERMISSION_DENIED']])('写入 %s 时原件不变且留有草稿', (code, expected) => {
  const { docId, path } = init()
  lib.close()
  lib = new Vault(root, local, 'open', undefined, () => { throw Object.assign(new Error(), { code }) })
  const { rev, diskToken, leaseEpoch } = lib.open({ ...header(), docId, writable: true })
  let observed
  try { lib.save({ ...header(), docId, diskToken, leaseEpoch, baseRev: rev, editSeq: 1, content: '待恢复' }) }
  catch (e) { observed = errorCode(e) }
  expect(observed).toBe(expected)
  expect(readFileSync(path, 'utf8')).toBe('')
  reopen()
  expect(lib.open({ ...header(), docId, writable: true }).draft?.content).toBe('待恢复')
})

test('外部原子替换后保留双方，旧身份草稿只用于冲突恢复', () => {
  const { save, docId, path, parentId } = init()
  writeFileSync(path + '.tmp', '外部丙')
  renameSync(path + '.tmp', path)
  lib.scan()
  expect(() => lib.save(save)).toThrow('CONFLICT')
  lib.draft({ ...save, ...header() })
  const replacement = lib.list(parentId).items[0]
  expect(replacement.id).not.toBe(docId)
  expect(lib.open({ ...header(), docId: replacement.id, writable: true }).draft?.baseRev).toBe(0)
  lib.create({ ...header(), docId, parentId, name: '本地.txt', content: save.content })
  expect(readFileSync(path, 'utf8')).toBe('外部丙')
  expect(readFileSync(join(root, 'Java', '本地.txt'), 'utf8')).toBe('线程池参数')
})

test('稍后处理的旧草稿不会被新编辑会话的保存清除', () => {
  const { save, docId, path } = init()
  lib.draft(save)
  reopen()
  const { draft, rev, diskToken, leaseEpoch } = lib.open({ ...header(), docId, writable: true })
  expect(draft?.content).toBe(save.content)
  lib.save({ ...header(), docId, baseRev: rev, diskToken, leaseEpoch, editSeq: 42, content: '另一次编辑' })
  expect(readFileSync(path, 'utf8')).toBe('另一次编辑')
  reopen()
  expect(lib.open({ ...header(), docId, writable: true }).draft?.content).toBe(save.content)
})

import { changeTree, historyList, historyRead, trashList } from '../src/tree'

test('移动改名、访达改名、目录废纸篓与还原保留原 ID，重名不覆盖', () => {
  const { save, docId, parentId } = init()
  const { rev } = lib.save(save)
  const move = { ...header(), id: docId, baseRev: rev, name: '改名.txt', parentId }
  changeTree(lib, 'move', move)
  expect(changeTree(lib, 'move', move).entry.id).toBe(docId)
  expect(lib.entry(docId).path).toBe('Java/改名.txt')
  renameSync(join(root, 'Java'), join(root, '课程'))
  lib.scan()
  expect(lib.entry(docId).path).toBe('课程/改名.txt')
  expect(() => changeTree(lib, 'move', { ...header(), id: parentId, parentId, name: '循环', baseRev: lib.entry(parentId).rev })).toThrow('UNSAFE_PATH')
  changeTree(lib, 'trash', { ...header(), id: parentId, baseRev: lib.entry(parentId).rev })
  reopen()
  expect(trashList(lib).items).toMatchObject([{ id: parentId, path: '课程' }])
  expect(() => lib.entry(docId)).toThrow('NOT_FOUND')
  mkdirSync(join(root, '课程'))
  expect(() => changeTree(lib, 'restore', { ...header(), id: parentId })).toThrow('NAME_EXISTS')
  changeTree(lib, 'restore', { ...header(), id: parentId, name: '课程 2' })
  expect(lib.entry(docId).path).toBe('课程 2/改名.txt')
  expect(readFileSync(lib.pathFor(docId), 'utf8')).toBe(save.content)
  expect(historyRead(lib, docId, historyList(lib, docId).items[0].id)).toMatchObject({ content: '' })
})

test('纯逻辑脑图不被目录扫描清除，可移动至废纸篓和恢复', () => {
  const id = 'map_' + randomUUID()
  lib.db.prepare("INSERT INTO entries VALUES(?,?,?,?,'map',?,NULL,1,0,'live')").run(id, lib.rootId, '课程图', '课程图', id)
  lib.scan()
  expect(lib.entry(id).kind).toBe('map')
  changeTree(lib, 'trash', { ...header(), id, baseRev: 1 })
  expect(lib.list(lib.rootId).items).toHaveLength(0)
  changeTree(lib, 'restore', { ...header(), id })
  reopen()
  expect(lib.list(lib.rootId).items[0].id).toBe(id)
})

test('关闭标签后新窗口获得租约，迟到关闭和旧窗口写入不会影响新会话', () => {
  const { save, docId } = init()
  const other = { ...header(), sessionId: randomUUID(), docId, writable: true }
  expect(lib.open(other).readOnly).toBe(true)
  const release = { ...header(), docId, leaseEpoch: save.leaseEpoch }
  lib.releaseDocument(release)
  const active = lib.open(other)
  expect(active.readOnly).toBe(false)
  expect(lib.releaseDocument(release).done).toBe(true)
  expect(() => lib.save(save)).toThrow('LEASE_EXPIRED')
  expect(lib.save({ ...save, sessionId: other.sessionId, leaseEpoch: active.leaseEpoch, diskToken: active.diskToken }).rev).toBe(2)
})

test('唤醒复核移出后改名返回的目录及脑图，原件回归旧身份，同名副本保持独立', () => {
  const { docId, parentId, save } = init()
  lib.save(save)
  const map = randomUUID()
  lib.db.prepare("INSERT INTO entries VALUES(?,?,?,?,'map',?,NULL,1,0,'live')").run(map, parentId, '课程图', '课程图', map)
  renameSync(join(root, 'Java'), join(temp, '移出'))
  expect(lib.scan(true)).toBe(true)
  expect(lib.scan(true)).toBe(false)
  expect(trashList(lib).items).toHaveLength(0)
  expect(lib.db.prepare("SELECT id FROM entries WHERE id=? AND state='live'").get(map)).toBeUndefined()
  mkdirSync(join(root, 'Java'))
  writeFileSync(join(root, 'Java', '运行记录.txt'), save.content)
  lib.scan(true)
  const replacement = lib.list(lib.rootId).items[0]
  expect(replacement.id).not.toBe(parentId)
  const replacementFile = lib.list(replacement.id).items
  expect(replacementFile).toHaveLength(1)
  expect(replacementFile[0].id).not.toBe(docId)
  renameSync(join(temp, '移出'), join(root, '原件'))
  expect(lib.scan(true)).toBe(true)
  expect(lib.entry(map).path).toBe('原件/课程图')
  expect(lib.entry(docId).path).toBe('原件/运行记录.txt')
  expect(historyList(lib, docId).items).toHaveLength(1)
  expect(historyList(lib, replacementFile[0].id).items).toHaveLength(0)
  expect(lib.scan(true)).toBe(false)
})
