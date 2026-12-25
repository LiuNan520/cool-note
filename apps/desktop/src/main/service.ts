import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { failure, schemas, success, type Method, type VaultEvent } from '@cool-note/contracts'
import { Vault } from '../../../../packages/core/src/vault'
import { errorCode, fail, identity } from '../../../../packages/core/src/files'

const port = process.parentPort
type Library = { vault: Vault; watcher?: FSWatcher; timer?: NodeJS.Timeout }
const sessions = new Map<string, Library>()
function release(sessionId: string) {
  const library = sessions.get(sessionId)
  if (!library) return
  sessions.delete(sessionId)
  library.vault.release(sessionId)
  if (![...sessions.values()].includes(library)) {
    clearTimeout(library.timer)
    library.watcher?.close()
    library.vault.close()
  }
}
function broadcast(lib: Library, event: Omit<VaultEvent, 'sessionId' | 'seq'>) {
  for (const [sessionId, l] of sessions) {
    if (l === lib) port.postMessage({ event: { ...event, sessionId, seq: lib.vault.seq } })
  }
}
function observe(lib: Library) {
  try {
    lib.watcher = watch(lib.vault.root, { recursive: true }, (_type, path) => {
      if (path?.startsWith('.coolnote/')) return
      clearTimeout(lib.timer)
      lib.timer = setTimeout(() => {
        try {
          if (lib.vault.scan()) broadcast(lib, { type: 'changed' })
        } catch { broadcast(lib, { type: 'offline' }) }
      }, 200)
    })
    lib.watcher.on('error', () => broadcast(lib, { type: 'offline' }))
  } catch { /* Manual listing and save-time fingerprint checks remain available. */ }
}
type Call = {
  id: string; method: Method; input: unknown; grant?: { root: string; identity: string; dataDir: string }
}
function execute({ method, input, grant }: Call) {
  const parsed = schemas[method].safeParse(input)
  if (!parsed.success) return failure(method, '', 'INVALID_REQUEST')
  const req = parsed.data
  try {
    if (method === 'vault.open' && grant) {
      const req = schemas[method].parse(input)
      if (identity(grant.root) !== grant.identity) fail('OFFLINE')
      let lib = [...sessions.values()].find(l => l.vault.root === grant.root)
      if (lib) {
        if (req.mode === 'create') fail('NAME_EXISTS')
        lib.vault.checkRoot()
      } else {
        lib = { vault: new Vault(grant.root, grant.dataDir, req.mode, req.name) }
        observe(lib)
      }
      const sessionId = randomUUID()
      sessions.set(sessionId, lib)
      return success(method, req.requestId, lib.vault.session(sessionId))
    }
    if (!('sessionId' in req)) fail('PERMISSION_DENIED')
    const lib = sessions.get(req.sessionId)
    if (!lib) fail('LEASE_EXPIRED')
    const { vault } = lib
    vault.checkRoot()
    const before = vault.seq
    const dispatch = () => {
      switch (method) {
        case 'tree.listChildren': {
          const r = schemas[method].parse(input)
          return vault.list(r.parentId, r.cursor)
        }
        case 'tree.create': case 'document.saveCopy': return vault.create(schemas[method].parse(input))
        case 'document.open': return vault.open(schemas[method].parse(input))
        case 'document.save': return vault.save(schemas[method].parse(input))
        case 'draft.put': return vault.draft(schemas[method].parse(input))
        case 'operation.status': return vault.status(schemas[method].parse(input).opId)
        case 'events.subscribe':
          if (schemas[method].parse(input).afterSeq !== vault.seq) {
            port.postMessage({ event: { sessionId: req.sessionId, type: 'changed', seq: vault.seq } })
          }
          return { seq: vault.seq }
        default: return fail('INVALID_REQUEST')
      }
    }
    const data = dispatch()
    if (vault.seq !== before) broadcast(lib, { type: 'changed', origin: req.sessionId,
      opId: 'opId' in req ? req.opId : undefined, entityId: 'docId' in req ? req.docId : undefined })
    return success(method, req.requestId, data)
  } catch (error) {
    const code = errorCode(error)
    return failure(method, req.requestId, code, {
      entityId: 'docId' in req ? req.docId : undefined, actions: code === 'CONFLICT' ? ['saveCopy', 'reload'] : undefined
    })
  }
}
port.on('message', ({ data }) => {
  if (data.release) release(data.release)
  else port.postMessage({ id: data.id, reply: execute(data) })
})
