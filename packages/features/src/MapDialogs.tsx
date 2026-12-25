import {useEffect,useMemo,useState} from 'react'
import {Network,Workflow} from 'lucide-react'
import {type Graph,type Entry,type Link,type DataOf,type CatalogItem} from '@cool-note/contracts'
import {uid,blank,card,generate,headings,reconcile,anchor} from '../../contracts/src/model'
import {attach,BoardState,freshPoint,invoke} from './controller'
import type {ToolsProps} from './types'
import type {LibraryProps} from './Library'

type ActionProps=Pick<LibraryProps,'sessionId'|'run'|'open'|'notify'|'close'>
type MapAction=ActionProps & {create:(name:string,graph:Graph,focus?:string)=>Promise<void>}
type Mode=NonNullable<Graph['sync']>['mode']
type Source=DataOf<'library.text'>
const modes={independent:'独立副本',follow:'笔记 → 脑图',both:'双向核对'}
export function NewMap({run,create,source}:MapAction & {source?:Source}){
  const [name,setName]=useState(source?source.entry.name.replace(/\.[^.]+$/,'')+' · 大纲':'我的画布')
  const [mode,choose]=useState<Graph['mode']>(source?'tree':'free')
  const [sync,setSync]=useState<Mode>('independent')
  const graph=useMemo(()=>source?generate(source.entry,source.content,sync):blank(mode),[source,mode,sync])
  const submit=()=>run(()=>create(name.trim(),graph))
  return <>
    <label>脑图名称<input data-testid="map-name" value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>{
      if(!e.nativeEvent.isComposing&&e.key==='Enter'&&name.trim())submit()
    }}/></label>
    {source?<><label>与笔记的关系<select value={sync} onChange={e=>setSync(e.target.value as Mode)}>{Object.entries(modes).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <p>来源为 {source.entry.path}。{sync==='independent'?'保留跳转关联，标题可独立修改。':'从脑图左下角核对来源，预览后确认修改。'}{sync==='both'&&'每篇笔记仅允许一张双向脑图。'}</p>
      <strong>预览 · {graph.nodes.length-1} 个标题</strong>
      <div className="result-list">{graph.nodes.length===1?<p>未发现可用的标题。支持 Markdown 的 # 标题和 TXT 的数字编号标题。</p>:
        graph.nodes.map(n=><div key={n.id} style={{padding:'4px',paddingLeft:(n.source?.level??0)*16+4}}>{n.name}</div>)}</div></>:
      <div className="row"><button className="choice" aria-pressed={mode==='free'} onClick={()=>choose('free')}><Workflow/>自由画布</button>
        <button className="choice" aria-pressed={mode==='tree'} onClick={()=>choose('tree')}><Network/>树状脑图</button></div>}
    <button className="primary" disabled={!name.trim()||!!source&&graph.nodes.length===1} data-testid="confirm-map" onClick={submit}>创建脑图</button>
  </>
}

function useMap(sessionId:string,id:string,run:ActionProps['run']){
  const [data,set]=useState<DataOf<'library.map'>>()
  useEffect(()=>{
    let live=true
    if(id)run(async()=>{const r=await invoke(window.coolNote.library.map,{sessionId,id});if(live)set(r)})
    return ()=>{live=false}
  },[id,sessionId])
  return data?.entry.id===id?data:undefined
}
export function LinkNote({sessionId,catalog,source,selection,create,open,run}:MapAction&{
  catalog:CatalogItem[];source:Source;selection:ReturnType<ToolsProps['getText']>
}){
  const maps=catalog.filter(e=>e.kind==='map')
  const [id,pick]=useState(maps[0]?.id??'')
  const [node,setNode]=useState('')
  const [mapName,title]=useState('我的画布')
  const {entry,content}=source
  const sel=selection?.content===content?selection:null
  const sample=sel?content.slice(sel.from,sel.to):''
  const [name,rename]=useState(sample.trim().slice(0,64)||entry.name)
  const data=useMap(sessionId,id,run)
  const link=sel?anchor(entry.id,entry.rev,content,sel.from,sel.to):{id:uid(),docId:entry.id,kind:'file' as const}
  async function linkNow(){
    const fresh=await invoke(window.coolNote.library.text,{sessionId,id:entry.id})
    if(fresh.entry.rev!==entry.rev||fresh.content!==content)throw new Error('笔记内容变化，请重新选择。')
    const g=data?.graph??blank()
    const n=node?g.nodes.find(i=>i.id===node):card(name.trim(),freshPoint(g,{x:60,y:120}),g.mode==='tree'?g.nodes[0]?.id:null)
    if(!n||n.lock==='all')throw new Error('READ_ONLY')
    const updated=attach(n,link)
    const graph={...g,nodes:node?g.nodes.map(i=>i===n?updated:i):[...g.nodes,updated]}
    if(!id)return create(mapName,graph,n.id)
    if(!data)throw new Error('NOT_FOUND')
    if(n!==updated)await invoke(window.coolNote.library.save,{sessionId,id,opId:uid(),graph,baseRev:data.entry.rev})
    await open(data.entry,undefined,n.id)
  }
  return <>
    <p>{entry.path} · {sample?'选中 '+sample.length+' 个字符':'整篇笔记'}</p>
    {sample&&<pre>{sample.slice(0,360)}</pre>}
    <label>目标脑图<select aria-label="目标脑图" value={id} onChange={e=>{pick(e.target.value);setNode('')}}>
      <option value="">创建新脑图</option>{maps.map(i=><option key={i.id} value={i.id}>{i.path}</option>)}</select></label>
    {!id&&<label>脑图名称<input value={mapName} onChange={e=>title(e.target.value)}/></label>}
    {data&&<label>目标节点<select value={node} onChange={e=>setNode(e.target.value)}><option value="">添加新节点</option>
      {data.graph.nodes.map(n=><option key={n.id} value={n.id} disabled={n.lock==='all'}>{n.name}</option>)}</select></label>}
    {!node&&<label>节点名称<input value={name} onChange={e=>rename(e.target.value)} maxLength={512}/></label>}
    <button data-testid="confirm-link" className="primary" disabled={!!id&&!data||!id&&!mapName.trim()||!node&&!name.trim()||sample.length>64000} onClick={()=>run(linkNow)}>建立关联</button>
    {sample.length>64000&&<p>选文过长，请选择不超过 64,000 个字符。</p>}
  </>
}

export function AddReference({board,catalog,sourceId,makeNote,sessionId,open,run,close}:ActionProps&{
  board:BoardState;catalog:CatalogItem[];sourceId:string;makeNote:boolean
}){
  const node=board.graph.nodes.find(n=>n.id===sourceId)
  const choices=catalog.filter(i=>i.kind!=='folder')
  const [id,choose]=useState(choices.find(i=>i.id!==board.entry.id)?.id??choices[0]?.id??'')
  const [target,setTarget]=useState('')
  const [name,rename]=useState(node?.name??'')
  const entry=choices.find(i=>i.id===id)
  const map=useMap(sessionId,!makeNote&&entry?.kind==='map'?id:'',run)
  const save=async()=>{
    if(!node||node.lock==='all')throw new Error('READ_ONLY')
    if(!await board.flush())throw new Error(board.error)
    const note=makeNote?(await invoke(window.coolNote.tree.create,{sessionId,opId:uid(),parentId:board.entry.parentId!,name:/\.md$/i.test(name)?name:name+'.md',kind:'md'})).entry:entry
    if(!note)throw new Error('NOT_FOUND')
    const link:Link={id:uid(),docId:note.id,kind:target?'node':note.kind==='map'?'map':'file',nodeId:target||undefined}
    board.change({...board.graph,nodes:board.graph.nodes.map(n=>n.id===sourceId?attach(n,link):n)})
    if(!await board.flush())throw new Error(board.error)
    if(makeNote)await open(note)
    close()
  }
  return <>
    <p>在节点「{node?.name}」中添加关联</p>
    {makeNote?<label>Markdown 笔记名称<input value={name} onChange={e=>rename(e.target.value)}/></label>:<>
      <label>选择笔记或脑图<select value={id} onChange={e=>{choose(e.target.value);setTarget('')}}>{choices.map(i=><option value={i.id} key={i.id}>{i.path}</option>)}</select></label>
      {map&&<label>定位到<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">整张脑图</option>
        {map.graph.nodes.filter(n=>map.entry.id!==board.entry.id||n.id!==node?.id).map(n=><option value={n.id} key={n.id}>{n.name}</option>)}</select></label>}</>}
    <button className="primary" disabled={makeNote?!name.trim():!entry} onClick={()=>run(save)}>{makeNote?'创建并关联':'添加关联'}</button>
  </>
}

export function planSync(graph:Graph,source:Source){
  const {entry,content}=source
  const result=reconcile(graph,content,entry.kind,entry.rev)
  const parsed=headings(content,entry.kind)
  let next=content
  const pending=graph.nodes.filter(n=>n.source&&n.name!==n.source.baseline)
  const changes=pending.slice().sort((a,b)=>b.source!.ordinal-a.source!.ordinal)
  let safe=!result.conflicts.length&&graph.sync?.mode==='both'
  for(const n of changes){
    const h=parsed[n.source!.ordinal]
    if(!h||!n.name.trim()||/[\r\n]/.test(n.name)||h.name!==n.source!.baseline&&h.name!==n.name){safe=false;break}
    next=next.slice(0,h.start)+n.name+next.slice(h.end)
  }
  const after=headings(next,entry.kind)
  if(parsed.length!==after.length||pending.some(n=>after[n.source!.ordinal]?.name!==n.name))safe=false
  return {...result,pending,next,safe}
}

export function SyncPanel({board,source,sessionId,run,notify,close,replace}:ActionProps&{
  board:BoardState;source:Source;replace?:ToolsProps['replaceText']
}){
  const [working,setWorking]=useState(false)
  if(!board.graph.sync)return <p>{board.error||'正在解除同步…'}</p>
  const {graph,conflicts,pending,next,safe}=planSync(board.graph,source)
  const changed=graph.nodes.filter((n,i)=>n.name!==board.graph.nodes[i]?.name)
  async function apply(push=false,detach=false){
    if(working)return
    setWorking(true)
    try{await confirm(push,detach)}finally{setWorking(false)}
  }
  async function confirm(push:boolean,detach:boolean){
    if(!await board.flush())throw new Error(board.error)
    const current=await invoke(window.coolNote.library.map,{sessionId,id:board.entry.id})
    if(current.entry.rev!==board.entry.rev||current.graph.sync?.docId!==source.entry.id||
        (push&&current.graph.sync.mode!=='both'))throw new Error('脑图版本或同步关系已变化，原文未改动。请重新打开脑图。')
    const doc=await invoke(window.coolNote.library.text,{sessionId,id:source.entry.id})
    if(doc.content!==source.content||doc.entry.rev!==source.entry.rev)throw new Error('笔记有新的修改，请重新核对。')
    if(detach)board.change({...board.graph,sync:undefined,nodes:board.graph.nodes.map(n=>({...n,source:undefined}))})
    else if(push){
      if(!safe||!await replace?.(doc.content,next,{mapId:current.entry.id,rev:current.entry.rev}))throw new Error('不能安全回写，请先打开来源笔记的可编辑视图。')
      const saved=await invoke(window.coolNote.library.text,{sessionId,id:source.entry.id})
      if(saved.content!==next)throw new Error('写入后原件已变化，请重新核对。')
      board.change(reconcile(board.graph,saved.content,saved.entry.kind,saved.entry.rev).graph)
    }else board.change(graph)
    if(!await board.flush())throw new Error(board.error)
    close();notify(detach?'已转为独立脑图，原关联保留。':'已保存核对结果。')
  }
  return <>
    <p>{source.entry.path} · 版本 {source.entry.rev} · {modes[board.graph.sync.mode]}</p>
    <div className="result-list">
      {changed.map(n=><p key={n.id}>笔记 → 脑图　{n.source?.ordinal!+1}. {n.name}</p>)}
      {pending.map(n=><p key={n.id}>脑图改动　{n.source?.baseline} → {n.name}</p>)}
      {conflicts.map(c=><p className="error" key={c.nodeId}>{c.reason} · {c.note} / {c.graph}，保留两侧内容。</p>)}
      {!changed.length&&!pending.length&&!conflicts.length&&<p>未发现标题差异。</p>}
    </div>
    <p>仅更新已核对的标题。章节增删或位置变化会暂停回写。</p>
    <div className="row">
      <button disabled={working} onClick={()=>run(()=>apply(false,true))}>解除同步</button>
      {graph.sync?.mode!=='independent'&&<button className="secondary" onClick={()=>run(()=>apply())}>更新脑图</button>}
      {graph.sync?.mode==='both'&&<button className="primary" disabled={working||!safe||!replace||source.content===next} onClick={()=>run(()=>apply(true))}>确认回写标题</button>}
    </div>
    {!replace&&graph.sync?.mode==='both'&&<p>请将来源笔记设为当前可编辑标签页，再从此处确认回写。</p>}
  </>
}

