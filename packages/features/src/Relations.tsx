import {useEffect,useState} from 'react'
import {ReactFlow,Background,Controls,MarkerType,type Edge} from '@xyflow/react'
import type {LibraryProps} from './Library'
import {invoke} from './controller'

export function Relations({sessionId,catalog,open,run}:Pick<LibraryProps,'sessionId'|'catalog'|'open'|'run'>){
  const [edges,connect]=useState<Edge[]>([])
  const [scanning,busy]=useState(true)
  const [all,include]=useState(false)
  const [query,type]=useState('')
  const items=catalog.items.filter(i=>i.kind!=='folder')
  useEffect(()=>{
    let active=true
    run(async()=>{
      const paths=new Map(items.map(i=>[i.path,i.id]))
      const files=new Map<string,string>()
      for(const i of items)files.set(i.name,files.has(i.name)?'':i.id)
      const next=new Map<string,Edge>()
      let errors=0
      for(const i of items){
        if(!active)return
        const source=i.id
        function add(target?:string){
          if(!target||target===source)return
          const id=source+'-'+target
          next.set(id,{id,source,target,markerEnd:{type:MarkerType.ArrowClosed}})
        }
        try{
          if(i.kind==='map'){
            const {graph}=await invoke(window.coolNote.library.map,{sessionId,id:source})
            for(const n of graph.nodes)for(const l of n.links)add(l.docId)
          }else if(i.kind!=='docx'){
            const {content}=await invoke(window.coolNote.library.text,{sessionId,id:source})
            const plain=content.replace(/```[^]*?```|`[^`\n]+`/g,'')
            for(const hit of plain.matchAll(/(?<!!)\[\[([^\]#]+)(?:#[^\]]+)?\]\]/g))add(paths.get(hit[1])??files.get(hit[1]))
          }
        }catch{errors++}
      }
      if(active){connect([...next.values()]);busy(false);if(errors)throw new Error(errors+' 份文件无法读取。')}
    })
    return()=>{active=false}
  },[catalog])
  const filtered=new Set(items.filter(i=>i.path.toLowerCase().includes(query.toLowerCase())).map(i=>i.id))
  const lines=edges.filter(e=>filtered.has(e.source)||filtered.has(e.target))
  const linked=new Set(lines.flatMap(e=>[e.source,e.target]))
  const shown=items.filter(i=>linked.has(i.id)||all&&filtered.has(i.id)).slice(0,500)
  const ids=new Set(shown.map(i=>i.id))
  const radius=Math.max(180,shown.length*27)
  return <>
    <div className="row"><input placeholder="查找笔记及直接关联" value={query} onChange={e=>type(e.target.value)}/>
      <label className="check"><input type="checkbox" checked={all} onChange={e=>include(e.target.checked)}/>显示孤立项</label></div>
    <small>{scanning?'正在整理本地关联…':shown.length+' 个项目 · '+lines.length+' 条关联　双击打开，最多显示 500 项。'}</small>
    {!shown.length?<p>在脑图节点关联笔记，或在正文中输入 [[文件名.md]] 建立引用。</p>:
      <div style={{height:'42vh',flex:'none',border:'1px solid var(--line)',borderRadius:12}}>
        <ReactFlow key={shown.map(i=>i.id).join(',')} fitView nodesDraggable={false} nodesConnectable={false} minZoom={.02}
          nodes={shown.map((i,k)=>({id:i.id,data:{label:i.name},style:{background:i.kind==='map'?'#edf4ff':'var(--panel)',color:i.kind==='map'?'#22344d':'var(--fg)',border:'1px solid var(--line)',borderRadius:10},position:{x:radius*Math.cos(k*2*Math.PI/shown.length),y:radius*Math.sin(k*2*Math.PI/shown.length)}}))}
          edges={lines.filter(e=>ids.has(e.source)&&ids.has(e.target))} onNodeDoubleClick={(_,n)=>run(()=>open(shown.find(i=>i.id===n.id)!))}>
          <Background/><Controls showInteractive={false}/>
        </ReactFlow></div>}
  </>
}
