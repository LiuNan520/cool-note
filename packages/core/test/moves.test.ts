import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Vault } from '../src/vault'
import { changeTree } from '../src/tree'

let temp: string, root: string, lib: Vault
const head = () => ({ protocol: 1 as const, sessionId: 'window', requestId: randomUUID(), opId: randomUUID() })

beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.sample-'))
  root = join(temp, '资料')
  mkdirSync(root)
  writeFileSync(join(root, '原件.txt'), '本地内容')
  lib = new Vault(root, join(temp, 'local'), 'open')
})
afterEach(() => {
  vi.restoreAllMocks()
  lib.close()
  rmSync(temp, { recursive: true, force: true })
})

test('移动意图记录后出现同名目标，两份文件均不覆盖', () => {
  const original = lib.list(lib.rootId).items[0]
  const target = join(root, '新名.txt')
  const prepare = lib.db.prepare.bind(lib.db)
  vi.spyOn(lib.db, 'prepare').mockImplementation(sql => {
    const stmt = prepare(sql)
    if (sql.includes('INSERT INTO journal') && sql.includes('moving')) {
      const run = stmt.run.bind(stmt)
      stmt.run = ((...args: Parameters<typeof run>) => {
        const result = run(...args)
        writeFileSync(target, '外部内容', { flag: 'wx' })
        return result
      }) as typeof stmt.run
    }
    return stmt
  })
  const move = { ...head(), id: original.id, parentId: lib.rootId, name: '新名.txt', baseRev: original.rev }
  expect(() => changeTree(lib, 'move', move)).toThrow()
  expect(lib.status(move.opId).state).toBe('conflict')
  expect(readFileSync(target, 'utf8')).toBe('外部内容')
  expect(readFileSync(lib.pathFor(original.id), 'utf8')).toBe('本地内容')
})

test('目标拒绝移动后再被回收，残留移动记录独立转冲突，不影响重开', () => {
  const original = lib.list(lib.rootId).items[0]
  const folder = lib.create({ ...head(), name: '临时', kind: 'folder', parentId: lib.rootId }).entry
  const move = { ...head(), id: original.id, parentId: folder.id, name: '新名.txt', baseRev: original.rev }
  const path = lib.pathFor(folder.id)
  chmodSync(path, 0o555)
  try {
    // On privileged CI runners, a competing destination also makes this operation fail.
    if (process.getuid?.() === 0) writeFileSync(join(path, move.name), '外部内容')
    expect(() => changeTree(lib, 'move', move)).toThrow()
  } finally { chmodSync(path, 0o755) }
  if (process.getuid?.() !== 0) expect(lib.status(move.opId).state).toBe('conflict')
  changeTree(lib, 'trash', { ...head(), id: folder.id, baseRev: folder.rev })
  lib.db.prepare("UPDATE journal SET state='moving' WHERE opId=?").run(move.opId)
  lib.close()
  lib = new Vault(root, join(temp, 'local'), 'open')
  expect(lib.entry(original.id).name).toBe('原件.txt')
  if (process.getuid?.() !== 0) expect(lib.status(move.opId).state).toBe('conflict')
})
