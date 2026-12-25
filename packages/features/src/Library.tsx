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
    <div className="map-grid">{Object.entries(check.bytes).map(([k,value])=><p key={k}>
      {({notes:'笔记',history:'历史',images:'图片',trash:'废纸篓'} as Record<string,string>)[k]}　{(value/1048576).toFixed(2)} MB</p>)}</div>
    <pre>{[...check.unreadable,...check.broken].join('\n')||'没有发现失联的脑图关联或不可读取的文件。'}</pre>
    <details><summary>疑似重复 · {check.duplicates.length} 组</summary>
      {check.duplicates.map((paths,i)=><pre key={i}>{paths.join('\n')}</pre>)}</details>
    <details><summary>未发现引用的图片 · {check.unreferenced.length} 项</summary>
      <p>仅供核对，可能仍被外部文件使用。健康检查不会删除文件。</p>
      {check.unreferenced.length>0&&<pre>{check.unreferenced.join('\n')}</pre>}</details>
    <button className="secondary" onClick={()=>run(async()=>{
      const report=await invoke(lib.check,{sessionId,rebuild:true});health(report)
      notify('已重建 '+report.indexed+' 个项目的索引。')
    })}>重新建立搜索索引</button>
    </>}</>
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
  const [versions,set]=useState<DataOf<'history.list'>['items']>([])
  const [title,nameVersion]=useState('')
  const [refresh,reload]=useState(0)
  const [preview,show]=useState<{graph?:Graph;text:string;rev:number;id:string}>()
  useEffect(()=>{run(async()=>{
    if(entry.kind==='map')set((await invoke(window.coolNote.library.map,{sessionId,id:entry.id})).versions)
    else set((await invoke(window.coolNote.history.list,{sessionId,docId:entry.id})).items)
  })},[entry.id,refresh])
  return <>
    <p>{entry.path} · 恢复笔记时创建独立副本，保留当前原件。</p>
    {entry.kind!=='map'&&<div className="row">
      <input placeholder="给当前版本命名" data-testid="name-version" value={title} maxLength={255} onChange={e=>nameVersion(e.target.value)}/>
      <button className="secondary" disabled={!title.trim()} onClick={()=>run(async()=>{
        const current=(await invoke(window.coolNote.library.text,{sessionId,id:entry.id})).entry
        await invoke(window.coolNote.history.create,{sessionId,docId:entry.id,baseRev:current.rev,opId:uid(),name:title.trim(),important:true})
        nameVersion('');reload(i=>i+1)
      })}>创建版本</button>
    </div>}
    <div className="result-list">{!versions.length&&<p>尚无历史版本。</p>}{versions.map(v=>
      <div className="row" key={v.id}><button className="result grow" aria-pressed={preview?.id===v.id} onClick={()=>run(async()=>{
        if(entry.kind==='map'){
          const {graph}=await invoke(window.coolNote.library.map,{sessionId,id:entry.id,version:v.id})
          show({id:v.id,graph,rev:v.rev,text:graph.nodes.map(n=>n.name).join('\n')})
        }else show({id:v.id,text:(await invoke(window.coolNote.history.read,{sessionId,id:v.id,docId:entry.id})).content,rev:v.rev})
      })}>{v.name||'版本 '+v.rev} · {new Date(v.createdAt).toLocaleString('zh-CN')}</button>
      {entry.kind!=='map'&&<Tool label={v.important?'取消重要标记':'标记为重要'} onClick={()=>run(async()=>{
        await invoke(window.coolNote.history.mark,{sessionId,docId:entry.id,id:v.id,important:!v.important,opId:uid()})
        reload(i=>i+1)
      })}><Star fill={v.important?'#e69d33':'none'}/></Tool>}</div>)}</div>
    {preview&&<><pre>{entry.kind==='docx'?'Word 文档，可先恢复副本查看。':preview.text.slice(0,8000)||'空白版本'}</pre>
      <button className="primary" onClick={()=>run(async()=>{
        if(preview.graph){apply({...preview.graph,sync:undefined});return}
        const name=entry.name.replace(/(\.[^.]+)$/,' - 版本 '+preview.rev+'$1')
        const r=await invoke(window.coolNote.document.saveCopy,{sessionId,opId:uid(),docId:entry.id,parentId:entry.parentId!,name,content:preview.text,historyId:preview.id})
        await open(r.entry)
      })}>{preview.graph?'恢复为新版本':'恢复为副本'}</button></>}
  </>
}
