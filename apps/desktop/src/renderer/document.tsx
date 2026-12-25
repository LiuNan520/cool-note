import { useRef, useState } from 'react'
import { ListOrdered, Search, WrapText, Save } from 'lucide-react'
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { PlainEditor, type TextSelection } from '../../../../packages/editors/src/PlainEditor'
import { Dialog, Kind, Tool } from '../../../../packages/ui/src/controls'
import { call, code, id, reason } from './bridge'
import { completeName } from './tree'
import type { Writer } from './writer'
import type { Entry } from '@cool-note/contracts'

export function DocumentView({ writer, save, resolve }: {
  writer: Writer; save: () => void; resolve: () => void
}) {
  const [numbers, setNumbers] = useState(true)
  const [wrap, setWrap] = useState(true)
  const [font, setFont] = useState(16)
  const [position, setPosition] = useState<TextSelection>()
  const view = useRef<EditorView | null>(null)
  const { doc, entry } = writer
  return <div className="document">
    <div className="toolbar">
      <span>纯文本</span>
      <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText/>自动换行</button>
      <button aria-pressed={numbers} onClick={() => setNumbers(!numbers)}><ListOrdered/>行号</button>
      <span className="grow truncate muted" title={entry.path}>{entry.path}</span>
      <button onClick={() => view.current && openSearchPanel(view.current)}><Search/>查找</button>
      <Tool label="保存 ⌘S" disabled={doc.readOnly} onClick={save}><Save/></Tool>
    </div>
    {!!writer.problem && <div role="alert" className="notice error">{reason(writer.problem)}
      <button className="secondary" data-testid="save-copy" onClick={resolve}>{code(writer.problem)==='CONFLICT'?'保留双方 · 另存副本':'另存副本'}</button>
      {code(writer.problem)!=='CONFLICT' && <button onClick={save}>重试</button>}
    </div>}
    {writer.dirty && writer.draftError && <div className="notice error" role="alert">{writer.draftError}</div>}
    <PlainEditor source={writer.content} onChange={writer.change} onSelect={setPosition}
      readonly={doc.readOnly} onReady={el => { view.current = el }} onComposition={writer.compose}
      wrap={wrap} numbers={numbers} fontSize={font}/>
    <footer className="status">
      <span className="grow truncate" data-testid="save-status" role="status">{writer.status}
        {writer.dirty && writer.drafted === writer.editSeq && ' · 已存恢复草稿'}</span>
      <span>行 {position?.line}，列 {position?.column}</span><span>{writer.content.length} 字</span>
      <span>{doc.encoding}</span><span>{doc.newline}</span>
      <select aria-label="字号" value={font} onChange={ev => setFont(Number(ev.target.value))}>
        {[12,14,16,18,20,22,24,28,32].map(n => <option key={n} value={n}>{n} px</option>)}
      </select>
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
