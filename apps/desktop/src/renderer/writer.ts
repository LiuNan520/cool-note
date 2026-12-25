import type { Entry, OpenedDocument, RequestOf, SaveReceipt } from '@cool-note/contracts'
import { call, code, id, reason } from './bridge'

type Pending = Omit<RequestOf<'document.save'>, 'protocol' | 'requestId'>

/** One writer and one sequential queue per open document, shared by all views.
 * Receipts advance the disk baseline, never replace the user's in-memory text. */
export class Writer {
  content: string
  editSeq: number
  committed: number
  composing = false
  problem: unknown
  draftError = ''
  drafted = -1
  private retry?: Pending
  private exporter?: () => Promise<string>
  private capturing?: Promise<boolean>
  view?: {
    find:()=>void
    focus:()=>void
    select:(range:{from:number; to:number})=>void
    replace:(source:string)=>boolean
    getText:()=>{content:string; from:number; to:number}|null
  }
  syncView?:()=>void
  protectedReason=''
  pinned = false
  pendingRange?: {from:number;to:number}
  private saving?: Promise<boolean>
  private timeout?: ReturnType<typeof setTimeout>
  private draftTimer?: ReturnType<typeof setInterval>
  private drafting?: Promise<void>
  private disposed = false

  constructor(readonly sessionId: string, public entry: Entry, public doc: OpenedDocument,
    private notify: () => void, readonly ownsLease = !doc.readOnly) {
    this.content = doc.content
    this.committed = this.editSeq = doc.draft?.editSeq ?? 0
  }
  get dirty() { return this.editSeq !== this.committed }
  get canCloseTab() {
    return !this.composing && (!this.dirty || (!!this.protectedReason && this.drafted === this.editSeq))
  }
  get status() {
    if (this.protectedReason) return '原件受保护'
    if (this.problem) return '保存失败 · ' + reason(this.problem)
    if (this.doc.readOnly) return '只读'
    if (!this.dirty) return '已保存'
    if (this.saving && this.retry?.editSeq === this.editSeq) return '保存中'
    return '有未保存的修改'
  }
  /** DOCX serialisation is asynchronous. Mark the edit dirty synchronously,
   * before export starts, and discard any export overtaken by a new edit. */
  changedBinary = (exporter: () => Promise<string>) => {
    if (this.doc.readOnly || this.disposed) return
    this.exporter = exporter
    this.edited()
  }
  async capture(): Promise<boolean> {
    while (this.exporter && !this.disposed) {
      if (!this.capturing) {
        const n = this.editSeq
        this.capturing = this.exporter().then(data => {
          if (n === this.editSeq) { this.content = data; this.exporter = undefined }
          return true
        }).catch(error=>{this.problem = error ?? {code:'INVALID_FORMAT'}; this.notify(); return false})
          .finally(()=>{ this.capturing = undefined })
      }
      if (!await this.capturing) return false
    }
    return !this.disposed
  }
  change = (content: string) => {
    if (this.doc.readOnly || this.disposed || content === this.content) return
    this.content = content
    this.edited()
  }
  private edited() {
    this.editSeq++
    if (!this.draftTimer) this.draftTimer = setInterval(() => void this.draft(), 5000)
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => { if (!this.problem && !this.composing) void this.flush() }, 700)
    this.notify()
  }
  compose = (active: boolean) => {
    this.composing = active
    if (!active && this.dirty) {
      clearTimeout(this.timeout)
      this.timeout = setTimeout(() => { if (!this.problem) void this.flush() }, 700)
    }
  }
  private payload() {
    return { sessionId: this.sessionId, docId: this.doc.docId, opId: id(), leaseEpoch: this.doc.leaseEpoch,
      baseRev: this.doc.rev, editSeq: this.editSeq, content: this.content }
  }
  async draft() {
    if (this.drafting) await this.drafting
    if (this.disposed || !this.dirty || this.drafted === this.editSeq || this.composing) return
    if (!this.drafting) this.drafting = this.writeDraft().finally(() => { this.drafting = undefined; this.notify() })
    await this.drafting
  }
  private async writeDraft() {
    if (this.exporter && !await this.capture()) return
    const request = this.payload()
    try {
      const saved = await call(window.coolNote.draft.put, request)
      if (saved.editSeq !== request.editSeq) throw { code:'OP_MISMATCH' }
      this.drafted = saved.editSeq
      this.draftError = ''
    } catch (error) { this.draftError = '恢复草稿写入失败 · ' + reason(error) }
  }
  async flush(syncGuard?:Pending['syncGuard']): Promise<boolean> {
    if (this.composing) return false
    this.syncView?.()
    if (this.protectedReason) return false
    clearTimeout(this.timeout)
    while (this.dirty && !this.disposed) {
      if (this.composing || this.protectedReason || code(this.problem) === 'CONFLICT') return false
      if (this.exporter && !await this.capture()) return false
      if (!this.saving && this.dirty) {
        this.saving = this.write(syncGuard).finally(() => { this.saving = undefined; this.notify() })
        this.notify()
      }
      if (!await this.saving) return false
    }
    return !this.dirty
  }
  private async write(syncGuard?:Pending['syncGuard']) {
    this.problem = undefined
    const wasRetry = !!this.retry
    const request = this.retry ??= { ...this.payload(), diskToken: this.doc.diskToken, ...(syncGuard ? {syncGuard} : {}) }
    try {
      let receipt: SaveReceipt | undefined
      if (wasRetry) {
        const state = await call(window.coolNote.operation.status, { sessionId: this.sessionId, opId: request.opId })
        if (state.state === 'unknown' && request.editSeq!==this.editSeq) {
          this.retry = undefined
          return true
        }
        if (state.state === 'conflict') throw { code: 'CONFLICT' }
        // A pending operation can be resumed by replaying the same opId and payload.
        if (state.state === 'committed') receipt = state.receipt as SaveReceipt
      }
      receipt ??= await call(window.coolNote.document.save, request)
      if (receipt.opId !== request.opId || receipt.docId !== request.docId ||
          receipt.committedEditSeq !== request.editSeq || receipt.rev <= request.baseRev || !receipt.diskToken) {
        throw { code: 'OP_MISMATCH' }
      }
      this.entry = {...this.entry,rev:receipt.rev}
      this.doc.rev = receipt.rev
      this.doc.diskToken = receipt.diskToken
      this.doc.content = request.content
      this.committed = request.editSeq
      this.retry = undefined
      if (!this.dirty) {
        clearInterval(this.draftTimer)
        this.draftTimer = undefined
        this.draftError = ''
      }
      return true
    } catch (error) {
      this.problem = error ?? { code: 'IO_ERROR' }
      void this.draft()
      return false
    }
  }
  dispose() { this.disposed = true; clearInterval(this.draftTimer); clearTimeout(this.timeout) }
}
