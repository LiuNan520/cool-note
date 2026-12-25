import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChevronDown, Layers, NotebookPen, PanelLeft, Plus, RefreshCw, X } from 'lucide-react'
import type { Entry, VaultSession } from '@cool-note/contracts'
import { below, Kind, Tool } from '../../../../packages/ui/src/controls'
import { Writer } from './writer'
import { call, envelope, reason } from './bridge'
import { Welcome } from './welcome'
import { Tree, type NewMenu } from './tree'
import { DocumentView, CopyDialog } from './document'
import './styles.css'

const mac = navigator.platform.startsWith('Mac')
function Title({ toggle }: { toggle?: () => void }) {
  return <header className={'titlebar' + (mac ? ' mac' : '')}>
    {toggle && <Tool label="切换侧栏" onClick={toggle}><PanelLeft/></Tool>}<strong>Cool Note</strong>
  </header>
}
function Workspace({ session, leave }: { session: VaultSession; leave: () => void }) {
  const { sessionId, rootId } = session
  const [collapsed, collapse] = useState(false)
  const [folder, setFolder] = useState(rootId)
  const [menu, showMenu] = useState<NewMenu>()
  const [revision, refresh] = useReducer(n => n+1, 0)
  const [, notify] = useReducer(n => n+1, 0)
  const [warning, fail] = useState('')
  const [copy, setCopy] = useState<{ writer: Writer; draft?: boolean }>()
  const tabs = useRef(new Map<string,Writer>()).current
  const [activeId, activate] = useState('')
  const active = tabs.get(activeId)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    const unsubscribe = window.coolNote.events.subscribe({ ...envelope(), sessionId, afterSeq: session.seq }, event => {
      if (event.sessionId !== sessionId) return
      if (event.type === 'changed' || event.type === 'recovered') refresh()
      else fail(event.type === 'offline' ? '笔记库目录离线，请重新连接后再保存。' : '暂时无法写入，请检查本地服务和目录权限。')
    })
    return () => { mounted.current = false; unsubscribe(); tabs.forEach(tab => tab.dispose()) }
  }, [])
  async function flush(tab?: Writer) {
    if (!tab || await tab.flush()) return true
    activate(tab.entry.id)
    if (tab.composing) fail('请先完成输入法选词。')
    else fail('未能保存“' + tab.entry.name + '”，已取消离开。请重试或另存副本。')
    return false
  }
  async function flushAll() {
    if (busy.current || document.querySelector('dialog[open]')) return false
    for (const tab of tabs.values()) if (!await flush(tab)) return false
    return ![...tabs.values()].some(tab => tab.dirty || tab.composing)
  }
  useLayoutEffect(() => window.coolNote.lifecycle.onClose(flushAll))
  async function openEntry(entry: Entry) {
    if (busy.current) return
    if (entry.kind !== 'txt') { fail('此格式暂时无法在当前视图中打开。'); return }
    busy.current = true
    try {
      if (active && active.entry.id !== entry.id && !await flush(active)) return
      let tab = tabs.get(entry.id)
      if (!tab) {
        const doc = await call(window.coolNote.document.open, { sessionId, docId: entry.id, writable:true })
        if (!mounted.current) return
        // A deferred draft must survive another open and unrelated edits. Do not
        // allow this view to write until the draft has been rescued as a copy.
        const recovery = doc.draft && doc.draft.content !== doc.content
        tab = new Writer(sessionId, entry, recovery ? { ...doc, readOnly: true } : doc, notify)
        tabs.set(entry.id,tab)
        if (recovery) setCopy({ writer: tab, draft: true })
      }
      activate(entry.id)
      setFolder(entry.parentId ?? rootId)
      fail('')
      notify()
    } catch (e) { fail(reason(e)) }
    finally { busy.current = false }
  }
  function remove(tab: Writer) {
    tab.dispose()
    tabs.delete(tab.entry.id)
    if (active === tab) activate([...tabs.keys()].at(-1) || '')
    notify()
  }
  async function close(tab: Writer) {
    if (busy.current || !await flush(tab) || tab.dirty || tab.composing) return
    remove(tab)
  }
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || document.querySelector('dialog[open]') || !(e.metaKey || e.ctrlKey)) return
      if (active && e.key.toLowerCase() === 's') { e.preventDefault(); void flush(active) }
      if (active && e.key.toLowerCase() === 'w') { e.preventDefault(); void close(active) }
    }
    window.addEventListener('keydown',keydown)
    return () => window.removeEventListener('keydown',keydown)
  })
  return <>
    <Title toggle={() => collapse(!collapsed)}/>
    <div className="workspace">
      {!collapsed && <aside className="sidebar">
        <button className="vault" data-testid="switch-vault" title="切换笔记库" onClick={async () => { if (await flushAll()) leave() }}>
          <Layers/><b className="truncate">{session.name}</b><ChevronDown/>
        </button>
        <Tree {...{ session, folder, setFolder, menu, showMenu, revision, openEntry, fail }} active={activeId}/>
        <button onClick={() => refresh()}><RefreshCw/>刷新文件树</button>
      </aside>}
      <main className="stage">
        {warning && <div role="alert" className="notice error">{warning}<Tool label="关闭提示" onClick={() => fail('')}><X/></Tool></div>}
        {!!tabs.size && <nav className="tabs">
          {[...tabs.values()].map(tab => <div className={'tab' + (active === tab ? ' current' : '')} key={tab.entry.id}>
            <button className="grow" onClick={() => openEntry(tab.entry)} title={tab.entry.path}>
              <Kind kind={tab.entry.kind}/><span className="truncate">{tab.entry.name}</span>{tab.dirty && ' •'}
            </button>
            <Tool label={'关闭 ' + tab.entry.name} data-testid="close-tab" onClick={() => close(tab)}><X/></Tool>
          </div>)}
          <Tool label="新建笔记" onClick={e => { collapse(false); showMenu({point: below(e.currentTarget),parentId: folder}) }}><Plus/></Tool>
        </nav>}
        {!active && <section className="empty">
          <NotebookPen/><h2>开始记录</h2><p>新建一篇笔记，或从左侧文件树打开已有笔记。</p>
          <button className="primary" onClick={e => { collapse(false); showMenu({point: below(e.currentTarget),parentId:folder}) }}><Plus/>新建笔记</button>
        </section>}
        {[...tabs.values()].map(tab => <div className="pane" hidden={active !== tab} key={tab.entry.id}>
          <DocumentView writer={tab} save={() => void flush(tab)} resolve={() => setCopy({writer:tab})}/>
        </div>)}
      </main>
    </div>
    {copy && <CopyDialog writer={copy.writer} draft={copy.draft} close={() => {
      if (copy.draft) remove(copy.writer)
      setCopy(undefined)
    }} copied={entry => {
      setCopy(undefined)
      remove(copy.writer)
      refresh()
      activate('')
      void call(window.coolNote.document.open, { sessionId, docId:entry.id, writable:true }).then(doc => {
        tabs.set(entry.id,new Writer(sessionId, entry, doc, notify))
        activate(entry.id); fail('')
      }).catch(e => fail(reason(e)))
    }}/>}
  </>
}

function App() {
  const [session, setSession] = useState<VaultSession>()
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const sync = () => { document.documentElement.dataset.theme = media.matches ? 'dark' : 'light' }
    sync()
    media.addEventListener('change',sync)
    return () => media.removeEventListener('change',sync)
  }, [])
  return session ? <Workspace session={session} leave={() => setSession(undefined)}/> :
    <><Title/><Welcome enter={setSession}/></>
}
createRoot(document.getElementById('root')!).render(<App/>)
