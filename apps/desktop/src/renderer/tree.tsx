import { useEffect, useRef, useState } from 'react'
import type { Entry, VaultSession } from '@cool-note/contracts'
import { ChevronDown, ChevronRight, FolderPlus, Plus, Ellipsis, Pencil, Trash2, FolderOpen, AppWindow, Columns2, FolderInput, Copy, Clipboard, RefreshCw, ArrowUpDown, Star, Tags } from 'lucide-react'
import { below, Dialog, Kind, Popup, Tool, type Point } from '../../../../packages/ui/src/controls'
import { usePrefs } from './settings'
import type { PageName } from '@cool-note/features'
import { call, id, reason } from './bridge'

export type NewKind = Exclude<Entry['kind'], 'map'>
export function completeName(name: string, kind: Entry['kind']) {
  name = name.trim()
  return !name || kind === 'folder' || kind === 'map' || name.toLowerCase().endsWith('.' + kind) ? name : name + '.' + kind
}
const compare = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
function sortEntries(items: Entry[]) {
  return items.sort((a,b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || compare.compare(a.name, b.name))
}
export type NewMenu = { point: Point; parentId: string }
export type TreeProps = {
  session: VaultSession; active?: string; openEntry: (entry: Entry) => Promise<void>
  folder: string; setFolder: (id: string) => void; fail: (message: string) => void
  beforeChange: (entry: Entry) => Promise<boolean>
  changed: (entry:Entry, next?:Entry)=>void
  show: (page:PageName, entry?:Entry)=>void
  split: (entry:Entry)=>void
  revision: number; menu?: NewMenu; showMenu: (menu?: NewMenu) => void
}
export function Tree({ session, active, openEntry, folder, setFolder, fail, revision, menu, showMenu, beforeChange, changed, show, split }: TreeProps) {
  const { sessionId, rootId } = session
  const extensions = usePrefs(p => p.extensions)
  const [context, setContext] = useState<{entry?:Entry; point:Point}>()
  const [sorting, sort] = useState<'name'|'type'|'reverse'>('name')
  const [rename, setRename] = useState<Entry>()
  const [confirm, confirmTrash] = useState<Entry>()
  const [move, setMove] = useState<{entry:Entry; parentId:string}>()
  const [clipboard, copy] = useState<Entry>()
  const [message, explain] = useState('')
  const [preview, setPreview] = useState<{entry:Entry; text:string}>()
  const previewTicket = useRef(0)
  const [tree, setTree] = useState<Record<string,Entry[]>>({})
  const [expanded, expand] = useState(new Set([rootId]))
  const [creation, setCreation] = useState<{ kind: NewKind; parentId: string }>()
  const [busy, setBusy] = useState(false)
  const tickets = useRef(new Map<string,string>())
  async function list(parentId: string) {
    const ticket = id()
    tickets.current.set(parentId, ticket)
    try {
      const items: Entry[] = []
      let cursor: string | undefined
      do {
        const page = await call(window.coolNote.tree.listChildren, { sessionId, parentId, cursor })
        if (ticket !== tickets.current.get(parentId)) return
        items.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      setTree(old => ({ ...old, [parentId]: sortEntries(items) }))
    } catch (e) { fail(reason(e)) }
  }
  useEffect(() => { for (const parent of expanded) void list(parent) }, [revision])
  function openFolder(parentId: string, toggle = false) {
    setFolder(parentId)
    if (toggle && expanded.has(parentId) && parentId !== rootId) {
      expand(prev => { const next = new Set(prev); next.delete(parentId); return next })
    } else {
      if (!expanded.has(parentId)) void list(parentId)
      expand(prev => new Set(prev).add(parentId))
    }
  }
  function begin(kind: NewKind, parentId: string) {
    openFolder(parentId)
    setCreation({ kind, parentId })
  }
  async function submit(name: string) {
    if (!creation || !name.trim() || busy) return
    const {kind, parentId} = creation
    setBusy(true)
    try {
      const { entry } = await call(window.coolNote.tree.create, {
        sessionId, opId: id(), parentId, name: completeName(name, kind), kind,
      })
      setCreation(undefined); fail('')
      await list(parentId)
      if (kind === 'folder') openFolder(entry.id)
      else await openEntry(entry)
    } catch (e) { fail(reason(e)) }
    finally { setBusy(false) }
  }
  async function mutate(action:()=>Promise<void>) {
    if (busy) return
    setBusy(true)
    explain('')
    try { await action() }
    catch(e) { fail(reason(e)); explain(reason(e)) }
    finally { setBusy(false) }
  }
  async function relocate(entry:Entry, parentId:string, name:string) {
    await mutate(async () => {
      if (!await beforeChange(entry)) { explain('请先处理未保存的内容。'); return }
      const result = await call(window.coolNote.tree.move, {
        sessionId, id:entry.id, opId:id(), baseRev:entry.rev, name:completeName(name, entry.kind), parentId,
      })
      setRename(undefined); setMove(undefined); changed(entry, result.entry)
      openFolder(parentId)
      if (entry.parentId) void list(entry.parentId)
      void list(parentId)
    })
  }
  async function trash(entry:Entry) {
    await mutate(async () => {
      if (!await beforeChange(entry)) { explain('请先处理未保存的内容。'); return }
      await call(window.coolNote.tree.trash,{ sessionId, id:entry.id, opId:id(), baseRev:entry.rev })
      confirmTrash(undefined); changed(entry)
      setFolder(entry.parentId ?? rootId)
      expand(prev => { const next = new Set(prev); next.delete(entry.id); return next })
      void list(entry.parentId ?? rootId)
    })
  }
  function duplicate(entry:Entry,dest:string) {
    if (entry.kind === 'folder' || entry.kind === 'map') return
    void mutate(async () => {
      if (!await beforeChange(entry)) return
      const doc = await call(window.coolNote.document.open,{sessionId,docId:entry.id,writable:false})
      const copyName = completeName(entry.name.replace(/\.(md|txt|docx)$/i,'') + ' - 副本',entry.kind)
      const result = await call(window.coolNote.document.saveCopy,{
        sessionId,docId:entry.id,opId:id(),parentId:dest,name:copyName,content:doc.content
      })
      openFolder(dest); void list(dest)
      await openEntry(result.entry)
    })
  }
  function peek(entry:Entry) {
    const ticket = ++previewTicket.current
    const display = (text:string) => { if (ticket === previewTicket.current) setPreview({ entry,text }) }
    display('正在读取…')
    if (entry.kind==='map') {
      void call(window.coolNote.library.map,{sessionId,id:entry.id})
        .then(({graph})=>display(graph.nodes.map(n=>'• '+n.name).join('\n') || '空白脑图'))
        .catch(e=>display(reason(e)))
    } else {
      void call(window.coolNote.library.text,{sessionId,id:entry.id})
        .then(doc => display(doc.content || '空白文档')).catch(e => display(reason(e)))
    }
  }
  function key(e:React.KeyboardEvent, entry:Entry) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || busy) return
    const chord = e.metaKey || e.ctrlKey
    if (e.key === 'Enter' && !chord) setRename(entry)
    else if (e.key === ' ' && entry.kind !== 'folder') peek(entry)
    else if (chord && ['Delete','Backspace'].includes(e.key)) { explain(''); confirmTrash(entry) }
    else if (chord && e.key.toLowerCase()==='d') duplicate(entry,entry.parentId ?? rootId)
    else if (chord && e.key.toLowerCase()==='c') copy(entry)
    else if (chord && e.key.toLowerCase()==='v' && clipboard) {
      const target=entry.kind === 'folder'?entry.id:entry.parentId ?? rootId
      if (e.altKey) void relocate(clipboard,target,clipboard.name)
      else duplicate(clipboard,target)
    } else if (chord && e.shiftKey && e.key.toLowerCase()==='r') void reveal(entry)
    else if (e.key==='ArrowDown' || e.key==='ArrowUp') navigate(entry,e.key==='ArrowDown'?1:-1)
    else return
    e.preventDefault()
  }
  function navigate(entry:Entry, delta:number) {
    const buttons=[...document.querySelectorAll<HTMLButtonElement>('[data-entry-id]')]
      .filter(b=>!preview || !b.hasAttribute('aria-expanded'))
    const current=buttons.findIndex(b=>b.dataset.entryId===entry.id)
    const target=buttons[current+delta]
    if (!target) return
    if (!preview) target.focus()
    else {
      const next=Object.values(tree).flat().find(row=>row.id===target.dataset.entryId)
      if (next && next.kind!=='folder') peek(next)
    }
  }
  function reveal(entry:Entry) {
    return mutate(async () => { await call(window.coolNote.system.reveal,{sessionId,id:entry.id}) })
  }
  function rows(parentId: string, depth = 0): React.ReactNode {
    return <>
      {creation?.parentId === parentId &&
        <form className="tree-row" style={{ paddingLeft: depth * 18 + 24 }} onSubmit={e => {
          e.preventDefault(); void submit(new FormData(e.currentTarget).get('name') as string)
        }}>
          <Kind kind={creation.kind}/><input autoFocus name="name" required maxLength={255} aria-label="名称" data-testid="entry-name"
            placeholder={creation.kind === 'folder' ? '文件夹名称' : '笔记名称'} readOnly={busy}
            onKeyDown={e => { if (!busy && !e.nativeEvent.isComposing && e.key === 'Escape') setCreation(undefined) }}/>
        </form>}
            {(sorting === 'name' ? tree[parentId] : sorting==='reverse' ? tree[parentId]?.slice().reverse() :
        tree[parentId]?.slice().sort((a,b)=>compare.compare(a.kind,b.kind)))?.map(entry => {
        const folderRow = entry.kind === 'folder'
        const open = expanded.has(entry.id)
        const selected = active === entry.id || (folderRow && folder === entry.id && !active)
        return <div key={entry.id}>
          <div className={'tree-row' + (selected ? ' selected' : '')} style={{ paddingLeft: depth * 18 + 3 }}>
            {rename?.id === entry.id ? <form className="row grow" onSubmit={e => {
              e.preventDefault(); void relocate(entry,parentId,String(new FormData(e.currentTarget).get('name')))
            }}>
              <Kind kind={entry.kind}/><input data-testid="rename-entry" autoFocus onFocus={e => e.target.select()} name="name" required
                readOnly={busy} defaultValue={entry.name} onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key==='Escape') setRename(undefined) }}/>
            </form> : <button className="grow" title={entry.path} draggable onKeyDown={e => key(e,entry)}
              onDragStart={e => { e.dataTransfer.setData('application/x-cool-entry',entry.id); e.dataTransfer.effectAllowed='copyMove' }}
              onDragOver={e => { if (folderRow && e.dataTransfer.types.includes('application/x-cool-entry')) e.preventDefault() }}
              onDrop={e => {
                e.preventDefault()
                const source=Object.values(tree).flat().find(n=>n.id===e.dataTransfer.getData('application/x-cool-entry'))
                if (!folderRow || !source || source.id===entry.id) return
                if (e.altKey) duplicate(source,entry.id)
                else { explain(''); setMove({entry:source,parentId:entry.id}) }
              }} data-entry-id={entry.id} aria-expanded={folderRow ? open : undefined}
              onClick={() => { if (folderRow) openFolder(entry.id, true); else { setFolder(parentId); void openEntry(entry) } }}
              onContextMenu={e => { e.preventDefault(); setContext({ point: {x:e.clientX, y:e.clientY}, entry }) }}>
              <span className="disclosure">{folderRow && (open ? <ChevronDown/> : <ChevronRight/>)}</span>
              <Kind kind={entry.kind} expanded={open}/><span className="truncate">{folderRow || extensions ? entry.name : entry.name.replace(/\.(md|txt|docx)$/i,'')}</span>
            </button>}
            {folderRow && <Tool label={'在“' + entry.name + '”中新建'} onClick={e => showMenu({ point: below(e.currentTarget), parentId: entry.id })}><Plus/></Tool>}
          </div>
          {folderRow && open && rows(entry.id, depth+1)}
        </div>
      })}
    </>
  }
  return <div className="tree" onKeyDown={e => {
    if (e.nativeEvent.isComposing || e.target instanceof HTMLInputElement || (!e.metaKey && !e.ctrlKey)) return
    if (e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault()
      if (e.shiftKey) begin('folder', folder)
      else showMenu({parentId: folder, point: below(e.target as Element)})
    }
  }}>
    <div className="tree-head row"><button className="grow" onClick={() => setFolder(rootId)} title="选择根目录">文件</button>
      <Tool label="新建" data-testid="new-entry" disabled={busy} onClick={e => showMenu({point: below(e.currentTarget), parentId: folder})}><Plus/></Tool>
      <Tool label="文件树选项" onClick={e=>setContext({ point:below(e.currentTarget) })}><Ellipsis/></Tool>
    </div>
    <div className="tree-list">{rows(rootId)}</div>
    {menu && <Popup point={menu.point} close={() => showMenu()}>
      <button data-testid="new-folder" onClick={() => begin('folder', menu.parentId)}><FolderPlus/>新建文件夹<kbd>⌘⇧N</kbd></button>
      <button data-testid="new-md" onClick={() => begin('md', menu.parentId)}><Kind kind="md"/>Markdown 笔记</button>
      <button data-testid="new-docx" onClick={() => begin('docx', menu.parentId)}><Kind kind="docx"/>Word 文档</button>
      <button data-testid="new-txt" onClick={() => begin('txt', menu.parentId)}><Kind kind="txt"/>TXT 文本</button>
      <button data-testid="new-map" onClick={() => { setFolder(menu.parentId); show('newMap') }}><Kind kind="map"/>脑图</button>
    </Popup>}
    {context && <Popup point={context.point} close={()=>setContext(undefined)}>
      {context.entry ? (() => {
        const item = context.entry
        const isDocument = item.kind!=='folder' && item.kind!=='map'
        return <>
          {item.kind==='folder' && <button onClick={()=>showMenu({point:context.point,parentId:item.id})}><Plus/>新建…</button>}
          {item.kind!=='folder' && <button onClick={() => mutate(async () => {
            if (await beforeChange(item)) await call(window.coolNote.system.newWindow,{sessionId,id:item.id})
          })}><AppWindow/>在独立窗口打开</button>}
          {isDocument && <button onClick={()=>split(item)}><Columns2/>在右侧打开</button>}
          {item.kind!=='folder' && <button onClick={()=>peek(item)}><Clipboard/>快速预览<kbd>空格</kbd></button>}
          {isDocument && <button onClick={()=>show('favorites',item)}><Star/>收藏夹</button>}
          {isDocument && <button onClick={()=>show('tags',item)}><Tags/>编辑标签</button>}
          <hr/>
          <button onClick={()=>setRename(item)}><Pencil/>重命名<kbd>Return</kbd></button>
          {isDocument && <button onClick={()=>duplicate(item,item.parentId ?? rootId)}><Copy/>制作副本<kbd>⌘D</kbd></button>}
          <button onClick={()=>{ explain(''); setMove({entry:item,parentId:item.parentId ?? rootId}) }}><FolderInput/>移动到…</button>
          <button onClick={()=>void reveal(item)}><FolderOpen/>在访达中显示<kbd>⌘⇧R</kbd></button>
          <button className="error" onClick={()=>{ explain(''); confirmTrash(item) }}><Trash2/>移至废纸篓<kbd>⌘Delete</kbd></button>
        </>
      })() : <>
        <button onClick={()=>sort(sorting==='name'?'reverse':'name')}><ArrowUpDown/>按名称{sorting==='name'?'降序':'升序'}</button>
        <button onClick={()=>sort('type')}><Clipboard/>按文件类型排序</button>
        <button onClick={()=>{ expand(new Set([rootId])); setFolder(rootId) }}><FolderOpen/>全部折叠</button>
        <button onClick={()=>{ for(const parent of expanded) void list(parent) }}><RefreshCw/>刷新文件树</button>
      </>}
    </Popup>}
    {confirm && <Dialog title="移至废纸篓" close={busy?undefined:()=>confirmTrash(undefined)}>
      <div className="fields"><p>将「{confirm.path}」移至本库的废纸篓，稍后可恢复。</p>
        {confirm.kind==='folder' && <p className="error">整个文件夹及其所有内容（包括文件树未显示的文件）将一并移动。</p>}
        {message && <div className="error">{message}</div>}</div>
      <footer><button className="secondary" disabled={busy} onClick={()=>confirmTrash(undefined)}>取消</button>
        <button className="danger" data-testid="confirm-trash" disabled={busy} onClick={()=>void trash(confirm)}>移至废纸篓</button></footer>
    </Dialog>}
    {move && <Dialog title="移动到" close={busy?undefined:()=>setMove(undefined)}>
      <div className="fields"><p>{move.entry.path}</p>
        <select aria-label="目标文件夹" value={move.parentId} onChange={e=>setMove({...move,parentId:e.target.value})}>
          <option value={rootId}>{session.name} /</option>
          {Object.values(tree).flat().filter(e=>e.kind==='folder' && e.id!==move.entry.id && !e.path.startsWith(move.entry.path+'/'))
            .map(e=><option key={e.id} value={e.id}>{e.path}</option>)}
        </select>
        <small>选择文件树中已载入的目录。带有相对链接的文件移动后请检查附件路径。</small>
        {message && <div className="error">{message}</div>}</div>
      <footer><button className="secondary" disabled={busy} onClick={()=>setMove(undefined)}>取消</button>
        <button className="primary" disabled={busy || move.entry.parentId===move.parentId} onClick={()=>void relocate(move.entry,move.parentId,move.entry.name)}>移动</button></footer>
    </Dialog>}
    {preview && <Dialog title={preview.entry.name} close={()=>{previewTicket.current++; setPreview(undefined)}}>
      <div className="fields" tabIndex={0} ref={n=>{n?.focus()}} onKeyDown={e=>{
        if (e.key===' ') { e.preventDefault(); previewTicket.current++; setPreview(undefined) }
        if (e.key==='ArrowDown' || e.key==='ArrowUp') { e.preventDefault(); navigate(preview.entry,e.key==='ArrowDown'?1:-1) }
      }}><p>{preview.entry.path}</p><pre>{preview.text}</pre></div>
      <footer><button className="primary" onClick={()=>{previewTicket.current++; setPreview(undefined); void openEntry(preview.entry)}}>打开</button></footer>
    </Dialog>}
  </div>
}
