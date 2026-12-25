import { randomUUID } from 'node:crypto'
import { existsSync, renameSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import type { AutoBackupStatus, ErrorCode } from '@cool-note/contracts'
import { outsideVault } from '../../../../packages/core/src/backup'
import { errorCode, fail, identity, readBytes, syncDirectory, validateDirectory, writeNew } from '../../../../packages/core/src/files'

const planSchema = z.object({
  root: z.string(), rootId: z.string(), vaultId: z.string().uuid(), repository: z.string(), targetId: z.string(),
  includeTrash: z.boolean(), nextAt: z.number(), lastAt: z.number().optional(), lastError: z.string().optional(),
})
export type Plan = z.infer<typeof planSchema>
export type AuthorizedRoot = Pick<Plan, 'root'|'rootId'|'vaultId'>

export function checkPlan(plan: Plan) {
  if (identity(validateDirectory(plan.root)) !== plan.rootId ||
      identity(validateDirectory(plan.repository)) !== plan.targetId) fail('OFFLINE')
  outsideVault(plan.repository)
  const dir = validateDirectory(join(plan.root, '.coolnote'))
  const file = readBytes(join(dir, 'manifest.json'), 16384)
  if (JSON.parse(file.bytes.toString()).vaultId !== plan.vaultId) fail('OFFLINE')
}

export class BackupSchedule {
  private readonly plans = new Map<string, Plan>()
  private readonly running = new Set<string>()
  constructor(private readonly file: string, private readonly execute: (plan: Plan) => Promise<void>,
    private readonly notify: (code: ErrorCode) => void) {
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readBytes(file, 2 * 1024 * 1024).bytes.toString())
        for (const plan of z.array(planSchema).parse(data)) this.plans.set(plan.root, plan)
      } catch { notify('INVALID_FORMAT') }
    }
  }
  private persist() {
    const staging = this.file + '.' + randomUUID()
    writeNew(staging, JSON.stringify([...this.plans.values()]))
    renameSync(staging, this.file)
    syncDirectory(dirname(this.file))
  }
  private selected(auth: AuthorizedRoot) {
    const plan = this.plans.get(auth.root)
    return plan?.vaultId === auth.vaultId && plan.rootId === auth.rootId ? plan : undefined
  }
  status(auth: AuthorizedRoot): AutoBackupStatus {
    const plan = this.selected(auth)
    if (!plan) return { enabled: false, running: false, includeTrash: false }
    return { enabled: true, running: this.running.has(plan.root), location: basename(plan.repository),
      lastAt: plan.lastAt, nextAt: plan.nextAt, lastError: plan.lastError as ErrorCode | undefined, includeTrash: plan.includeTrash }
  }
  async select(auth: AuthorizedRoot, repository: string, includeTrash: boolean) {
    if (this.running.has(auth.root)) fail('BUSY')
    const plan = { ...auth, repository, targetId: identity(repository), includeTrash, nextAt: 0 }
    checkPlan(plan)
    const previous = this.plans.get(auth.root)
    this.plans.set(auth.root, plan)
    try { this.persist() } catch (error) {
      if (previous) this.plans.set(auth.root, previous)
      else this.plans.delete(auth.root)
      throw error
    }
    return this.run(auth)
  }
  disable(auth: AuthorizedRoot) {
    if (this.selected(auth)) {
      this.plans.delete(auth.root)
      this.persist()
    }
    return this.status(auth)
  }
  async run(auth: AuthorizedRoot) {
    const plan = this.selected(auth)
    if (!plan) fail('NOT_FOUND')
    if (this.running.has(plan.root)) fail('BUSY')
    this.running.add(plan.root)
    try {
      checkPlan(plan)
      await this.execute(plan)
      checkPlan(plan)
      plan.lastAt = Date.now()
      plan.nextAt = plan.lastAt + 24 * 3600_000
      delete plan.lastError
    } catch (error) {
      const code = errorCode(error)
      if (plan.lastError !== code && this.selected(auth) === plan) this.notify(code)
      plan.lastError = code
      plan.nextAt = Date.now() + 5 * 60_000
    } finally {
      this.running.delete(plan.root)
      if (this.selected(auth) === plan) this.persist()
    }
    return this.status(auth)
  }
  async tick(now = Date.now()) {
    for (const plan of this.plans.values()) {
      if (plan.nextAt <= now && !this.running.has(plan.root)) {
        try { await this.run(plan) } catch (error) { this.notify(errorCode(error)) }
      }
    }
  }
}
