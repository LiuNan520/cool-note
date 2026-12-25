import { app, BrowserWindow, dialog, ipcMain, shell, net, powerMonitor, protocol, session, utilityProcess } from 'electron'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { failure, schemas, success, type Method, type Reply, type VaultEvent, type VaultSession, type DataOf } from '@cool-note/contracts'
import type { ResumeLease, ResumeSession } from '../../../../packages/core/src/vault'
import { errorCode, identity } from '../../../../packages/core/src/files'

import { recent, remember, forget, authorize } from './recent'
import { startSchedule, planStatus, updatePlan, forgetPlan } from './automatic'
import { installMenu } from './menu'
import { transfer } from '../../../../packages/extras/src/system'

const origin = 'app://cool-note'
const home = origin + '/index.html'
const assets = join(__dirname, 'renderer')
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }])
type Grant = { id: string; mode: 'create' | 'open'; root: string; identity: string; expires: number; vaultId?: string; resume?: ResumeSession }
type Client = { win: BrowserWindow; leases: Map<string,ResumeLease>; offline?: boolean; grant?: Grant; sessionId?: string; closing?: string; opening?: boolean; root?: string; identity?: string; initial?: DataOf<'system.initial'> }
const clients = new Map<number, Client>()
let service: Electron.UtilityProcess | undefined
let restoring: Promise<void> | undefined
let restarts: number[] = []
const pending = new Map<string, (reply?: Reply<Method>) => void>()

function localService() {
  if (service) return service
  const child = utilityProcess.fork(join(__dirname, 'service.cjs'), [], { serviceName: 'Cool Note Library' })
  child.on('message', (msg: { id: string; reply?: Reply<Method>; event?: VaultEvent; sessionId?: string; docId?: string; hint?: ResumeLease }) => {
    if (msg.sessionId && msg.docId) {
      // Capability material is never part of the renderer reply.
      for (const c of clients.values()) {
        if (c.sessionId !== msg.sessionId) continue
        if (msg.hint) c.leases.set(msg.docId, msg.hint)
        else c.leases.delete(msg.docId)
      }
    } else if (msg.event) {
      for (const c of clients.values()) {
        if (c.sessionId === msg.event.sessionId) c.win.webContents.send('cool:event', msg.event)
      }
    } else pending.get(msg.id)?.(msg.reply)
  })
  child.on('exit', () => {
    service = undefined
    for (const complete of pending.values()) complete()
    if (quitting) return
    const attached = [...clients.values()].filter(c => c.sessionId && !c.win.isDestroyed())
    for (const client of attached) {
      client.offline = true
      client.win.webContents.send('cool:event', { type: 'service-down', sessionId: client.sessionId, seq: 0 })
    }
    restarts = restarts.filter(t => t > Date.now() - 60_000)
    if (!attached.length || restoring || restarts.length >= 3) return
    restarts.push(Date.now())
    restoring = Promise.allSettled(attached.map(restoreSession)).then(() => { restoring = undefined })
  })
  service = child
  return child
}
function send(method: Method, input: { requestId: string }, grant?: Grant) {
  const child = localService()
  const id = randomUUID()
  return new Promise<Reply<Method>>(resolve => {
    pending.set(id, reply => {
      pending.delete(id)
      resolve(reply ?? failure(method, input.requestId, 'SERVICE_DOWN'))
    })
    try {
      child.postMessage({ method, input, id, grant: grant && {
        root: grant.root, identity: grant.identity, resume: grant.resume, expectedId: grant.vaultId, dataDir: realpathSync.native(app.getPath('userData'))
      } })
    } catch { pending.get(id)?.() }
  })
}
async function restoreSession(client: Client) {
  const { root, identity: rootIdentity, sessionId } = client
  const vaultId = client.initial?.session?.vaultId
  if (!root || !rootIdentity || !sessionId || !vaultId) return
  const req = { protocol: 1, requestId: randomUUID(), mode: 'open', grantId: randomUUID() }
  const result = await send('vault.open', req, {
    id: req.grantId, mode: 'open', expires: Date.now() + 30_000, root, identity: rootIdentity, vaultId,
    resume: { vaultId, sessionId, leases: [...client.leases.values()] },
  })
  if (!result.ok || !('sessionId' in result.data)) return
  if (client.win.isDestroyed() || client.sessionId !== sessionId) {
    service?.postMessage({ release: sessionId })
    return
  }
  client.offline = false
  client.win.webContents.send('cool:event', { sessionId, type: 'recovered', seq: result.data.seq })
}
function trusted(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  const client = clients.get(event.sender.id)
  if (client && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === home) return client
}
async function bind(client: Client, grant: Grant, requestId: string, name?: string) {
  if (client.opening) return failure('vault.open', requestId, 'BUSY')
  client.opening = true
  try {
    const req = { protocol: 1, requestId, mode: grant.mode, grantId: grant.id, name }
    const res = await send('vault.open', req, grant)
    if (res.ok && 'sessionId' in res.data) {
      if (client.sessionId) service?.postMessage({ release: client.sessionId })
      const session = res.data as VaultSession
      client.offline = false
      client.leases.clear()
      client.sessionId = session.sessionId
      client.initial = { session }
      client.root = grant.root
      client.identity = grant.identity
      if (client.win.isDestroyed()) service?.postMessage({ release: client.sessionId })
      else {
        try { remember({ root: grant.root, identity: grant.identity, name: session.name, vaultId: session.vaultId }) }
        catch { /* A recent-list failure does not revoke a live library. */ }
      }
    }
    return res
  } finally { client.opening = false }
}
function handle(method: Method) {
  ipcMain.handle('cool:' + method, async (event, input) => {
    const parsed = schemas[method].safeParse(input)
    if (!parsed.success) return failure(method, '', 'INVALID_REQUEST')
    const req = parsed.data
    const client = trusted(event)
    if (!client) return failure(method, req.requestId, 'PERMISSION_DENIED')
    try {
      if (restoring) await restoring
      if (method === 'system.initial') return success(method, req.requestId, client.initial ?? {})
      if (method === 'vault.recent') return success(method, req.requestId, {
        items: recent().map(({ id, name }) => ({ id, name }))
      })
      if (method === 'vault.forget') {
        const id = schemas[method].parse(input).id
        const record = recent().find(v => v.id === id)
        if (record) forgetPlan({ root: record.root, rootId: record.identity, vaultId: record.vaultId })
        forget(id)
        return success(method, req.requestId, { done: true })
      }
      if (method === 'vault.reopen') {
        const id = schemas[method].parse(input).id
        const selected = authorize(recent().find(v => v.id === id))
        client.grant = undefined
        return await bind(client, { ...selected, mode: 'open', expires: Date.now() + 5000 }, req.requestId)
      }
      if (method === 'vault.choose') {
        const req = schemas[method].parse(input)
        client.grant = undefined
        const chosen = await dialog.showOpenDialog(client.win, {
          title: req.mode === 'create' ? '选择空文件夹新建笔记库' : '选择本地笔记库',
          properties: ['openDirectory', 'createDirectory']
        })
        if (chosen.canceled || !chosen.filePaths.length) return failure(method, req.requestId, 'CANCELLED')
        const root = realpathSync.native(chosen.filePaths[0])
        const id = randomUUID()
        client.grant = { id, root, mode: req.mode, identity: identity(root), expires: Date.now() + 300_000 }
        return success(method, req.requestId, { grantId: id, displayName: basename(root) })
      }
      if (method === 'vault.open') {
        const req = schemas[method].parse(input)
        const grant = client.grant
        client.grant = undefined
        if (!grant || grant.mode !== req.mode || grant.id !== req.grantId || Date.now() >= grant.expires)
          return failure(method, req.requestId, 'PERMISSION_DENIED')
        return await bind(client, grant, req.requestId, req.name)
      }
      if (method === 'transfer.restore') return await transfer(client.win, method, req)
      if (!('sessionId' in req) || req.sessionId !== client.sessionId || client.opening)
        return failure(method, req.requestId, 'LEASE_EXPIRED')
      if (client.offline) return failure(method, req.requestId, 'SERVICE_DOWN')
      if (method === 'document.save') {
        const save = schemas[method].parse(input)
        const hint = client.leases.get(save.docId)
        if (hint?.lease.epoch === save.leaseEpoch) hint.pendingOp = save.opId
      }
      if (method === 'transfer.plan' || method === 'transfer.schedule') {
        if (!client.root || !client.identity || !client.initial?.session) return failure(method, req.requestId, 'OFFLINE')
        const auth = { root: client.root, rootId: client.identity, vaultId: client.initial.session.vaultId }
        const status = method === 'transfer.plan' ? planStatus(auth)
          : await updatePlan(client.win, auth, schemas[method].parse(input), () => client.sessionId === req.sessionId && !client.opening)
        return success(method, req.requestId, status)
      }
      if (method.startsWith('transfer.')) {
        if (!client.root || identity(client.root) !== client.identity) return failure(method, req.requestId, 'OFFLINE')
        return await transfer(client.win, method, req, client.root)
      }
      const res = await send(method, req)
      if (res.ok && method === 'system.reveal' && 'filePath' in res.data) {
        shell.showItemInFolder(String(res.data.filePath))
        return success(method, req.requestId, { done: true })
      }
      if (res.ok && method === 'system.newWindow' && 'session' in res.data) {
        newWindow(res.data as DataOf<'system.initial'>, client)
        return success(method, req.requestId, { done: true })
      }
      return res
    } catch (error) { return failure(method, req.requestId, errorCode(error)) }
  })
}

function newWindow(initial?: DataOf<'system.initial'>, parent?: Client) {
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 820, minHeight: 540,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    title: 'Cool Note', backgroundColor: '#f8f9fb', autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, webviewTag: false }
  })
  const id = win.webContents.id
  const client: Client = { win, initial, leases: new Map(), sessionId: initial?.session?.sessionId, root: parent?.root, identity: parent?.identity }
  clients.set(id, client)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('will-attach-webview', event => event.preventDefault())
  win.on('close', event => {
    if (win.webContents.getURL() !== home || win.webContents.isCrashed()) return
    event.preventDefault()
    if (!client.closing) {
      client.closing = randomUUID()
      win.webContents.send('cool:closing', client.closing)
    }
  })
  win.on('closed', () => {
    clients.delete(id)
    if (client.sessionId) service?.postMessage({ release: client.sessionId })
  })
  void win.loadURL(home)
}
let quitting = false
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return newWindow()
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  app.on('before-quit', () => { quitting = true })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' || quitting) app.quit() })
  app.on('will-quit', () => service?.kill())
  app.on('activate', () => { if (!clients.size) newWindow() })
  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_web, _permission, allow) => allow(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_request, done) => done({ cancel: true }))
    protocol.handle('app', request => {
      const url = new URL(request.url)
      const path = resolve(assets, '.' + decodeURIComponent(url.pathname))
      if (url.host !== 'cool-note' || !path.startsWith(assets + sep)) return new Response(null, { status: 403 })
      return net.fetch(pathToFileURL(path).href)
    })
    for (const method of Object.keys(schemas) as Method[]) handle(method)
    ipcMain.on('cool:closed', (event, id, allow) => {
      const client = trusted(event)
      if (!client || !client.closing || client.closing !== id) return
      client.closing = undefined
      if (allow === true) client.win.destroy()
      else quitting = false
    })
    powerMonitor.on('resume', () => service?.postMessage({ rescan: true }))
    startSchedule()
    installMenu(() => newWindow())
    newWindow()
  })
}
