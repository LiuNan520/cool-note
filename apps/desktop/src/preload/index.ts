import { contextBridge, ipcRenderer } from 'electron'
import { failure, schemas, type Bridge, type Method, type VaultEvent } from '@cool-note/contracts'

const calls: Record<string, Record<string, unknown>> = {}
for (const method of Object.keys(schemas) as Method[]) {
  if (method === 'events.subscribe') continue
  const [group, name] = method.split('.')
  ;(calls[group] ??= {})[name] = async (input: unknown) => {
    const parsed = schemas[method].safeParse(input)
    if (!parsed.success) return failure(method, '', 'INVALID_REQUEST')
    try { return await ipcRenderer.invoke('cool:' + method, parsed.data) }
    catch { return failure(method, parsed.data.requestId, 'SERVICE_DOWN') }
  }
}

const guards = new Set<() => Promise<boolean>>()
ipcRenderer.on('cool:closing', async (_event, id: string) => {
  let allow = true
  try {
    for (const check of guards) {
      if (!await check()) { allow = false; break }
    }
  } catch { allow = false }
  ipcRenderer.send('cool:closed', id, allow)
})

const events: Bridge['events'] = {
  subscribe(input, listener) {
    const req = schemas['events.subscribe'].parse(input)
    const handler = (_event: Electron.IpcRendererEvent, message: VaultEvent) => {
      if (message.sessionId === req.sessionId) listener(message)
    }
    ipcRenderer.on('cool:event', handler)
    void ipcRenderer.invoke('cool:events.subscribe', req).catch(() => {
      listener({ sessionId: req.sessionId, type: 'service-down', seq: req.afterSeq })
    })
    return () => { ipcRenderer.removeListener('cool:event', handler) }
  }
}
const lifecycle: Bridge['lifecycle'] = {
  onClose(listener) { guards.add(listener); return () => { guards.delete(listener) } }
}
const onCommand: Bridge['system']['onCommand'] = listener => {
  const handler = (_event: Electron.IpcRendererEvent, command: string) => listener(command)
  ipcRenderer.on('cool:command', handler)
  return () => { ipcRenderer.removeListener('cool:command', handler) }
}
contextBridge.exposeInMainWorld('coolNote', { ...calls, system: { ...calls.system, onCommand }, events, lifecycle })
