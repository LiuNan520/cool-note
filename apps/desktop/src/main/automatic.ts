import { app, dialog, Notification, powerMonitor, utilityProcess, type BrowserWindow } from 'electron'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { AutoBackupStatus, ErrorCode, RequestOf } from '@cool-note/contracts'
import { fail, VaultError } from '../../../../packages/core/src/files'
import { BackupSchedule, type AuthorizedRoot, type Plan } from './schedule'

function execute(plan: Plan) {
  return new Promise<void>((resolve, reject) => {
    const worker = utilityProcess.fork(join(__dirname, 'service.cjs'), [], { serviceName: 'Cool Note Backup' })
    worker.on('message', (result: { error?: ErrorCode }) => {
      if (result.error) reject(new VaultError(result.error))
      else resolve()
      worker.kill()
    })
    worker.once('exit', () => reject(new VaultError('SERVICE_DOWN')))
    worker.postMessage({ scheduledBackup: plan })
  })
}

function notify(code: ErrorCode) {
  if (!Notification.isSupported()) return
  const reason = code === 'NO_SPACE' ? '备份位置空间不足。' :
    code === 'OFFLINE' ? '原目录或备份磁盘暂不可用。' :
    code === 'PERMISSION_DENIED' ? '请重新授权备份目录。' : '本次未能完成备份。'
  new Notification({ title: 'Cool Note 自动备份待处理', body: reason + '请在备份中心查看，应用稍后会重试。' }).show()
}

let schedule: BackupSchedule
const requests = new Map<string, { key: string; job: Promise<AutoBackupStatus> }>()
export function startSchedule() {
  schedule = new BackupSchedule(join(app.getPath('userData'), 'backup-plans.json'), execute, notify)
  const check = () => { void schedule.tick() }
  powerMonitor.on('resume', check)
  setInterval(check, 60_000).unref()
  check()
}
export function forgetPlan(auth: AuthorizedRoot) { schedule.disable(auth) }
export function planStatus(auth: AuthorizedRoot) { return schedule.status(auth) }
export function updatePlan(win: BrowserWindow, auth: AuthorizedRoot, req: RequestOf<'transfer.schedule'>,
  stillCurrent: () => boolean) {
  const id = req.sessionId + ':' + req.opId
  const key = JSON.stringify([req.action, req.includeTrash])
  const prior = requests.get(id)
  if (prior) {
    if (prior.key !== key) fail('OP_MISMATCH')
    return prior.job
  }
  const job = (async () => {
    if (req.action === 'disable') return schedule.disable(auth)
    if (req.action === 'run') return schedule.run(auth)
    const choice = await dialog.showOpenDialog(win, {
      title: '选择库外文件夹，用于每日自动增量备份', buttonLabel: '启用每日备份',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (choice.canceled || !choice.filePaths.length || win.isDestroyed()) fail('CANCELLED')
    if (!stillCurrent()) fail('LEASE_EXPIRED')
    return schedule.select(auth, realpathSync.native(choice.filePaths[0]), req.includeTrash ?? false)
  })()
  requests.set(id, { key, job })
  if (requests.size > 100) requests.delete(requests.keys().next().value!)
  return job
}
