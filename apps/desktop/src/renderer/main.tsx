import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronDown, Layers, NotebookPen, PanelLeft, Plus, X, Clock, FileSearch, FolderSearch, Network, Settings2,
  Star, Tags, Trash2, Workflow, Search, Columns2, Rows2, Pin, ArrowLeftRight, Maximize2, Minimize2,
} from 'lucide-react'
import type { DataOf, Entry, VaultSession } from '@cool-note/contracts'
import { Tools, type PageName, type ToolsHandle, type Range } from '@cool-note/features'
import { below, Kind, Tool, Popup, type Point } from '../../../../packages/ui/src/controls'
import { Writer } from './writer'
import { call, envelope, id, reason } from './bridge'
import { Welcome } from './welcome'
import { initialLayout,loadLayout,saveLayout } from './layout'
import { Settings, usePrefs } from './settings'
import { Tree, type NewMenu } from './tree'
import { DocumentView, CopyDialog } from './document'
import './styles.css'

const offline='笔记库目录离线，请重新连接后再保存。'
const serviceDown='暂时无法写入，请检查本地服务和目录权限。'
const mac = navigator.platform.startsWith('Mac')
function Title({ toggle, children }: { toggle?: () => void; children?: React.ReactNode }) {
  return <header className={'titlebar' + (mac ? ' mac' : '')}>
    {toggle && <Tool label="切换侧栏" onClick={toggle}><PanelLeft/></Tool>}<strong>Cool Note</strong>{children}
  </header>
}
function Workspace({ session, initial, leave }: { session: VaultSession; initial?:Entry; leave: () => void }) {
  const { sessionId, rootId } = session
  const [layout,updateLayout]=useState(()=>initial?initialLayout:loadLayout(session.vaultId))
  const {treeWidth,collapsed,vertical,ratio}=layout
  const collapse=(value:boolean)=>updateLayout(old=>({...old,collapsed:value}))
  const setVertical=(value:boolean)=>updateLayout(old=>({...old,vertical:value}))
  const setTreeWidth=(value:number)=>updateLayout(old=>({...old,treeWidth:Math.round(value)}))
  const latestLayout=useRef(layout)
  useEffect(()=>{
    if(initial)return
    latestLayout.current=layout
    const timer=setTimeout(()=>saveLayout(session.vaultId,layout),160)
    return ()=>clearTimeout(timer)
  },[layout])
  useEffect(()=>()=>{if(!initial)saveLayout(session.vaultId,latestLayout.current)},[])
  const [folder, setFolder] = useState(rootId)
  const [menu, showMenu] = useState<NewMenu>()
  const [revision, refresh] = useReducer(n => n+1, 0)
  const [, notify] = useReducer(n => n+1, 0)
  const [warning, fail] = useState('')
  const [copy, setCopy] = useState<{ writer: Writer; draft?: boolean }>()
  const tabs = useRef(new Map<string,Writer>()).current
  const [activeId, activate] = useState('')
  const [second, setSecond] = useState('')
  const [focused, focus] = useState('')
  const [zen, setZen] = useState(false)
  const [tabMenu, setTabMenu] = useState<{tab:Writer; point:Point}>()
  const [settings, setSettings] = useState(false)
  const closed = useRef<Entry[]>([])
  const prefs = usePrefs()
  const tools = useRef<ToolsHandle>(null)
  const active = tabs.get(activeId)
  const split = tabs.get(second)
  const current = (!zen && split && focused===second ? split : active)
  useEffect(() => {
    if (!current) return
    void call(window.coolNote.library.mark,{sessionId,opId:id(),id:current.entry.id,visited:true})
      .catch(()=>fail('暂时无法记录最近访问。'))
  },[sessionId,current?.entry.id])
  const busy = useRef(false)
  const mounted = useRef(true)
  const [width, setWidth] = useState(innerWidth)
  const [height, setHeight] = useState(innerHeight)
  const hideTree = collapsed || zen || (!!split && !vertical && width-treeWidth<842)
  const stacked = vertical ? (height>=690 || width<842) : (width<842 && height>=690)
  const canSplit = !!split && !zen && (stacked ? height>=690 : width>=842)
  const folded = !!split && !canSplit && !zen
  const show = (page:PageName, entry?:Entry) => tools.current?.show(page,entry)
  useEffect(() => {
    const resize = () => {setWidth(innerWidth);setHeight(innerHeight)}
    window.addEventListener('resize',resize)
    if (initial) void openEntry(initial)
    const unsubscribe = window.coolNote.events.subscribe({ ...envelope(), sessionId, afterSeq: session.seq }, event => {
      if (event.sessionId !== sessionId) return
      if (event.type === 'changed' || event.type === 'recovered') {
        if (event.type==='recovered') fail(previous=>previous===offline||previous===serviceDown?'':previous)
        refresh()
        if (event.origin !== sessionId) {
          for (const tab of tabs.values()) {
            if (tab.dirty || tab.composing || tab.doc.kind==='docx' || tab.doc.draft) continue
            if (event.entityId && event.entityId!==tab.entry.id) continue
            void checkExternal(tab)
          }
        }
      } else fail(event.type === 'offline' ? offline : serviceDown)
    })
    return () => { mounted.current=false; unsubscribe(); window.removeEventListener('resize',resize); tabs.forEach(tab => tab.dispose()) }
  }, [])
  async function checkExternal(tab:Writer) {
    const docId=tab.entry.id
    try {
      const snapshot=await call(window.coolNote.document.open,{sessionId,docId,writable:false})
      const valid=()=>mounted.current && tabs.get(docId)===tab && !tab.dirty && !tab.composing && !busy.current
      if (!valid() || snapshot.rev===tab.doc.rev || snapshot.draft) return
      const doc = await call(window.coolNote.document.open,{sessionId,docId,writable:!tab.doc.readOnly})
      if (!valid()) return
      const next = new Writer(sessionId,{...tab.entry,rev:doc.rev},doc,notify)
      next.pinned=tab.pinned
      tabs.set(docId,next)
      tab.dispose(); notify()
    } catch { if (tabs.get(docId)===tab) fail('无法读取“'+tab.entry.name+'”的最新版本，请检查原文件。') }
  }
  async function flush(tab?: Writer, action:'save'|'switch'|'close'='save') {
    if (!tab || await tab.flush()) return true
    if (tab.protectedReason && !tab.composing && action!=='save') {
      // Switching keeps the editor mounted. Closing must leave a recoverable copy.
      if (action==='switch') {
        void tab.draft()
        return true
      }
      await tab.draft()
      tab.syncView?.()
      if (tab.canCloseTab) return true
    }
    if (tab!==split) activate(tab.entry.id)
    if (tab.composing) fail('请先完成输入法选词。')
    else if (!tab.protectedReason) fail('未能保存“' + tab.entry.name + '”，已取消离开。请重试或另存副本。')
    else if (action==='close' && !tab.draftError) fail('内容已变化，请再次关闭标签以保留最新草稿。')
    return false
  }
  async function flushDocs() {
    for (const tab of tabs.values()) if (!await flush(tab)) return false
    return ![...tabs.values()].some(tab => tab.dirty || tab.composing)
  }
  async function flushAll() {
    if (busy.current || copy || document.querySelector('dialog[open]')) return false
    if (await tools.current?.flush()===false) return false
    return flushDocs()
  }
  useLayoutEffect(() => window.coolNote.lifecycle.onClose(flushAll))
  async function openEntry(entry: Entry, range?:Range, side=false) {
    if (busy.current || entry.kind==='folder') return
    if (entry.kind==='map') { show('map',entry); return }
    busy.current = true
    try {
      if (current && current.entry.id !== entry.id && !await flush(current,'switch')) return
      let tab = tabs.get(entry.id)
      if (!tab) {
        const doc = await call(window.coolNote.document.open, { sessionId, docId: entry.id, writable:true })
        if (!mounted.current) return
        // While a deferred draft exists, this view cannot write over it.
        const recovery = doc.draft && doc.draft.content !== doc.content
        tab = new Writer(sessionId, {...entry,rev:doc.rev}, recovery ? { ...doc, readOnly: true } : doc, notify,!doc.readOnly)
        tab.pinned=layout.pins.includes(entry.id)
        tabs.set(entry.id,tab)
        if (recovery) setCopy({ writer: tab, draft: true })
      }
      if (side && active && entry.id!==activeId) { setSecond(entry.id); setZen(false) }
      else if (entry.id!==second) activate(entry.id)
      else if (!canSplit) { setSecond(activeId); activate(entry.id) }
      focus(entry.id)
      setFolder(entry.parentId ?? rootId)
      fail(''); notify()
      if (range) tab.pendingRange = range
      requestAnimationFrame(() => {
        if (!tab?.view || document.querySelector('dialog[open]')) return
        if (tab.pendingRange) tab.view.select(tab.pendingRange)
        else tab.view.focus()
      })
    } catch (e) { fail(reason(e)) }
    finally { busy.current = false }
  }
  async function reopen(tab:Writer) {
    if (!tab.doc.readOnly || busy.current || !await flush(tab)) return
    try {
      const doc=await call(window.coolNote.document.open,{sessionId, docId:tab.entry.id, writable:true,
        encoding:tab.doc.encoding==='GB18030'?'GB18030':undefined})
      if (!mounted.current || tabs.get(tab.entry.id)!==tab) return
      const recovery=doc.draft && doc.draft.content!==doc.content
      const replacement=new Writer(sessionId,tab.entry,recovery?{...doc,readOnly:true}:doc,notify,!doc.readOnly)
      replacement.pinned=tab.pinned
      tabs.set(tab.entry.id,replacement)
      if (recovery) setCopy({writer:replacement,draft:true})
      tab.dispose(); notify()
      if (doc.readOnly) fail('未获得编辑权限，请检查文件权限并关闭其他正在编辑的窗口。')
      else fail('')
    } catch(e){fail(reason(e))}
  }
  function remove(tab: Writer) {
    tab.dispose(); tabs.delete(tab.entry.id)
    if (tab.ownsLease) void call(window.coolNote.document.release,{
      sessionId, opId:id(), docId:tab.entry.id, leaseEpoch:tab.doc.leaseEpoch,
    }).catch(()=>fail('未能释放编辑权限，请重新打开笔记库。'))
    if (tab.entry.id===second) setSecond('')
    if (active===tab) {
      activate([...tabs.keys()].filter(k=>k!==second).at(-1) || (tabs.has(second)?second:''))
      if (tabs.size<2) setSecond('')
    }
    if (!tabs.size) setZen(false)
    notify()
  }
  async function close(tab: Writer) {
    if (busy.current || !await flush(tab,'close') || tabs.get(tab.entry.id)!==tab || !tab.canCloseTab) return
    closed.current = [...closed.current.slice(-19),tab.entry]
    remove(tab)
  }
  const affected = (entry:Entry) => [...tabs.values()].filter(t=>t.entry.id===entry.id || (entry.kind==='folder' && t.entry.path.startsWith(entry.path+'/')))
  async function beforeChange(entry:Entry) {
    if (busy.current) return false
    for (const tab of affected(entry)) {
      if (!await flush(tab)) return false
      if (tab.entry.id===entry.id) entry.rev=tab.doc.rev
    }
    return true
  }
  function changed(entry:Entry,next?:Entry) {
    for (const tab of affected(entry)) {
      if (!next) {
        if (!tab.dirty && !tab.composing) remove(tab)
        else fail('文件已经移动，当前修改仍在窗口中。请另存副本。')
      } else if (tab.entry.id===entry.id) {
        tab.entry=next
        tab.doc.rev=next.rev
      } else tab.entry={...tab.entry,path:next.path+tab.entry.path.slice(entry.path.length)}
    }
    refresh()
  }
  function newEntry(point:Point) { collapse(false); setZen(false); showMenu({point,parentId:folder}) }
  useEffect(() => {
    const command = (key:string) => {
      if (current?.composing || document.querySelector('dialog[open]')) return
      switch(key) {
        case 'save': void flush(current); break
        case 'find': current?.view?.find(); break
        case 'quick': case 'search': show(key); break
        case 'new': newEntry({x:120,y:240}); break
        case 'settings': setSettings(true); break
        case 'closeTab': if (current) void close(current); else window.close(); break
      }
    }
    const release = window.coolNote.system.onCommand(command)
    const keydown = (e:KeyboardEvent) => {
      if (e.isComposing || e.keyCode===229 || document.querySelector('dialog[open]')) return
      if (e.key==='Escape' && zen) setZen(false)
      if (e.defaultPrevented || current?.composing || !(e.metaKey||e.ctrlKey) || !e.shiftKey || e.altKey ||
          document.querySelector('.map-shell') || !(e.target instanceof Element) || e.target.closest('input,textarea,select'))return
      const key=e.key.toUpperCase()
      if(key===prefs.keys.reopen){
        const entry=closed.current.pop()
        if (entry)void openEntry(entry)
      }else if(key===prefs.keys.sidebar&&!zen)collapse(!collapsed)
      else if(key===prefs.keys.zen&&active)setZen(!zen)
      else if(key===prefs.keys.reverse&&canSplit)setVertical(!stacked)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown',keydown)
    return () => { window.removeEventListener('keydown',keydown);release() }
  })
  const visibleTabs = [...tabs.values()].sort((a,b)=>Number(b.pinned)-Number(a.pinned))
  const ratioIndex=stacked?1:0
  const panelSize=stacked?height-120:width-(hideTree?0:treeWidth)
  const minimum=Math.min(50,(stacked?280:420)/Math.max(1,panelSize)*100)
  const proportion=Math.min(100-minimum,Math.max(minimum,ratio[ratioIndex]))
  const tabNav = (tab:Writer) => <div className={'tab' + (current===tab ? ' current' : '')} key={tab.entry.id} draggable
    onDragStart={e=>e.dataTransfer.setData('application/x-cool-tab',tab.entry.id)}
    onDragOver={e=>{ if (e.dataTransfer.types.includes('application/x-cool-tab')) e.preventDefault() }}
    onDrop={e=>{
      const from=tabs.get(e.dataTransfer.getData('application/x-cool-tab'))
      if (!from || from===tab) return
      const order=visibleTabs.filter(t=>t!==from)
      order.splice(order.indexOf(tab),0,from)
      tabs.clear(); order.forEach(t=>tabs.set(t.entry.id,t)); notify()
    }}
    onContextMenu={e=>{ e.preventDefault(); setTabMenu({tab,point:{x:e.clientX,y:e.clientY}}) }}>
    <button className="grow" onClick={() => openEntry(tab.entry)} title={tab.entry.path}>
      {tab.pinned?<Pin/>:<Kind kind={tab.entry.kind}/>}<span className="truncate">{tab.entry.name}</span>{tab.dirty && ' •'}
    </button>
    <Tool label={'关闭 ' + tab.entry.name} data-testid="close-tab" onClick={() => close(tab)}><X/></Tool>
  </div>
  return <>
    <Title toggle={() => collapse(!collapsed)}>
      <span className="grow"/>
      {canSplit && <>
        <Tool label="交换分屏" onClick={()=>{ activate(second);setSecond(activeId) }}><ArrowLeftRight/></Tool>
        <Tool label="分屏换向" onClick={()=>setVertical(!stacked)}>{stacked?<Columns2/>:<Rows2/>}</Tool>
      </>}
      {split && <Tool label="合并为标签" onClick={()=>setSecond('')}><X/></Tool>}
      {active && <Tool label={zen?'退出专注':'专注写作'} onClick={()=>setZen(!zen)}>{zen?<Minimize2/>:<Maximize2/>}</Tool>}
    </Title>
    <div className={zen?"workspace writing-focus":"workspace"}>
      <aside className="sidebar" hidden={hideTree} style={{flexBasis:Math.min(treeWidth,width-420)}}>
        <button className="vault" data-testid="switch-vault" title="切换笔记库" onClick={async () => { if (await flushAll()) leave() }}>
          <Layers/><b className="truncate">{session.name}</b><ChevronDown/>
        </button>
        <button className="quick" onClick={()=>show('quick')}><Search/>搜索笔记<kbd>⌘P</kbd></button>
        <button onClick={()=>show('favorites')}><Star/>收藏夹</button>
        <button onClick={()=>show('recent')}><Clock/>最近访问</button>
        <button onClick={()=>show('maps')}><Workflow/>全部脑图</button>
        <button onClick={()=>show('graph')}><Network/>知识图谱</button>
        <Tree {...{ session,folder,setFolder,menu,showMenu,revision,openEntry,fail,show,beforeChange,changed }}
          split={entry=>void openEntry(entry,undefined,true)} active={current?.entry.id}/>
        <button onClick={()=>show('tags')}><Tags/>标签</button>
        <button onClick={()=>show('smart')}><FolderSearch/>智能文件夹</button>
        <button onClick={()=>show('search')}><FileSearch/>全文检索<kbd>⌘⇧F</kbd></button>
        <button onClick={()=>show('trash')}><Trash2/>废纸篓</button>
        <button onClick={()=>setSettings(true)}><Settings2/>设置</button>
        <div className="resize-tree" onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={e=>{ if (e.currentTarget.hasPointerCapture(e.pointerId)) setTreeWidth(Math.max(180,Math.min(e.clientX,600,width-420))) }}
          onDoubleClick={()=>setTreeWidth(260)}/>
      </aside>
      <main className="stage">
        {warning && <div role="alert" className="notice error">{warning}<Tool label="关闭提示" onClick={() => fail('')}><X/></Tool></div>}
        {folded && <div className="notice">窗口过小，暂以标签显示分屏内容。</div>}
        {!!tabs.size && !zen && <nav className="tabs">
          {visibleTabs.map(tabNav)}
          <Tool label="新建笔记" onClick={e => newEntry(below(e.currentTarget))}><Plus/></Tool>
        </nav>}
        {!active && <section className="empty">
          <NotebookPen/><h2>开始记录</h2><p>新建一篇笔记，或从已有的想法开始画脑图。</p>
          <div className="row">
            <button className="primary" onClick={e => newEntry(below(e.currentTarget))}><Plus/>新建笔记</button>
            <button className="secondary" onClick={()=>show('newMap')}><Workflow/>新建脑图</button>
          </div>
        </section>}
        <div className={'panes' + (stacked?' vertical':'')} hidden={!active}>
          {visibleTabs.map(tab => <div className="pane" hidden={active!==tab && (!canSplit || split!==tab)}
            style={{order:tab===active?0:2, flex:canSplit && tab===active?'0 0 '+proportion+'%':'1'}}
            key={tab.entry.id+'-'+tab.doc.leaseEpoch} onFocusCapture={()=>focus(tab.entry.id)} onPointerDown={()=>focus(tab.entry.id)}>
            <DocumentView writer={tab} reopen={()=>void reopen(tab)} save={() => void flush(tab)} resolve={() => void tab.capture().then(ok=>{ if (ok) setCopy({writer:tab}) })} show={show}/>
          </div>)}
          {canSplit && <div className="resize-split" onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
            onDoubleClick={()=>updateLayout({...layout,ratio:[56,50]})}
            onPointerMove={e=>{
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
              const box=e.currentTarget.parentElement!.getBoundingClientRect()
              const min=stacked?280:420, size=stacked?box.height:box.width
              const fraction=Math.min(size-min,Math.max(min,stacked?e.clientY-box.top:e.clientX-box.left))/size
              updateLayout(old=>({...old,ratio:old.ratio.map((val,i)=>i===ratioIndex?100*fraction:val)}))
            }}/>}
        </div>
      </main>
    </div>
    {tabMenu && <Popup point={tabMenu.point} close={()=>setTabMenu(undefined)}>
      <button onClick={()=>{const k=tabMenu.tab.entry.id
        tabMenu.tab.pinned=!tabMenu.tab.pinned
        updateLayout(old=>({...old,pins:tabMenu.tab.pinned?[...old.pins,k]:old.pins.filter(id=>id!==k)}))}}><Pin/>{tabMenu.tab.pinned?'取消固定':'固定标签'}</button>
      {tabMenu.tab!==active && <button onClick={()=>openEntry(tabMenu.tab.entry,undefined,true)}><Columns2/>在右侧打开</button>}
      <button onClick={async()=>{for (const t of visibleTabs) if (t!==tabMenu.tab && !t.pinned) await close(t)}}>关闭其他标签</button>
      <button onClick={async()=>{for(const t of visibleTabs.slice(visibleTabs.indexOf(tabMenu.tab)+1)) if(!t.pinned) await close(t)}}>关闭右侧标签</button>
    </Popup>}
    {settings && <Settings session={session} close={()=>setSettings(false)}
      treeWidth={treeWidth} setTreeWidth={setTreeWidth} resetLayout={()=>{
        tabs.forEach(t=>{t.pinned=false})
        updateLayout(initialLayout);setZen(false);setSecond('')
      }}
      backup={()=>{setSettings(false);show('backup')}} health={()=>{setSettings(false);show('health')}}/>}
    {copy && <CopyDialog writer={copy.writer} draft={copy.draft} close={() => {
      if (copy.draft) remove(copy.writer)
      setCopy(undefined)
    }} copied={entry => {
      setCopy(undefined); remove(copy.writer); refresh()
      void call(window.coolNote.document.open, { sessionId, docId:entry.id, writable:true }).then(doc => {
        tabs.set(entry.id,new Writer(sessionId, entry, doc, notify))
        activate(entry.id); focus(entry.id); fail('')
      }).catch(e => fail(reason(e)))
    }}/>}
    <Tools ref={tools} session={session} current={current?.entry ?? null} folderId={folder}
      getText={()=>current?.view?.getText() ?? null} flush={flushDocs} openEntry={openEntry} refresh={async()=>refresh()}
      replaceText={async(expected,next,guard)=>{
        if (!current || current.composing || current.dirty || current.doc.readOnly || current.doc.kind==='docx' ||
          current.content.replace(/\r\n?/g,'\n')!==expected || !current.view?.replace(next)) return false
        return current.flush(guard)
      }}/>
  </>
}
function App() {
  const [initial, setInitial] = useState<DataOf<'system.initial'>>()
  const { theme, reduced } = usePrefs()
  useEffect(() => { void call(window.coolNote.system.initial,{}).then(setInitial).catch(()=>setInitial({})) },[])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const sync = () => {
      document.documentElement.dataset.theme = theme==='system' ? media.matches ? 'dark' : 'light' : theme
      document.documentElement.dataset.reduced = String(reduced)
    }
    sync()
    media.addEventListener('change',sync)
    return () => media.removeEventListener('change',sync)
  }, [theme,reduced])
  if (!initial) return <Title/>
  return initial.session ? <Workspace key={initial.session.sessionId} session={initial.session} initial={initial.entry} leave={() => setInitial({})}/> :
    <><Title/><Welcome enter={session=>setInitial({session})}/></>
}
createRoot(document.getElementById('root')!).render(<App/>)
