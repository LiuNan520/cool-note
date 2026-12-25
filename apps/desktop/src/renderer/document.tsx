import { flushSync } from 'react-dom'
import { isolateHistory } from '@codemirror/commands'
import { tableBreaks } from '../../../../packages/editors/src/line-endings'
import { TableDialog, type TableRequest } from './table'
import { useState, useRef, lazy, Suspense } from 'react'
import { ListOrdered, Search, WrapText, Save, Ellipsis, Link2, History, Network, BookOpen, Download, Undo2 } from 'lucide-react'
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { PlainEditor, type TextSelection } from '../../../../packages/editors/src/PlainEditor'
import { Dialog, Kind, Tool, Popup, below, type Point } from '../../../../packages/ui/src/controls'
import { call, code, id, reason } from './bridge'
import { completeName } from './tree'
import type { Writer } from './writer'
import { difference, normalize } from '../../../../packages/editors/src/markdown'
import { fonts, usePrefs, modes } from './settings'
import { RichMarkdown, Outline, Preview, attachment } from './markdown'
import type { PageName } from '@cool-note/features'
import type { Entry } from '@cool-note/contracts'

const Word=lazy(()=>import('./word'))

export function DocumentView({ writer, save, resolve, show, reopen }: {
  writer: Writer; save: () => void; resolve: () => void; show:(page:PageName,entry?:Entry)=>void; reopen:()=>void
}) {
  const { numbers,wrap,size:font,patch } = usePrefs()
  const [mode,switchMode]=useState(usePrefs.getState().markdown)
  const [showOutline,toggleOutline]=useState(true)
  const [imageError,setImageError]=useState('')
  const [menu,openMenu]=useState<Point>()
  const [position, setPosition] = useState<TextSelection>()
  const [table,editTable]=useState<TableRequest>()
  const codeView=useRef<EditorView|null>(null)
  function connect(view:EditorView|null) {
    codeView.current=view
    if (!view) {writer.view=undefined;return}
    writer.view={
      focus:()=>view.focus(), find:()=>openSearchPanel(view),
      getText:()=>{
        const {from,to}=view.state.selection.main
        return {content:view.state.doc.toString(),from,to}
      },
      select:({from,to})=>{
        if (from<0 || to>view.state.doc.length || from>to) return
        view.dispatch({selection:{anchor:from,head:to},scrollIntoView:true})
        writer.pendingRange=undefined; view.focus()
      },
      replace:(content)=>{
        if (view.state.readOnly || writer.composing) return false
        const change=difference(view.state.doc.toString(),normalize(content))
        view.dispatch({changes:change,userEvent:'input'})
        return true
      },
    }
    if (writer.pendingRange) writer.view.select(writer.pendingRange)
  }
  const { doc, entry } = writer
  const rich=doc.kind==='md' && (mode==='ir'||mode==='wysiwyg')
  function setMode(next:keyof typeof modes) {
    if(writer.composing) return
    writer.syncView?.()
    switchMode(next)
  }
  function startTable(paste?:TableRequest['paste'],index?:number){
    if(doc.kind!=='md'||doc.readOnly||writer.composing||writer.protectedReason)return
    writer.syncView?.()
    const content=normalize(writer.content)
    const selection=codeView.current?.state.selection.main
    editTable({content,from:selection?.from??content.length,to:selection?.to??content.length,append:!selection,table:index,paste})
  }
  function applyTable(from:number,to:number,insert:string) {
    if(writer.composing||writer.protectedReason||doc.readOnly||!table||normalize(writer.content)!==table.content)return false
    if(rich)flushSync(()=>setMode('split'))
    const view=codeView.current
    if(!view||view.state.doc.toString()!==table.content)return false
    view.dispatch({changes:{from,to,insert},annotations:isolateHistory.of('full'),effects:tableBreaks.of([]),userEvent:'input.paste',
      selection:{anchor:from+normalize(insert).length},scrollIntoView:true})
    editTable(undefined)
    requestAnimationFrame(()=>view.focus())
    return true
  }
  function onPaste(e:React.ClipboardEvent) {
    if(doc.kind!=='md' || doc.readOnly || writer.composing) return
    if((e.target instanceof HTMLElement&&e.target.closest('input,textarea'))||writer.protectedReason)return
    const html=e.clipboardData.getData('text/html'),text=e.clipboardData.getData('text/plain')
    if(/<table[\s>]/i.test(html)||(!html&&text.includes('\t')&&text.trim().includes('\n'))){
      e.preventDefault();e.stopPropagation()
      startTable({text,html})
      return
    }
    if(rich)return
    const file=e.clipboardData.files[0]
    if(!file) return
    const selection=writer.view?.getText()
    if(!selection) return
    e.preventDefault()
    setImageError('')
    void attachment(writer,file).then(text=>{
      if(writer.view?.getText()?.content===selection.content)
        writer.view.replace(selection.content.slice(0,selection.from)+text+selection.content.slice(selection.to))
      else setImageError('内容已更改，图片未插入。')
    }).catch(()=>{setImageError('附件写入失败，请检查格式、大小和写入权限。')})
  }
  return <div className="document">
    <div className="toolbar">
      {doc.kind==='md' ? <select aria-label="Markdown 视图" data-testid="md-mode" value={mode} onChange={e=>setMode(e.target.value as keyof typeof modes)}>
        {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select> : <span>{doc.kind==='txt'?'纯文本':'Word 文档'}</span>}
      {doc.kind!=='docx' && !rich && <>
      <button aria-pressed={wrap} onClick={() => patch({wrap:!wrap})}><WrapText/>自动换行</button>
      <button aria-pressed={numbers} onClick={() => patch({numbers:!numbers})}><ListOrdered/>行号</button></>}
      {doc.kind==='md'&&!doc.readOnly&&<button data-testid="edit-table" disabled={!!writer.protectedReason} onClick={()=>startTable()}>表格</button>}
      {doc.kind==='md' && <button aria-pressed={showOutline} onClick={()=>toggleOutline(!showOutline)}>大纲</button>}
      <span className="grow truncate muted" title={entry.path}>{entry.path}</span>
      <button onClick={() => writer.view?.find()}><Search/>查找</button>
      <button data-testid="link-note" onClick={()=>show('link',entry)}><Link2/>关联脑图</button>
      <Tool label="保存 ⌘S" disabled={doc.readOnly} onClick={save}><Save/></Tool>
      <Tool label="更多" data-testid="note-more" onClick={e=>openMenu(below(e.currentTarget))}><Ellipsis/></Tool>
    </div>
    {menu && <Popup point={menu} close={()=>openMenu(undefined)}>
      <button onClick={()=>show('history',entry)}><History/>历史版本</button>
      <button onClick={()=>show('backlinks',entry)}><BookOpen/>反向引用</button>
      <button onClick={()=>show('generate',entry)}><Network/>从标题生成脑图</button>
      <button onClick={()=>show('import',entry)}><Download/>导入与导出</button>
      <button onClick={resolve}><Save/>另存副本</button>
    </Popup>}
    {doc.readOnly && <div className="notice">{
      doc.encoding==='GB18030' ? '请核对下方的 GB18030 编码预览。' : '当前为只读视图。'
    }<button className="secondary" onClick={reopen}><Undo2/>{doc.encoding==='GB18030'?'确认编码并编辑':'重新获取编辑权限'}</button></div>}
    {!!writer.protectedReason && <div className="notice error" role="alert">{writer.protectedReason}
      <button className="secondary" onClick={resolve}>另存副本</button></div>}
    {!!writer.problem && <div role="alert" className="notice error">{reason(writer.problem)}
      <button className="secondary" data-testid="save-copy" onClick={resolve}>{code(writer.problem)==='CONFLICT'?'保留双方 · 另存副本':'另存副本'}</button>
      {code(writer.problem)!=='CONFLICT' && <button onClick={save}>重试</button>}
    </div>}
    {writer.dirty && writer.draftError && <div className="notice error" role="alert">{writer.draftError}</div>}
    {imageError && <div role="alert" className="notice error">{imageError}<button onClick={()=>setImageError('')}>关闭提示</button></div>}
    {table && <TableDialog request={table} close={()=>editTable(undefined)} apply={applyTable}/>}
    <section className="editing-area" onPasteCapture={onPaste} onContextMenuCapture={e=>{
      if(doc.kind!=='md'||doc.readOnly||!(e.target instanceof Element))return
      const target=e.target.closest('table')
      if(!target)return
      e.preventDefault();e.stopPropagation()
      startTable(undefined,[...e.currentTarget.querySelectorAll('table')].indexOf(target))
    }}>
    {doc.kind==='docx' ? <Suspense fallback={<div className="empty muted">正在加载 Word 编辑器…</div>}><Word writer={writer}/></Suspense> :
      rich && (mode==='ir' || mode==='wysiwyg') ?
      <RichMarkdown key={mode} mode={mode} writer={writer} source={()=>setMode('source')} link={()=>show('link',entry)}/> :
    <PlainEditor source={writer.content} onChange={writer.change} onSelect={setPosition}
      readonly={doc.readOnly} onReady={connect} onComposition={writer.compose}
      wrap={wrap} numbers={numbers} fontSize={font}/>}
    {doc.kind==='md' && mode==='split' && <Preview writer={writer}/>}
    {doc.kind==='md' && showOutline && <Outline writer={writer}/>}
    </section>
    <footer className="status">
      <span className="grow truncate" data-testid="save-status" role="status">{writer.status}
        {writer.dirty && writer.drafted === writer.editSeq && ' · 已存恢复草稿'}</span>
      {doc.kind!=='docx' && <>{!rich && <span>行 {position?.line}，列 {position?.column}</span>}<span>{writer.content.length} 字</span>
      <span>{doc.encoding}</span><span>{doc.newline}</span>
      <select aria-label="字号" value={font} onChange={ev => patch({size:Number(ev.target.value)})}>
        {fonts.map(n => <option key={n} value={n}>{n} px</option>)}
      </select></>}
    </footer>
  </div>
}

export function CopyDialog({ writer, close, copied, draft = false }: {
  writer: Writer; close: () => void; copied: (copy: Entry) => void; draft?: boolean
}) {
  const { entry, sessionId } = writer
  const content = draft ? writer.doc.draft!.content : writer.content
  const [name, setName] = useState(entry.name.replace(/\.(txt|md|docx)$/i, '') + (draft ? ' - 恢复' : ' - 副本'))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function saveCopy() {
    if (!entry.parentId || busy || !name.trim()) return
    setBusy(true)
    try {
      const response = await call(window.coolNote.document.saveCopy, {
        docId: entry.id, sessionId, parentId: entry.parentId, opId: id(), name: completeName(name,entry.kind), content,
      })
      copied(response.entry)
    } catch (e) { setError(reason(e)); setBusy(false) }
  }
  return <Dialog title={draft ? '上次退出时有未保存的内容' : '另存副本'} close={!busy ? close : undefined}>
    <form onSubmit={e => { e.preventDefault(); void saveCopy() }}>
      <div className="fields">
        <p>保留磁盘上的原件，将{draft ? '恢复草稿' : '当前内容'}另存到同一文件夹。</p>
        <div className="row"><Kind kind={entry.kind}/><span className="truncate">{entry.path}</span></div>
        {entry.kind !== 'docx' && <pre>{content.slice(0,1500)}</pre>}
        <label>副本名称<input data-testid="copy-name" required value={name} maxLength={255} onChange={e => setName(e.target.value)}/></label>
        {error && <span role="alert" className="error">{error}</span>}
      </div>
      <footer><button type="button" className="secondary" disabled={busy} onClick={close}>{draft ? '稍后处理' : '取消'}</button>
        <button className="primary" data-testid="confirm-copy" disabled={busy || !name.trim()}>{draft ? '恢复为副本' : '保留双方'}</button></footer>
    </form>
  </Dialog>
}
