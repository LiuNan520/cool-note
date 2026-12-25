import { useEffect, useRef, useState } from 'react'
import type { Entry, VaultSession } from '@cool-note/contracts'
import { ChevronDown, ChevronRight, FolderPlus, Plus } from 'lucide-react'
import { below, Kind, Popup, Tool, type Point } from '../../../../packages/ui/src/controls'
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
  revision: number; menu?: NewMenu; showMenu: (menu?: NewMenu) => void
}
export function Tree({ session, active, openEntry, folder, setFolder, fail, revision, menu, showMenu }: TreeProps) {
  const { sessionId, rootId } = session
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
      {tree[parentId]?.map(entry => {
        const folderRow = entry.kind === 'folder'
        const open = expanded.has(entry.id)
        const selected = active === entry.id || (folderRow && folder === entry.id && !active)
        return <div key={entry.id}>
          <div className={'tree-row' + (selected ? ' selected' : '')} style={{ paddingLeft: depth * 18 + 3 }}>
            <button className="grow" title={entry.path} data-entry-id={entry.id} aria-expanded={folderRow ? open : undefined}
              onClick={() => { if (folderRow) openFolder(entry.id, true); else { setFolder(parentId); void openEntry(entry) } }}
              onContextMenu={e => { e.preventDefault(); showMenu({ point: {x:e.clientX, y:e.clientY}, parentId: folderRow ? entry.id : parentId }) }}>
              <span className="disclosure">{folderRow && (open ? <ChevronDown/> : <ChevronRight/>)}</span>
              <Kind kind={entry.kind} expanded={open}/><span className="truncate">{folderRow ? entry.name : entry.name.replace(/\.(md|txt|docx)$/i,'')}</span>
            </button>
            {folderRow && <Tool label={'在“' + entry.name + '”中新建'} onClick={e => showMenu({ point: below(e.currentTarget), parentId: entry.id })}><Plus/></Tool>}
          </div>
          {folderRow && open && rows(entry.id, depth+1)}
        </div>
      })}
    </>
  }
  return <div className="tree" onKeyDown={e => {
    if (e.nativeEvent.isComposing || e.target instanceof HTMLInputElement || (!e.metaKey && !e.ctrlKey)) return
    if (e.key.toLowerCase() === 'n') {
      e.preventDefault()
      if (e.shiftKey) begin('folder', folder)
      else showMenu({parentId: folder, point: below(e.target as Element)})
    }
  }}>
    <div className="tree-head row"><button className="grow" onClick={() => setFolder(rootId)} title="选择根目录">文件</button>
      <Tool label="新建" data-testid="new-entry" onClick={e => showMenu({point: below(e.currentTarget), parentId: folder})}><Plus/></Tool>
    </div>
    <div className="tree-list">{rows(rootId)}</div>
    {menu && <Popup point={menu.point} close={() => showMenu()}>
      <button data-testid="new-folder" onClick={() => begin('folder', menu.parentId)}><FolderPlus/>新建文件夹<kbd>⌘⇧N</kbd></button>
      <button data-testid="new-txt" onClick={() => begin('txt', menu.parentId)}><Kind kind="txt"/>TXT 文本</button>
    </Popup>}
  </div>
}
