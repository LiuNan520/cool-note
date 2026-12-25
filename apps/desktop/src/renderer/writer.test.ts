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
  it('保护原件时关闭标签须等待最新草稿，旧回执、写入失败和输入法组词均不能放行', async () => {
    const save = vi.fn(ok)
    const tab = writer(save)
    tab.protectedReason = '无法安全定位'
    tab.change('第一版')
    const put = vi.spyOn(window.coolNote.draft, 'put')
    let finish!: () => void
    put.mockImplementationOnce(r => new Promise(resolve => {
      finish = () => resolve({ok:true, protocol:1, requestId:r.requestId, data:{editSeq:r.editSeq, savedAt:1}})
    }))
    const pending = tab.draft()
    tab.change('第二版')
    expect(tab.canCloseTab).toBe(false)
    const latest = tab.draft()
    expect(put).toHaveBeenCalledTimes(1)
    finish()
    await Promise.all([pending, latest])
    expect(put.mock.calls.map(([r])=>r.content)).toEqual(['第一版','第二版'])
    expect(tab.canCloseTab).toBe(true)
    expect(tab.dirty).toBe(true)
    tab.compose(true)
    expect(tab.canCloseTab).toBe(false)
    tab.compose(false)
    tab.change('第三版')
    put.mockRejectedValueOnce({code:'NO_SPACE'})
    await tab.draft()
    expect(tab.draftError).toContain('磁盘空间不足')
    expect(tab.canCloseTab).toBe(false)
    expect(await tab.flush()).toBe(false)
    expect(save).not.toHaveBeenCalled()
    tab.dispose()
  })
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

describe('Word 异步序列化',()=>{
  it('导出期间再输入，仅写最终导出结果',async()=>{
    const save=vi.fn(ok)
    const tab=writer(save)
    let done!:(text:string)=>void
    tab.changedBinary(()=>new Promise(resolve=>{done=resolve}))
    const closing=tab.flush()
    expect(tab.dirty).toBe(true)
    tab.changedBinary(async()=> 'new')
    done('old')
    expect(await closing).toBe(true)
    expect(save.mock.calls.map(([r])=>r.content)).toEqual(['new'])
    tab.dispose()
  })
  it('导出失败时取消关闭且允许重试',async()=>{
    const save=vi.fn(ok)
    const tab=writer(save)
    tab.changedBinary(vi.fn(async()=> 'retry').mockRejectedValueOnce(new Error()))
    expect(await tab.flush()).toBe(false)
    expect(tab.dirty).toBe(true)
    expect(save).not.toHaveBeenCalled()
    expect(await tab.flush()).toBe(true)
    expect(save.mock.calls[0][0].content).toBe('retry')
    tab.dispose()
  })
})
