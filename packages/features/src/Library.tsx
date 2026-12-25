import { useEffect,useState } from 'react'
import { Check, ChevronRight, FileText, Folder, Star, Trash2, Workflow, X } from 'lucide-react'
import { type CatalogItem, type DataOf, type Entry, type Graph, type SearchHit } from '@cool-note/contracts'
import { uid } from '../../contracts/src/model'
import { Tool } from '../../ui/src/controls'
import { invoke } from './controller'
import type { PageName,Range } from './types'

export type LibraryProps={
  sessionId:string;page:PageName;target?:Entry;catalog:DataOf<'library.catalog'>;run:(action:()=>Promise<unknown>)=>void
  open:(entry:Entry,range?:Range,nodeId?:string)=>Promise<void>;reload:()=>Promise<void>;notify:(msg:string)=>void
  close:()=>void;show:(page:PageName,entry?:Entry)=>void
}
export function Browser({sessionId,page,target,catalog,run,open,reload,notify,close,show}:LibraryProps){
  const [query,setQuery]=useState('')
  const [rule,setRule]=useState('')
  const [found,results]=useState<DataOf<'library.search'>>()
  const [tags,edit]=useState(catalog.items.find(i=>i.id===target?.id)?.tags.join('、')??'')
  const [trash,recycled]=useState<Entry[]>([])
  const [connected,references]=useState<{entry:Entry,nodeId?:string,label:string,range?:Range}[]>([])
  const [check,health]=useState<DataOf<'library.check'>>()
  const [offset,next]=useState(0)
  const lib=window.coolNote.library
  const activeSearch=['quick','search','smart'].includes(page)
  useEffect(()=>{
    if(!activeSearch)return
    let valid=true
    const timer=setTimeout(()=>run(async()=>{
      const reply=await invoke(lib.search,{sessionId,query,offset,quick:page==='quick'})
      if(valid)results(reply)
    }),110)
    return ()=>{valid=false;clearTimeout(timer)}
  },[query,offset,catalog])
  useEffect(()=>{
    if(page==='trash')run(async()=>recycled((await invoke(window.coolNote.tree.trashList,{sessionId})).items))
    if(page==='health')run(async()=>health(await invoke(lib.check,{sessionId})))
    if(page==='backlinks'&&target)run(async()=>{
      const items:typeof connected=[]
      for(const entry of catalog.items){
        if(entry.kind==='folder')continue
        if(entry.kind==='map'){
          const {graph}=await invoke(lib.map,{sessionId,id:entry.id})
          for(const n of graph.nodes)if(n.links.some(l=>l.docId===target.id))
            items.push({entry,nodeId:n.id,label:n.name})
        } else if(entry.kind!=='docx'){
          const body=(await invoke(lib.text,{sessionId,id:entry.id})).content
          const masked=body.replace(/```[^]*?```|`[^`\n]+`/g,m=>' '.repeat(m.length))
          for(const m of masked.matchAll(/(?<!!)\[\[([^\]#]+)(?:#[^\]]+)?\]\]/g)){
            if(m[1]===target.path||m[1]===target.name&&catalog.items.filter(i=>i.name===target.name).length===1)
              items.push({entry,range:{from:m.index!,to:m.index!+m[0].length},label:body.slice(Math.max(0,m.index!-15),m.index!+m[0].length+32)})
          }
        }
      }
      references(items)
    })
  },[page,catalog,target?.id])
  const mark=async(entry:CatalogItem)=>{
    await invoke(lib.mark,{sessionId,opId:uid(),id:entry.id,favorite:!entry.favorite})
    await reload()
  }
  const allTags=Array.from(new Set(catalog.items.flatMap(i=>i.tags)))
  const items=catalog.items.filter(i=>{
    if(page==='favorites')return i.favorite||i.id===target?.id
    if(page==='recent')return i.visited>0
    if(page==='maps')return i.kind==='map'
    if(page==='tags')return query?i.tags.some(t=>t===query||t.startsWith(query+'/')):i.tags.length>0
    return false
  })
  if(page==='recent')items.sort((a,b)=>b.visited-a.visited)
  const row=(i:CatalogItem,match?:SearchHit)=>{
    const {nodeId,snippet,start,end,count}=match??{}
    return <div className="row" key={i.id+(nodeId??'')}>
      {i.kind==='map'?<Workflow/>:i.kind==='folder'?<Folder/>:<FileText/>}
      <button className="result grow" title={i.path} disabled={i.kind==='folder'} onClick={()=>run(()=>open(i,start!==undefined&&end!==undefined?{from:start,to:end}:undefined,nodeId))}>
        <span>{i.name} {count&&count>1?' · '+count+' 处':''}</span><small>{i.path}{i.tags.map(t=>'  #'+t)}</small>
        {snippet&&snippet!==i.path&&<small>{snippet}</small>}
      </button>
      <Tool label={i.favorite?'取消收藏':'收藏'} onClick={()=>run(()=>mark(i))}><Star fill={i.favorite?'#e69d33':'none'}/></Tool>
      <button onClick={()=>show('tags',i)}>标签</button>
    </div>
  }
  if(page==='health')return <>{check&&<><p>数据库{check.ok?'完整性检查通过':'需要检查'} · {check.files} 篇笔记 · {check.maps} 张脑图</p>
    <pre>{check.broken.join('\n')||'没有发现失联的脑图关联或不可读取的文件。'}</pre></>}</>
  if(page==='trash')return <div className="result-list">{!trash.length&&<p>废纸篓为空</p>}{trash.map(i=><div className="row" key={i.id}>
    <Trash2/><div className="result grow"><span>{i.name}</span><small>{i.path}</small></div><button className="secondary" onClick={()=>run(async()=>{
      const restore=(name?:string)=>invoke(window.coolNote.tree.restore,{sessionId,id:i.id,opId:uid(),name})
      try{await restore()}catch(e){
        if(!(e instanceof Error)||e.message!=='NAME_EXISTS')throw e
        const dot=i.kind==='folder'||i.kind==='map'?-1:i.name.lastIndexOf('.')
        await restore(dot>0?i.name.slice(0,dot)+' - 恢复'+i.name.slice(dot):i.name+' - 恢复')
        notify('原位置已存在同名项目，已用新名称保留两份。')
      }
      await reload()
    })}>还原</button>
  </div>)}</div>
  if(page==='backlinks')return <div className="result-list">{!connected.length&&<p>当前笔记暂无反向引用</p>}
    {connected.map(({entry,range,nodeId,label},i)=><button key={i} className="result" onClick={()=>run(()=>open(entry,range,nodeId))}><span>{entry.path}</span><small>{label}</small></button>)}</div>
  if(page==='tags'&&target)return <>
    <p>{target.path}</p><label>标签，用顿号分隔。用 / 组织多级标签<input data-testid="tags-input" value={tags} onChange={e=>edit(e.target.value)} placeholder="学习/Java、重要"/></label>
    <div>{allTags.map(t=><button key={t} onClick={()=>edit(tags?tags+'、'+t:t)}>#{t}</button>)}</div>
    <button className="primary" onClick={()=>run(async()=>{
      const list=tags.split(/[、,，]/g).map(t=>t.trim()).filter(Boolean)
      await invoke(lib.mark,{sessionId,id:target.id,tags:list,opId:uid()});await reload();close()
    })}>保存标签</button>
  </>
  const updateQuery=(value:string)=>{setQuery(value);next(0)}
  return <>
    {activeSearch&&<>
      <input autoFocus data-testid="query" placeholder={page==='quick'?'文件名、路径或拼音首字母':'全文搜索，支持 type:md、path:Java、tag:重要'} value={query}
        onKeyDown={e=>{const hit=found?.items[0];if(!e.nativeEvent.isComposing&&e.key==='Enter'&&hit)run(()=>open(hit.entry,hit.start===undefined?undefined:{from:hit.start,to:hit.end!},hit.nodeId))}}
        onChange={e=>updateQuery(e.target.value)}/>
      {page==='smart'&&<><div className="row"><input placeholder="智能文件夹名称" value={rule} onChange={e=>setRule(e.target.value)}/>
        <button className="secondary" disabled={!rule.trim()||!query.trim()} onClick={()=>run(async()=>{
          await invoke(lib.smart,{sessionId,opId:uid(),name:rule.trim(),query});await reload();setRule('')
        })}>保存规则</button></div>
        <div>{catalog.smart.map(s=><span key={s.name}><button title={s.query} onClick={()=>updateQuery(s.query)}><Folder/>{s.name}</button>
          <Tool label="移除规则" onClick={()=>run(async()=>{await invoke(lib.smart,{sessionId,opId:uid(),name:s.name,query:null});await reload()})}><X/></Tool></span>)}</div></>}
      {found&&<div className="row"><span className="muted grow">{found.total} 项结果 {found.failed?' · '+found.failed+' 项未能索引':''}</span>
        {offset>0&&<button onClick={()=>next(offset-100)}>上一页</button>}
        {offset+100<found.total&&<button onClick={()=>next(offset+100)}>下一页</button>}</div>}
    </>}
    {page==='maps'&&<div className="row"><button className="primary" onClick={()=>show('newMap')}>新建脑图</button><button className="secondary" onClick={()=>show('import')}>导入与导出</button></div>}
    {page==='tags'&&<div>{allTags.map(t=><button key={t} aria-pressed={query===t} onClick={()=>setQuery(t===query?'':t)}>#{t}</button>)}</div>}
    <div className="result-list">{activeSearch?found?.items.map(hit=>row(hit.entry,hit)):items.length?items.slice(0,page==='recent'?100:undefined).map(i=>row(i)):<p>暂无项目</p>}</div>
  </>
}

export function HistoryPanel({entry,sessionId,open,run,apply}:{
  entry:Entry;sessionId:string;open:LibraryProps['open'];run:LibraryProps['run'];apply:(g:Graph)=>void
}){
  const [versions,set]=useState<{id:string;rev:number;createdAt:number}[]>([])
  const [preview,show]=useState<{graph?:Graph;text:string;rev:number}>()
  useEffect(()=>{run(async()=>{
    if(entry.kind==='map')set((await invoke(window.coolNote.library.map,{sessionId,id:entry.id})).versions)
    else set((await invoke(window.coolNote.history.list,{sessionId,docId:entry.id})).items)
  })},[entry.id])
  return <>
    <p>{entry.path} · 恢复笔记时创建独立副本，保留当前原件。</p>
    <div className="result-list">{!versions.length&&<p>尚无历史版本。</p>}{versions.map(v=>
      <button className="result" key={v.id} aria-pressed={preview?.rev===v.rev} onClick={()=>run(async()=>{
        if(entry.kind==='map'){
          const {graph}=await invoke(window.coolNote.library.map,{sessionId,id:entry.id,version:v.id})
          show({graph,rev:v.rev,text:graph.nodes.map(n=>n.name).join('\n')})
        }else show({text:(await invoke(window.coolNote.history.read,{sessionId,id:v.id,docId:entry.id})).content,rev:v.rev})
      })}>版本 {v.rev} · {new Date(v.createdAt).toLocaleString('zh-CN')}</button>)}</div>
    {preview&&<><pre>{entry.kind==='docx'?'Word 文档，可先恢复副本查看。':preview.text.slice(0,8000)||'空白版本'}</pre>
      <button className="primary" onClick={()=>run(async()=>{
        if(preview.graph){apply({...preview.graph,sync:undefined});return}
        const name=entry.name.replace(/(\.[^.]+)$/,' - 版本 '+preview.rev+'$1')
        const r=await invoke(window.coolNote.document.saveCopy,{sessionId,opId:uid(),docId:entry.id,parentId:entry.parentId!,name,content:preview.text})
        await open(r.entry)
      })}>{preview.graph?'恢复为新版本':'恢复为副本'}</button></>}
  </>
}
