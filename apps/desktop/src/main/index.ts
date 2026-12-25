import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, utilityProcess } from 'electron'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { failure, schemas, success, type Method, type Reply, type VaultEvent } from '@cool-note/contracts'
import { errorCode, identity } from '../../../../packages/core/src/files'

const origin = 'app://cool-note'
const home = origin + '/index.html'
const assets = join(__dirname, 'renderer')
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }])
type Grant = { id: string; mode: 'create' | 'open'; root: string; identity: string; expires: number }
type Client = { win: BrowserWindow; grant?: Grant; sessionId?: string; closing?: string; opening?: boolean }
const clients = new Map<number, Client>()
let service: Electron.UtilityProcess | undefined
const pending = new Map<string, (reply?: Reply<Method>) => void>()

function localService() {
  if (service) return service
  const child = utilityProcess.fork(join(__dirname, 'service.cjs'), [], { serviceName: 'Cool Note Library' })
  child.on('message', (msg: { id: string; reply?: Reply<Method>; event?: VaultEvent }) => {
    if (msg.event) {
      for (const c of clients.values()) {
        if (c.sessionId === msg.event.sessionId) c.win.webContents.send('cool:event', msg.event)
      }
    } else pending.get(msg.id)?.(msg.reply)
  })
  child.on('exit', () => {
    service = undefined
    for (const complete of pending.values()) complete()
    for (const c of clients.values()) {
      if (c.sessionId) c.win.webContents.send('cool:event', { type: 'service-down', sessionId: c.sessionId, seq: 0 })
      c.sessionId = undefined
    }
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
        root: grant.root, identity: grant.identity, dataDir: realpathSync.native(app.getPath('userData'))
      } })
    } catch { pending.get(id)?.() }
  })
}
function trusted(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  const client = clients.get(event.sender.id)
  if (client && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === home) return client
}
function handle(method: Method) {
  ipcMain.handle('cool:' + method, async (event, input) => {
    const parsed = schemas[method].safeParse(input)
    if (!parsed.success) return failure(method, '', 'INVALID_REQUEST')
    const req = parsed.data
    const client = trusted(event)
    if (!client) return failure(method, req.requestId, 'PERMISSION_DENIED')
    try {
      if (method === 'vault.choose' && 'mode' in req) {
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
        if (client.opening) return failure(method, req.requestId, 'BUSY')
        client.opening = true
        try {
          const res = await send(method, req, grant)
          if (res.ok && 'sessionId' in res.data) {
            if (client.sessionId) service?.postMessage({ release: client.sessionId })
            client.sessionId = res.data.sessionId
            if (client.win.isDestroyed()) service?.postMessage({ release: client.sessionId })
          }
          return res
        } finally { client.opening = false }
      }
      if (!('sessionId' in req) || req.sessionId !== client.sessionId || client.opening)
        return failure(method, req.requestId, 'LEASE_EXPIRED')
      return await send(method, req)
    } catch (error) { return failure(method, req.requestId, errorCode(error)) }
  })
}

function newWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 820, minHeight: 540,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    title: 'Cool Note', backgroundColor: '#f8f9fb', autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, webviewTag: false }
  })
  const id = win.webContents.id
  const client: Client = { win }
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
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
      { label: '文件', submenu: [
        { label: '新建窗口', accelerator: 'CommandOrControl+Shift+N', click: newWindow },
        { label: '关闭窗口', role: 'close', accelerator: 'CommandOrControl+Shift+W' }
      ] },
      { role: 'editMenu', label: '编辑' },
      { role: 'windowMenu', label: '窗口' }
    ]))
    newWindow()
  })
}
