import {forwardRef,useEffect,useImperativeHandle,useReducer,useRef,useState} from 'react'
import type {DataOf,Entry,Link,Graph} from '@cool-note/contracts'
import {uid,resolveAnchor} from '../../contracts/src/model'
import {Dialog} from '../../ui/src/controls'
import {Board} from './Board'
import {Backup} from './Backup'
import {Exchange} from './Exchange'
import {Relations} from './Relations'
import {Browser,HistoryPanel} from './Library'
import {NewMap,LinkNote,AddReference,SyncPanel} from './MapDialogs'
import {BoardState,message,invoke} from './controller'
import type {ToolsHandle,ToolsProps,PageName,Range} from './types'
import './features.css'
export * from './types'
export {restoreBackup} from './Backup'

type Page=PageName|'attach'|'note'|'sync'
const titles:Record<Page,string>={
  newMap:'新建脑图',map:'脑图',maps:'全部脑图',favorites:'收藏夹',recent:'最近访问',quick:'快速打开',search:'全文检索',graph:'知识图谱',
  trash:'废纸篓',history:'历史版本',tags:'标签',backup:'备份与恢复',generate:'从标题生成脑图',link:'关联脑图',backlinks:'反向引用',import:'导入与导出',
  health:'笔记库健康检查',smart:'智能文件夹',attach:'关联已有内容',note:'新建关联笔记',sync:'核对来源'
}
type Panel={page:Page;entry?:Entry;nodeId?:string;source?:DataOf<'library.text'>;selection?:ReturnType<ToolsProps['getText']>;selected?:string[]}
export const Tools=forwardRef<ToolsHandle,ToolsProps>(function Tools(props,ref){
  const {session:{sessionId},current,folderId}=props
  const {library}=window.coolNote
  const [panel,set]=useState<Panel>()
  const [catalog,update]=useState<DataOf<'library.catalog'>>({items:[],smart:[]})
  const [notice,notify]=useState('')
  const [board,replace]=useState<BoardState>()
  const [focus,locate]=useState<string>()
  const [back,remember]=useState<{entry:Entry;nodeId?:string}>()
  const [,paint]=useReducer(n=>n+1,0)
  const pending=useRef(false)
  const leaving=useRef(false)
  const close=()=>{set(undefined);notify('')}
  const report=(e:unknown)=>notify(message(e))
  const run=(fn:()=>Promise<unknown>)=>{void fn().catch(report)}
  useEffect(()=>()=>board?.dispose(),[board])
  useEffect(()=>{
    if(!notice||panel)return
    const t=setTimeout(()=>notify(''),6600)
    return()=>clearTimeout(t)
  },[notice,panel])
  const fetchCatalog=async()=>{
    const result=await invoke(library.catalog,{sessionId})
    update(result)
    return result
  }
  const reload=async()=>{await fetchCatalog();await props.refresh()}
  const flush=async()=>!pending.current&&!leaving.current&&(!board||await board.flush())
  const sync=async()=>{
    if(board&&!await board.flush())throw new Error(board.error)
    if(!await props.flush())throw new Error('请先完成输入并处理笔记的保存提示。')
  }
  async function navigate(entry?:Entry,range?:Range,nodeId?:string){
    if(leaving.current)return
    leaving.current=true
    try{
      await sync()
      if(entry?.kind==='map'){
        const data=await invoke(library.map,{sessionId,id:entry.id})
        await invoke(library.mark,{sessionId,id:entry.id,visited:true,opId:uid()})
        await reload()
        if(board&&!await board.flush())throw new Error(board.error)
        if(data.entry.id!==board?.entry.id)replace(new BoardState(sessionId,data,paint))
        locate(nodeId)
        close()
        if(nodeId&&!data.graph.nodes.some(n=>n.id===nodeId))notify('目标节点已失联，已打开脑图。')
      }else{
        replace(undefined);locate(undefined);close()
        await props.refresh()
        if(entry)await props.openEntry(entry,range)
      }
    }finally{leaving.current=false}
  }
  async function create(name:string,graph:Graph,nodeId?:string){
    const {entry}=await invoke(library.create,{sessionId,opId:uid(),name,parentId:board?.entry.parentId??folderId,graph})
    await navigate(entry,undefined,nodeId)
  }
  function go(link:Link){
    run(async()=>{
      await sync()
      const item=(await fetchCatalog()).items.find(i=>i.id===link.docId)
      if(!item)throw new Error('原目标已失联，请检查废纸篓或重新关联。')
      const node=board?.graph.nodes.find(n=>n.links.some(l=>l.id===link.id))
      if(board&&node)remember({entry:board.entry,nodeId:node.id})
      if(item.kind==='map')return navigate(item,undefined,link.nodeId)
      if(!link.quote)return navigate(item)
      const {entry,content}=await invoke(library.text,{sessionId,id:item.id})
      const result=resolveAnchor(link,content,entry.rev)
      await navigate(item,result.status==='found'?result:undefined)
      if(result.status!=='found')notify(result.status==='missing'?'原选文已变化，已打开文件。':'找到多处相似选文，请在笔记内查找确认。')
    })
  }
  function show(page:Page,entry?:Entry,nodeId?:string,selected?:string[]){
    if(pending.current||leaving.current)return
    if(page==='map'&&entry){run(()=>navigate(entry));return}
    const selection=page==='link'&&current?.id===entry?.id?props.getText():null
    pending.current=true
    notify('')
    run(async()=>{
      try{
        await sync()
        await fetchCatalog()
        let source:Panel['source']
        if(page==='generate'||page==='link'||page==='sync'){
          const id=page==='sync'?board?.graph.sync?.docId:entry?.id
          if(!id)throw new Error('NOT_FOUND')
          source=await invoke(library.text,{sessionId,id})
          if(selection&&selection.to!==selection.from&&selection.content!==source.content)throw new Error('选文与已保存的原件不一致，请重新选择。')
          if(page==='generate'&&source.entry.kind==='docx')throw new Error('目前可从 Markdown 和 TXT 的标题生成脑图。')
        }
        set({page,entry,nodeId,source,selection,selected})
      }finally{pending.current=false}
    })
  }
  useImperativeHandle(ref,()=>({show,flush}))
  const shared={sessionId,open:navigate,notify,run,close,create}
  const body=({page,entry,nodeId,source,selection,selected}:Panel)=>{
    switch(page){
      case 'newMap':case 'generate':return <NewMap {...shared} source={source}/>
      case 'link':return source&&<LinkNote {...shared} source={source} selection={selection??null} catalog={catalog.items}/>
      case 'note':case 'attach':return board&&nodeId&&<AddReference {...shared} sourceId={nodeId} catalog={catalog.items} board={board} makeNote={page==='note'}/>
      case 'sync':return board&&source&&<SyncPanel {...shared} source={source} board={board} replace={current?.id===source.entry.id?props.replaceText:undefined}/>
      case 'history':return entry&&<HistoryPanel {...shared} entry={entry} apply={g=>{
        if(!board||board.entry.id!==entry.id)return
        board.change(g);close();run(async()=>{if(!await board.flush())throw new Error(board.error)})
      }}/>
      case 'backup':return <Backup {...shared} flush={async()=>await flush()&&await props.flush()}/>
      case 'import':return <Exchange {...shared} catalog={catalog} board={board} parentId={board?.entry.parentId??folderId} selected={selected} show={show}/>
      case 'graph':return <Relations {...shared} catalog={catalog}/>
      default:return <Browser {...shared} page={page} target={entry} catalog={catalog} reload={reload} show={show}/>
    }
  }
  return <>
    {board&&<Board key={board.entry.id} vaultId={props.session.vaultId} state={board} catalog={catalog.items} focus={focus} go={go} report={report}
      exit={()=>run(()=>navigate())} create={()=>show('newMap')} exchange={ids=>show('import',board.entry,undefined,ids)}
      history={()=>show('history',board.entry)} sync={()=>show('sync',board.entry)} newNote={id=>show('note',board.entry,id)} chooseLink={id=>show('attach',board.entry,id)}/>}
    {panel&&<Dialog key={panel.page+panel.entry?.id} className="fn-dialog" title={titles[panel.page]} close={close}>
      <div className="fields">{body(panel)}</div>
      <footer><span className="grow" role="status">{notice}</span><button className="secondary" onClick={close}>关闭</button></footer>
    </Dialog>}
    {!panel&&(notice||back)&&<div className="fn-notice" role="status">{notice}
      {back&&<button onClick={()=>run(async()=>{await navigate(back.entry,undefined,back.nodeId);remember(undefined)})}>返回「{back.entry.name}」</button>}
      <button aria-label="关闭消息" onClick={()=>{remember(undefined);notify('')}}>×</button>
    </div>}
  </>
})

