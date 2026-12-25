import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { failure, schemas, success, type Method, type VaultEvent } from '@cool-note/contracts'
import { Vault, type ResumeSession } from '../../../../packages/core/src/vault'
import { errorCode, fail, identity } from '../../../../packages/core/src/files'

import { editHistory } from '../../../../packages/core/src/history'
import { changeTree, historyList, historyRead, trashList } from '../../../../packages/core/src/tree'
import { extend } from '../../../../packages/extras/src/extension'
import { putAttachment, readAttachment } from '../../../../packages/core/src/attachments'
import { checkPlan, type Plan } from './schedule'
import { createPoint } from '../../../../packages/core/src/incremental'
const port = process.parentPort
type Library = { vault: Vault; watcher?: FSWatcher; timer?: NodeJS.Timeout; offline?: boolean }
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
function refresh(lib: Library, verify = false) {
  try {
    const changed = lib.vault.scan(verify)
    if (lib.offline) broadcast(lib, { type: 'recovered' })
    lib.offline = false
    if (changed) broadcast(lib, { type: 'changed' })
  } catch {
    lib.offline = true
    broadcast(lib, { type: 'offline' })
  }
}
function observe(lib: Library) {
  try {
    lib.watcher = watch(lib.vault.root, { recursive: true }, (_type, path) => {
      if (path?.startsWith('.coolnote/')) return
      clearTimeout(lib.timer)
      lib.timer = setTimeout(() => refresh(lib), 200)
    })
    lib.watcher.on('error', () => {
      lib.offline = true
      broadcast(lib, { type: 'offline' })
    })
  } catch { /* Manual listing and save-time fingerprint checks remain available. */ }
}
type Call = {
  id: string; method: Method; input: unknown; grant?: { root: string; identity: string; dataDir: string; resume?: ResumeSession; expectedId?: string }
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
        lib = { vault: new Vault(grant.root, grant.dataDir, req.mode, req.name, undefined, grant.expectedId) }
        observe(lib)
      }
      if (grant.expectedId && grant.expectedId !== lib.vault.vaultId) fail('OFFLINE')
      const sessionId = grant.resume?.sessionId ?? randomUUID()
      if (grant.resume) lib.vault.resume(grant.resume)
      sessions.set(sessionId, lib)
      return success(method, req.requestId, lib.vault.session(sessionId))
    }
    if (!('sessionId' in req) || typeof req.sessionId !== 'string') fail('PERMISSION_DENIED')
    const owner = req.sessionId
    const lib = sessions.get(owner)
    if (!lib) fail('LEASE_EXPIRED')
    const { vault } = lib
    vault.checkRoot()
    const before = vault.seq
    const dispatch = () => {
      if (method.startsWith('library.')) return extend(vault, method, req)
      switch (method) {
        case 'system.reveal': {
          const entry = vault.entry(schemas[method].parse(input).id)
          return { done: true, filePath: vault.pathFor(entry.kind === 'map' ? entry.parentId! : entry.id) }
        }
        case 'system.newWindow': {
          const id = schemas[method].parse(input).id
          const entry = id ? vault.entry(id) : undefined
          const session = vault.session(randomUUID())
          sessions.set(session.sessionId, lib)
          return { session, entry, id, done: true }
        }
        case 'attachment.read': return readAttachment(vault, schemas[method].parse(input))
        case 'attachment.put': return putAttachment(vault, schemas[method].parse(input))
        case 'tree.move': return changeTree(vault, 'move', schemas[method].parse(input))
        case 'tree.restore': return changeTree(vault, 'restore', schemas[method].parse(input))
        case 'tree.trash': return changeTree(vault, 'trash', schemas[method].parse(input))
        case 'tree.trashList': return trashList(vault)
        case 'history.create': case 'history.mark': return editHistory(vault, schemas[method].parse(input))
        case 'history.list': return historyList(vault, schemas[method].parse(input).docId)
        case 'history.read': {
          const r = schemas[method].parse(input)
          return historyRead(vault, r.docId, r.id)
        }
        case 'tree.listChildren': {
          const r = schemas[method].parse(input)
          return vault.list(r.parentId, r.cursor)
        }
        case 'tree.create': case 'document.saveCopy': return vault.create(schemas[method].parse(input))
        case 'document.release': return vault.releaseDocument(schemas[method].parse(input))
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
    if (vault.seq !== before) broadcast(lib, { type: 'changed', origin: owner,
      opId: 'opId' in req && typeof req.opId === 'string' ? req.opId : undefined, entityId: 'docId' in req && typeof req.docId === 'string' ? req.docId : undefined })
    return success(method, req.requestId, data)
  } catch (error) {
    const code = errorCode(error)
    return failure(method, req.requestId, code, {
      entityId: 'docId' in req && typeof req.docId === 'string' ? req.docId : undefined, actions: code === 'CONFLICT' ? ['saveCopy', 'reload'] : undefined
    })
  }
}
port.on('message', ({ data }) => {
  if (data.rescan) {
    for (const library of new Set(sessions.values())) {
      refresh(library, true)
      if (!library.offline) {
        library.watcher?.close()
        observe(library)
      }
    }
  } else if (data.scheduledBackup) {
    const plan = data.scheduledBackup as Plan
    void (async () => {
      try {
        checkPlan(plan)
        await createPoint(plan.root, plan.repository, plan.includeTrash)
        checkPlan(plan)
        port.postMessage({ ok: true })
      } catch (error) { port.postMessage({ error: errorCode(error) }) }
    })()
  }
  else if (data.release) release(data.release)
  else {
    const reply = execute(data)
    const { docId, sessionId } = data.input
    if (reply.ok && ['document.open','document.save','document.release'].includes(data.method)) {
      const hint = sessions.get(sessionId)?.vault.leaseHint(docId, sessionId)
      port.postMessage({ sessionId, docId, hint })
    }
    if (reply.ok && data.grant?.resume) {
      const resume: ResumeSession = data.grant.resume
      const owner = resume.sessionId
      for (const item of resume.leases) {
        const hint = sessions.get(owner)?.vault.leaseHint(item.docId, owner)
        port.postMessage({ sessionId: owner, docId: item.docId, hint })
      }
    }
    port.postMessage({ id: data.id, reply })
  }
})
