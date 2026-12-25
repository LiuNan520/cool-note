import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Entry, OpenedDocument, RequestOf } from '@cool-note/contracts'
import { Writer } from './writer'

type Save = RequestOf<'document.save'>
const ok = (r: Save) => ({ ok: true, protocol: 1, requestId: r.requestId, data: { docId: r.docId,
  opId: r.opId, rev: r.baseRev + 1, diskToken: 'next', committedEditSeq: r.editSeq, savedAt: 1 } })
function writer(save: (r: Save) => unknown) {
  vi.stubGlobal('window', { coolNote: {
    document: { save }, draft: { put: (r: Save) => ({ ...ok(r), data: {editSeq:r.editSeq, savedAt:1} }) },
    operation: { status: (r: Save) => ({ ...ok(r), data: {state: 'unknown'} }) },
  } })
  const entry: Entry = { id:'doc', kind:'txt', name:'日志.txt', path:'Java/日志.txt', parentId:'folder', rev:1 }
  const doc: OpenedDocument = { docId:'doc', kind:'txt', leaseEpoch:1, diskToken:'first', readOnly:false, rev:1, content:'', encoding:'UTF-8', newline:'LF' }
  return new Writer('session',entry,doc,vi.fn())
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('文档保存', () => {
  it('原件回执仅推进旧基线；后续文字等待第二次回执', async () => {
    const pending: (() => void)[] = []
    const save = vi.fn((r: Save) => new Promise(resolve => pending.push(() => resolve(ok(r)))))
    const tab = writer(save)
    tab.change('甲')
    const leaving = tab.flush()
    tab.change('乙')
    expect(tab.status).toContain('未保存')
    expect(save).toHaveBeenCalledTimes(1)
    pending[0]()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(tab.content).toBe('乙')
    expect(tab.dirty).toBe(true)
    expect(save.mock.calls[1][0]).toMatchObject({ baseRev:2, diskToken:'next', editSeq:2, content:'乙' })
    pending[1]()
    expect(await leaving).toBe(true)
    expect(tab.status).toBe('已保存')
    tab.dispose()
  })
  it('收到迟到的回执仍阻止关闭', async () => {
    const tab = writer(r => ({ ...ok(r), requestId:'stale' }))
    tab.change('乙')
    expect(await tab.flush()).toBe(false)
    expect(tab.dirty).toBe(true)
    expect(tab.doc.rev).toBe(1)
    tab.dispose()
  })
  it('外部冲突后继续输入只留草稿，不自动覆盖', async () => {
    vi.useFakeTimers()
    const save = vi.fn((r: Save) => ({ ...ok(r), ok:false, error:{code:'CONFLICT'} }))
    const tab = writer(save)
    tab.change('本地版')
    await vi.advanceTimersByTimeAsync(900)
    expect(tab.status).toContain('检测到外部修改')
    tab.change('保留本地版')
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).toHaveBeenCalledTimes(1)
    expect(tab.drafted).toBe(tab.editSeq)
    expect(await tab.flush()).toBe(false)
    expect(tab.content).toBe('保留本地版')
    tab.dispose()
  })
  it('重试前先查询原操作，再复用 opId', async () => {
    const save = vi.fn((r: Save) => ok(r)).mockImplementationOnce(() => { throw {code:'NO_SPACE'} })
    const tab = writer(save)
    tab.change('记录')
    expect(await tab.flush()).toBe(false)
    expect(await tab.flush()).toBe(true)
    expect(save.mock.calls[1][0].opId).toBe(save.mock.calls[0][0].opId)
    tab.dispose()
  })
})
