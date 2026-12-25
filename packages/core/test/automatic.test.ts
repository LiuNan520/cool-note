import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { BackupSchedule, type AuthorizedRoot } from '../../../apps/desktop/src/main/schedule'
import { identity } from '../src/files'
import { createPoint, listPoints } from '../src/incremental'
import { Vault } from '../src/vault'

let temp: string, file: string, repository: string, auth: AuthorizedRoot
beforeEach(() => {
  temp = mkdtempSync(join(import.meta.dirname, '.sample-'))
  const root = join(temp, '课程')
  repository = join(temp, '备份')
  file = join(temp, 'plan.json')
  mkdirSync(root)
  mkdirSync(repository)
  const vault = new Vault(root, join(temp,'userData'), 'create')
  auth = { root, rootId: identity(root), vaultId: vault.vaultId }
  vault.close()
})
afterEach(() => { rmSync(temp, { recursive: true, force: true }) })

test('首轮创建、重启、延迟执行、外接盘离线、同名新卷阻止、恢复补做、停用', async () => {
  const run = vi.fn(async () => { await createPoint(auth.root, repository) })
  const notify = vi.fn()
  let plans = new BackupSchedule(file, run, notify)
  expect(plans.status(auth).enabled).toBe(false)
  const first = await plans.select(auth, repository, false)
  expect(first.lastAt).toBeGreaterThan(0)
  expect(listPoints(repository)).toHaveLength(1)
  expect(first.nextAt).toBe(first.lastAt! + 24 * 60 * 60 * 1000)
  plans = new BackupSchedule(file, run, notify)
  await plans.tick(first.nextAt! - 1)
  expect(run).toHaveBeenCalledTimes(1)
  const offline = join(temp, '离线')
  renameSync(repository, offline)
  await plans.tick(first.nextAt!)
  expect(plans.status(auth)).toMatchObject({ lastError: 'OFFLINE', lastAt: first.lastAt })
  mkdirSync(repository)
  await plans.tick(first.nextAt! + 60_000)
  expect(readdirSync(repository)).toEqual([])
  expect(run).toHaveBeenCalledTimes(1)
  expect(notify).toHaveBeenCalledTimes(1)
  rmSync(repository, { recursive: true })
  renameSync(offline, repository)
  await plans.tick(first.nextAt! + 3600_000)
  expect(run).toHaveBeenCalledTimes(2)
  expect(plans.status(auth).lastError).toBeUndefined()
  plans.disable(auth)
  await new BackupSchedule(file, run, notify).tick(Number.MAX_SAFE_INTEGER)
  expect(run).toHaveBeenCalledTimes(2)
})
test('拒绝库内目标，重复运行受限，授权失效后不沿用旧目录', async () => {
  const run = vi.fn(async () => Promise.resolve())
  const plans = new BackupSchedule(file, run, vi.fn())
  await expect(plans.select(auth, auth.root, true)).rejects.toThrow('UNSAFE_PATH')
  const task = plans.select(auth, repository, false)
  await expect(plans.run(auth)).rejects.toThrow('BUSY')
  await task
  const oldRoot = join(temp, '之前')
  renameSync(auth.root, oldRoot)
  mkdirSync(auth.root)
  const result = await plans.run(auth)
  expect(result.lastError).toBe('OFFLINE')
  expect(run).toHaveBeenCalledTimes(1)
  expect(plans.status({ ...auth, rootId: identity(auth.root) }).enabled).toBe(false)
})
