import { useEffect,useState,useRef,useMemo, memo, type CSSProperties } from 'react'
import { ReactFlow,ReactFlowProvider,Background,MiniMap,ConnectionMode,MarkerType,Handle,Position,BaseEdge,
  EdgeLabelRenderer,useInternalNode,getBezierPath,getSmoothStepPath,getStraightPath,useReactFlow,
  type Node,type NodeProps,type Edge,type EdgeProps,type XYPosition } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArrowLeft,ChevronDown,ChevronRight,FilePlus, FolderOpen,History,Layers,Link2,Maximize, Minus,Network,Plus, Redo2,Search,Share,Trash2,Undo2,X,Map as MapIcon, Lock,Unlock, Check,FileText, AlignLeft } from 'lucide-react'
import type { CatalogItem,Entry,Graph,GraphEdge,GraphNode,Link,Point } from '@cool-note/contracts'
import { layouts } from '@cool-note/contracts'
import { card,connect,treePositions,uid } from '../../contracts/src/model'
import { floatingEnds,type Side } from './geometry'
import { attach, BoardState,freshPoint } from './controller'
import { Tool } from '../../ui/src/controls'

const statuses={todo:'未开始',doing:'进行中',done:'已完成',blocked:'卡住了'}
const shapes={rounded:'圆角矩形',rect:'矩形',oval:'椭圆形',circle:'圆形',diamond:'菱形',pill:'胶囊形',text:'纯文字'}
const colors=['#ffffff','#f3f4f6','#eaf2ff','#e9f7ef','#fff6d9','#fff0e3','#fdecec','#f2ecff','#fcecf3']
const sides={top:Position.Top,left:Position.Left,right:Position.Right,bottom:Position.Bottom}
type CardNode=Node<{n:GraphNode;catalog:CatalogItem[];go:(l:Link)=>void;icon?:string},'card'>
const Card=memo(function Card({data:{n,catalog,go,icon},selected,dragging}:NodeProps<CardNode>){
  const targets=new Set(n.links.map(l=>l.docId))
  return <div className={'card '+(n.shape||'rounded')+(selected?' selected':'')+(dragging?' dragging':'')} title={[n.name,n.note,n.description].filter(Boolean).join('\n')}
    style={{background:n.color,color:n.color?'#1f2328':undefined,width:n.width,maxWidth:n.width}}>
    <div className="card-row"><span className={'dot dot-'+n.status} title={statuses[n.status]}/>
      {icon?<img className="card-icon" src={icon}/>:n.iconId?<span>{n.iconId}</span>:<Layers size={18}/>}
      <b className="card-name">{n.name||'新卡片'}</b>{n.lock&&<Lock size={12}/>}
      {n.folded&&<ChevronRight size={13}/>}
      {targets.size>0&&n.density!=='compact'&&<small><Link2 size={13}/> {targets.size}</small>}
    </div>
    {n.density!=='compact'&&n.note&&<div className="card-note">{n.note}</div>}
    {n.density!=='compact'&&!!n.tags.length&&<div className="card-note">{n.tags.map(t=>'#'+t).join(' ')}</div>}
    {n.source?.pending&&<small className="error">来源待核对</small>}
    {n.density==='expanded'&&n.links.slice(0,5).map(l=><button className="nodrag map-ref" key={l.id} onClick={()=>go(l)}><FileText/>{catalog.find(i=>i.id===l.docId)?.name??'目标已失联'}</button>)}
    {Object.entries(sides).map(([id,position])=><Handle key={id} id={id} type="source" position={position} className="handle"/>)}
  </div>
})
type FlowLine=Edge<{line:GraphEdge;active:boolean},'relation'>
function Relation({source,target,data,markerStart,markerEnd,selected,id}:EdgeProps<FlowLine>){
  const a=useInternalNode(source),b=useInternalNode(target)
  if(!a||!b||!data)return null
  const box=(n:typeof a)=>({...n.internals.positionAbsolute,width:n.measured.width??180,height:n.measured.height??60})
  const {from,to,fromSide,toSide}=floatingEnds(box(a),box(b))
  const {line,active}=data
  const args={sourceX:from.x,sourceY:from.y,targetX:to.x,targetY:to.y,sourcePosition:sides[fromSide],targetPosition:sides[toSide]}
  const [path,x,y]=line.path==='line'?getStraightPath(args):line.path==='step'||line.path==='smoothstep'?getSmoothStepPath({...args,borderRadius:line.path==='step'?0:10}):getBezierPath(args)
  return <>
    <BaseEdge id={id} path={path} markerStart={markerStart} markerEnd={markerEnd} interactionWidth={22}
      style={{stroke:selected?'var(--fg)':active?'#ec4899':line.color||'#a3a8b0',strokeWidth:selected?2.5:line.weight??1.5,
        strokeDasharray:active||line.dashed?'6 4':undefined}}
      className={active?'flow-'+line.direction:''}/>
    {line.label&&<EdgeLabelRenderer><span className="edge-label" style={{transform:'translate(-50%, -50%) translate('+x+'px,'+y+'px)'}}>{line.label}</span></EdgeLabelRenderer>}
  </>
}
const nodeTypes={card:Card}
const edgeTypes={relation:Relation}
interface Props {
  state:BoardState;catalog:CatalogItem[];focus?:string;exit:()=>void;go:(link:Link)=>void;create:()=>void
  exchange:(ids:string[])=>void;history:()=>void;sync:()=>void;newNote:(nodeId:string)=>void; chooseLink:(nodeId:string)=>void; report:(e:unknown)=>void
}
export function Board(props:Props){return <ReactFlowProvider><Canvas {...props}/></ReactFlowProvider>}
function Canvas({state,catalog,exit,go,focus,create,exchange,history,sync,newNote,chooseLink,report}:Props){
  const g=state.graph
  const flow=useReactFlow()
  const [selected,select]=useState<string[]>(focus?[focus]:[])
  const [edge,setEdge]=useState('')
  const [draft,setDraft]=useState<Record<string,Point>>({})
  const [preview,setPreview]=useState<Graph['layout']>()
  const [menu,setMenu]=useState<'layout'|'search'|'more'|''>('')
  const [query,search]=useState('')
  const [context,showContext]=useState<{p:Point;screen:Point;source?:string}>()
  const [naming,nameLayout]=useState('')
  const [sidebar,setSidebar]=useState(true)
  const nameRef=useRef<HTMLInputElement>(null)
  const tree=g.mode==='tree'
  const active=g.nodes.find(n=>n.id===selected[0])
  const relation=g.edges.find(e=>e.id===edge)
  const sorted=useMemo(()=>preview?treePositions(g,preview):tree?(g.treePositions??treePositions(g)):null,[g,preview,tree])
  const positions=(n:GraphNode):Point=>draft[n.id]??sorted?.[n.id]??n
  const chosen=(ids:string[])=>{select(ids);setEdge('');showContext(undefined)}
  const focusName=()=>requestAnimationFrame(()=>{nameRef.current?.focus();nameRef.current?.select()})
  const change=(fields:Partial<Graph>,key='')=>state.change({...g,...fields},key)
  const patch=(values:Partial<GraphNode>,key='')=>{
    if(!active)return
    change({nodes:g.nodes.map(n=>selected.includes(n.id)&&(n.lock!=='all'||'lock'in values)?{...n,...values}:n)},key?active.id+key:'')
  }
  const editLine=(p:Partial<GraphEdge>)=>change({edges:g.edges.map(e=>e.id===edge?{...e,...p}:e)},'line-'+edge)
  function locate(id:string){
    const node=state.graph.nodes.find(n=>n.id===id)
    if(!node)return
    const p=positions(node)
    chosen([id]);void flow.setCenter(p.x+190,p.y+40,{zoom:1})
  }
  useEffect(()=>{if(focus){const timer=setTimeout(()=>locate(focus),90);return()=>clearTimeout(timer)}},[focus])
  const center=()=>{
    const rect=document.querySelector('.map-canvas')!.getBoundingClientRect()
    return flow.screenToFlowPosition({x:rect.left+rect.width/2-90,y:rect.top+rect.height/2-28})
  }
  function add(p=center(),parentId:string|null=null,from='',entry?:Entry){
    const n=card(entry?entry.name.replace(/\.[^.]+$/,''):'新卡片',freshPoint(g,p),parentId)
    if(entry)n.links.push({id:uid(),docId:entry.id,kind:entry.kind==='map'?'map':'file'})
    const next={...g,nodes:[...g.nodes,n],edges:from?connect(g.edges,from,n.id):g.edges,treePositions:undefined}
    state.change(next)
    chosen([n.id]);setMenu('');focusName()
  }
  function remove(){
    const gone=new Set(g.nodes.filter(n=>!n.lock&&selected.includes(n.id)).map(n=>n.id))
    const parents=new Map(g.nodes.map(n=>[n.id,n.parentId]))
    if(!gone.size&&!edge)return
    change({nodes:g.nodes.filter(n=>!gone.has(n.id)).map(n=>{
      let parentId=n.parentId
      while(parentId&&gone.has(parentId))parentId=parents.get(parentId)??null
      return {...n,parentId}
    }),edges:g.edges.filter(e=>!gone.has(e.a)&&!gone.has(e.b)&&edge!==e.id),treePositions:undefined})
    chosen([])
  }
  function duplicate(){
    const copies=g.nodes.filter(n=>selected.includes(n.id)).map(n=>({...n,id:uid(),source:undefined,lock:undefined,x:n.x+24,y:n.y+24}))
    change({nodes:[...g.nodes,...copies],treePositions:undefined});chosen(copies.map(n=>n.id))
  }
  function apply(layout:Graph['layout']){
    const points=treePositions(g,layout)
    const moved=g.nodes.map(n=>n.lock?n:{...n,...points[n.id]})
    change(tree?{treePositions:points,layout}:{nodes:moved,layout})
    setPreview(undefined);setMenu('');setTimeout(()=>void flow.fitView({maxZoom:1,padding:.25}),40)
  }
  function keydown(e:React.KeyboardEvent){
    if(e.nativeEvent.isComposing||e.keyCode===229)return
    if((e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')){
      if(e.key==='Escape')(e.target as HTMLElement).blur()
      return
    }
    const cmd=e.metaKey||e.ctrlKey
    if(cmd && e.key==='a')chosen(g.nodes.map(n=>n.id))
    else if(cmd&&e.key==='z')state.undo(e.shiftKey)
    else if(cmd&&e.key==='d'&&active)duplicate()
    else if(cmd&&e.key==='s')void state.flush()
    else if(cmd&&e.key==='f')setMenu('search')
    else if(e.key==='Escape'){setMenu('');setPreview(undefined);chosen([])}
    else if(e.key==='Delete'||e.key==='Backspace')remove()
    else if(e.key==='F2'&&active)focusName()
    else if(tree&&active&&(e.key==='Enter'||e.key==='Tab')){
      if(e.key==='Tab'&&e.shiftKey)patch({parentId:g.nodes.find(n=>n.id===active.parentId)?.parentId??null})
      else add(center(),e.key==='Tab'?active.id:active.parentId)
    }else if(tree&&active&&e.key===' ')patch({folded:!active.folded})
    else return
    e.preventDefault();e.stopPropagation()
  }
  const hidden=new Set<string>()
  if(tree){
    const index=new Map(g.nodes.map(n=>[n.id,n]))
    for(const n of g.nodes){
      let p=n.parentId
      while(p){const item=index.get(p);if(item?.folded){hidden.add(n.id);break}p=item?.parentId??null}
    }
  }
  const nodes:CardNode[]=g.nodes.map(n=>{
    const {x,y}=positions(n)
    return {id:n.id,type:'card',position:{x,y},hidden:hidden.has(n.id),selected:selected.includes(n.id),
      draggable:!n.lock&&!preview, data:{n,catalog,go,icon:g.icons?.[n.iconId??'']}}
  })
  const doing=new Set(g.nodes.filter(n=>n.status==='doing').map(n=>n.id))
  const lines:Edge[]=g.edges.map(line=>{
    const animated=line.activity==='always'||(line.activity==='follow'&&(doing.has(line.a)||doing.has(line.b)))
    const marker={type:MarkerType.ArrowClosed,color:animated?'#ec4899':line.color??'#a3a8b0'}
    return {id:line.id,source:line.a,target:line.b,type:'relation',selected:line.id===edge,
      data:{line,active:animated},markerStart:['both','backward'].includes(line.direction)?marker:undefined,
      markerEnd:['both','forward'].includes(line.direction)?marker:undefined}
  })
  if(tree)for(const n of g.nodes)if(n.parentId)lines.push({id:'tree-'+n.id,source:n.parentId,target:n.id,sourceHandle:'right',targetHandle:'left',type:'smoothstep',selectable:false,style:{stroke:'#94a3b8'}})
  function positionChange(points:Record<string,Point>){
    if(tree)change({treePositions:{...sorted,...points}})
    else change({nodes:g.nodes.map(n=>n.lock?n:{...n,...points[n.id]})})
  }
  function align(axis:'x'|'y',space=false){
    const members=g.nodes.filter(n=>selected.includes(n.id)).sort((a,b)=>positions(a)[axis]-positions(b)[axis])
    const min=positions(members[0])[axis], max=positions(members.at(-1)!)[axis]
    const points:Record<string,Point>={}
    members.forEach((n,i)=>{if(!n.lock){const {x,y}=positions(n);points[n.id]={x,y,[axis]:space?min+i*(max-min)/(members.length-1):min}}})
    positionChange(points)
  }
  const view=tree?g.treeViewport:g.viewport
  const drop=(e:React.DragEvent)=>{
    e.preventDefault()
    const item=catalog.find(i=>i.id===e.dataTransfer.getData('application/x-cool-entry')&&i.kind!=='folder')
    const id=(e.target as HTMLElement).closest('.react-flow__node')?.getAttribute('data-id')
    if(item&&id){
      change({nodes:g.nodes.map(n=>n.id!==id||n.lock==='all'?n:attach(n,{id:uid(),docId:item.id,kind:item.kind==='map'?'map':'file'}))});chosen([id]);return
    }
    if(item||e.dataTransfer.types.includes('application/x-new-node'))add(flow.screenToFlowPosition({x:e.clientX,y:e.clientY}),null,'',item)
  }
  const contextAt=(x:number,y:number,source?:string)=>showContext({p:flow.screenToFlowPosition({x,y}),screen:{x:Math.min(x,innerWidth-190),y:Math.min(y,innerHeight-168)},source})
  const matching=g.nodes.filter(n=>[n.name,n.note,n.description,...n.tags,...n.links.map(l=>catalog.find(i=>i.id===l.docId)?.name)].join(' ').toLowerCase().includes(query.toLowerCase()))
  return <div className="map-shell" onKeyDownCapture={keydown} tabIndex={-1}>
    {sidebar&&<aside className="map-sidebar">
      <button onClick={exit}><ArrowLeft/>返回笔记</button>
      <h3>全部脑图<Tool label="新建脑图" onClick={create}><Plus/></Tool></h3>
      {catalog.filter(i=>i.kind==='map').map(item=><button draggable onDragStart={e=>e.dataTransfer.setData('application/x-cool-entry',item.id)} title={item.path}
        key={item.id} aria-pressed={state.entry.id===item.id} onClick={()=>go({id:uid(),docId:item.id,kind:'map'})}>{item.name}</button>)}
      <div className="grow"/><details><summary>拖入笔记以关联</summary>
        {catalog.filter(i=>i.kind!=='map'&&i.kind!=='folder').map(i=><button key={i.id} title={i.path} draggable onDragStart={e=>e.dataTransfer.setData('application/x-cool-entry',i.id)}>{i.name}</button>)}
      </details>
      <button onClick={()=>setSidebar(false)}><ChevronDown/>收起</button>
    </aside>}
    <section className="map-canvas" onDragOver={e=>e.preventDefault()} onDrop={drop}>
      <ReactFlow nodes={nodes} edges={lines} nodeTypes={nodeTypes} edgeTypes={edgeTypes} minZoom={.1} maxZoom={2}
        defaultViewport={view} fitView={!view&&g.nodes.length>0} fitViewOptions={{maxZoom:1,padding:.25}}
        connectionMode={ConnectionMode.Loose} deleteKeyCode={null} multiSelectionKeyCode="Shift" selectionKeyCode="Shift"
        panOnScroll zoomOnScroll={false} zoomActivationKeyCode={['Meta','Control']} snapGrid={[12,12]}
        onPaneClick={()=>{chosen([]);setMenu('')}} onPaneContextMenu={e=>{e.preventDefault();chosen([]);contextAt(e.clientX,e.clientY)}}
        onNodeContextMenu={(e,n)=>{e.preventDefault();if(!selected.includes(n.id))chosen([n.id]);contextAt(e.clientX,e.clientY)}}
        onNodeClick={(_,n)=>{setEdge('');showContext(undefined);if(!selected.includes(n.id))select([n.id])}}
        onNodeDoubleClick={(_,n)=>{chosen([n.id]);focusName()}}
        onEdgeClick={(_,e)=>{if(e.id.startsWith('tree-'))return;chosen([]);setEdge(e.id)}}
        onNodesChange={changes=>{
          const sel=changes.filter(c=>c.type==='select')
          if(sel.length)select(old=>{const next=new Set(old);for(const c of sel)c.selected?next.add(c.id):next.delete(c.id);return [...next]})
          const moves=changes.filter(c=>c.type==='position')
          if(moves.length)setDraft(old=>{const next={...old};for(const c of moves)if(c.position)next[c.id]=c.position;return next})
        }}
        onNodeDragStop={(_,node,all)=>{positionChange(Object.fromEntries(all.map(n=>[n.id,n.position])));setDraft({})}}
        onConnect={({source,target})=>{if(source!==target)change({edges:connect(g.edges,source,target)})}}
        onConnectEnd={(event,info)=>{if(!info.isValid&&!info.toNode&&info.fromNode&&'clientX'in event&&(event.target as HTMLElement).closest('.react-flow__pane'))contextAt(event.clientX,event.clientY,info.fromNode.id)}}
        onMoveEnd={(e,p)=>{if(e)change(tree?{treeViewport:p}:{viewport:p},'viewport')}}>
        <Background gap={20} size={1.2} color="var(--line)"/>
        {g.minimap!==false&&<MiniMap pannable zoomable nodeColor={n=>n.selected?'#ec4899':'#bbc4d0'} style={{width:170,height:102}}/>}
      </ReactFlow>
      <div className="map-tools">
        {!sidebar&&<Tool label="全部脑图" onClick={()=>setSidebar(true)}><Layers/></Tool>}
        <button draggable data-testid="add-card" onClick={()=>add()} onDragStart={e=>e.dataTransfer.setData('application/x-new-node','1')}><Plus/>卡片</button>
        <button data-testid="mode" onClick={()=>{change({mode:tree?'free':'tree'});setTimeout(()=>void flow.fitView({padding:.25,maxZoom:1}),75)}}><Network/>{tree?'思维导图':'自由画布'}</button>
        <button onClick={()=>setMenu(menu==='layout'?'':'layout')}>布局<ChevronDown/></button>
        <div className="grow"/>
        {state.error?<><button onClick={()=>void state.flush()}>重试</button><button onClick={()=>void state.fork().catch(report)}>另存副本</button></>:null}
        <span data-testid="map-status" title={state.status} className={state.error?'error':'muted'}>{state.status}</span>
        <Tool label="撤销" disabled={!state.undoStack.length} onClick={()=>state.undo()}><Undo2/></Tool>
        <Tool label="重做" disabled={!state.redoStack.length} onClick={()=>state.undo(true)}><Redo2/></Tool>
        <Tool label="图内查找" onClick={()=>setMenu(menu==='search'?'':'search')}><Search/></Tool>
        <Tool label="历史版本" onClick={history}><History/></Tool>
        <Tool label="导入与导出" onClick={()=>exchange(selected)}><Share/></Tool>
        <Tool label="关闭脑图" onClick={exit}><X/></Tool>
      </div>
      {context&&<div className="map-context" style={{left:context.screen.x,top:context.screen.y}}>
        <button onClick={()=>add(context.p,null,context.source)}><Plus/>新建节点</button>
        {active&&<><button onClick={duplicate}>复制节点</button><button onClick={remove}>删除所选</button></>}
        <button onClick={()=>showContext(undefined)}>取消</button>
      </div>}
      {menu==='search'&&<div className="map-pop"><input autoFocus placeholder="搜索节点、简介与标签" value={query} onChange={e=>search(e.target.value)}/>
        {matching.slice(0,100).map(n=><button key={n.id} onClick={()=>locate(n.id)}>{n.name}</button>)}</div>}
      {menu==='layout'&&<div className="map-pop"><b>布局预览</b>{layouts.map(l=><button key={l} aria-pressed={preview===l} onClick={()=>{setPreview(l);setTimeout(()=>void flow.fitView({padding:.25,maxZoom:1}),60)}}>{l}</button>)}
        <div className="row"><button className="primary" disabled={!preview} onClick={()=>preview&&apply(preview)}>应用</button><button onClick={()=>{setPreview(undefined);setMenu('')}}>取消</button></div>
        <input value={naming} onChange={e=>nameLayout(e.target.value)} placeholder="给当前布局命名"/>
        <button disabled={!naming.trim()} onClick={()=>{
          const saved={name:naming,mode:g.mode,layout:g.layout,positions:Object.fromEntries(g.nodes.map(n=>{const {x,y}=positions(n);return [n.id,{x,y}]})),viewport:flow.getViewport()}
          change({saved:[...(g.saved??[]).filter(s=>s.name!==naming),saved]});nameLayout('')
        }}>保存当前布局</button>
        {g.saved?.map(s=><button key={s.name} onClick={()=>{
          const nodes=g.nodes.map(n=>n.lock?n:{...n,...s.positions[n.id]})
          change(s.mode==='tree'?{treePositions:s.positions,mode:s.mode,layout:s.layout}:{nodes,mode:s.mode,layout:s.layout})
          if(s.viewport)void flow.setViewport(s.viewport); setMenu('');setPreview(undefined)
        }}>{s.name}</button>)}
      </div>}
      {active&&<aside className="map-panel" data-testid="node-panel">
        <h3>{selected.length>1?'已选择 '+selected.length+' 个节点':'节点属性'}<Tool label="关闭属性" onClick={()=>chosen([])}><X/></Tool></h3>
        {selected.length>1?<><div className="map-grid"><button onClick={()=>align('x')}>左对齐</button><button onClick={()=>align('y')}>顶部对齐</button>
          <button disabled={selected.length<3} onClick={()=>align('x',true)}>水平等距</button><button disabled={selected.length<3} onClick={()=>align('y',true)}>垂直等距</button></div></>:null}
        <fieldset disabled={active.lock==='all'}>
        {selected.length===1&&<>
        <label>名称<input data-testid="node-name" maxLength={512} ref={nameRef} value={active.name}
          onChange={e=>patch({name:e.target.value},'name')} onBlur={()=>{if(!active.name.trim())patch({name:'新卡片'})}}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)e.currentTarget.blur()}}/></label>
        <label>简介<input value={active.note} maxLength={4096} onChange={e=>patch({note:e.target.value},'note')} placeholder="一句话介绍"/></label>
        <label>描述<textarea value={active.description} onChange={e=>patch({description:e.target.value},'desc')} placeholder="Markdown 描述" rows={3}/></label>
        </>}
        <label>状态</label><div className="map-grid">{(Object.keys(statuses) as GraphNode['status'][]).map(s=><button key={s} className={s===active.status?'active':''} onClick={()=>patch({status:s})}><span className={'dot dot-'+s}/>{statuses[s]}</button>)}</div>
        <label>标签<input key={active.id} defaultValue={active.tags.join('、')} onBlur={e=>patch({tags:e.target.value.split(/[,，、]/).map(t=>t.trim()).filter(Boolean)})} placeholder="输入标签，用顿号分隔"/></label>
        <details><summary>样式、尺寸与图标</summary>
          <div className="map-grid"><select value={active.density??'normal'} onChange={e=>patch({density:e.target.value as GraphNode['density']})}>
            <option value="compact">简洁</option><option value="normal">标准</option><option value="expanded">展开</option></select>
            <select value={active.shape??'rounded'} onChange={e=>patch({shape:e.target.value as GraphNode['shape']})}>{Object.entries(shapes).map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></div>
          <div className="swatches">{colors.map(c=><button key={c} title={c} style={{backgroundColor:c}} onClick={()=>patch({color:c})}/>)}<input type="color" value={active.color??'#ffffff'} onChange={e=>patch({color:e.target.value})}/></div>
          <input type="range" min={140} max={600} value={active.width??200} onChange={e=>patch({width:e.target.valueAsNumber},'width')}/>
          <label>图标或表情<input maxLength={12} value={active.iconId??''} onChange={e=>patch({iconId:e.target.value},'icon')}/></label>
          <button onClick={()=>patch({shape:undefined,width:undefined,color:undefined,iconId:undefined})}>恢复默认样式</button>
        </details>
        {selected.length===1&&<>
        <div className="map-section"><h3>关联目标 · {active.links.length}
          <div><Tool label="新建关联笔记" onClick={()=>newNote(active.id)}><FilePlus/></Tool><Tool label="添加关联" onClick={()=>chooseLink(active.id)}><Plus/></Tool></div></h3>
          {active.links.map(l=>{const i=catalog.find(t=>t.id===l.docId);return <div className="row" key={l.id}>
            <button title={i?.path} className="map-ref grow" onClick={()=>go(l)}><Link2/>{i?.name??'目标已失联'} {l.quote?.slice(0,15)}</button>
            <Tool label="解除关联" onClick={()=>patch({links:active.links.filter(t=>t!==l),source:l.kind==='heading'?undefined:active.source})}><X/></Tool>
          </div>})}</div>
        <label>连线<select value="" onChange={e=>{if(e.target.value)change({edges:connect(g.edges,active.id,e.target.value)})}}><option value="">连接已有节点…</option>
          {g.nodes.filter(n=>n.id!==active.id).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
        {tree&&<><label>父节点<select value={active.parentId??''} onChange={e=>patch({parentId:e.target.value||null})}><option value="">无父节点</option>
          {g.nodes.filter(n=>n.id!==active.id).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
          <button onClick={()=>add(center(),active.id)}>新建子节点</button><button onClick={()=>patch({folded:!active.folded})}>{active.folded?'展开':'折叠'}分支</button></>}
        </>}
        </fieldset>
        <div className="row"><button onClick={()=>patch({lock:active.lock?undefined:'all'})}>{active.lock?<Unlock/>:<Lock/>}{active.lock?'解锁':'锁定'}</button>
          <button onClick={duplicate}>复制</button><button onClick={remove} disabled={!!active.lock}><Trash2/>删除</button></div>
      </aside>}
      {relation&&<aside className="map-panel"><h3>连线属性<Tool label="关闭" onClick={()=>setEdge('')}><X/></Tool></h3>
        <label>文字<input maxLength={20} value={relation.label} onChange={e=>editLine({label:e.target.value})}/></label>
        {([['direction','方向',['forward','backward','both','none'],['正向','反向','双向','无箭头']],['path','路径',['curve','line','step','smoothstep'],['平滑曲线','直线','直角折线','圆角折线']],['activity','动画',['follow','off','always'],['跟随状态','不活跃','始终流动']]] as const).map(([key,label,values,names])=>
          <label key={key}>{label}<select value={relation[key]??values[0]} onChange={e=>editLine({[key]:e.target.value})}>{values.map((v,i)=><option key={v} value={v}>{names[i]}</option>)}</select></label>)}
        <input type="color" value={relation.color??'#a3a8b0'} onChange={e=>editLine({color:e.target.value})}/>
        <button onClick={()=>editLine({dashed:!relation.dashed})}>{relation.dashed?'改为实线':'改为虚线'}</button><button onClick={remove}>删除连线</button>
      </aside>}
      <div className="map-zoom"><Tool label="小地图" onClick={()=>change({minimap:g.minimap===false})}><MapIcon/></Tool>
        <Tool label="缩小" onClick={()=>void flow.zoomOut()}><Minus/></Tool><button onClick={()=>void flow.zoomTo(1)}>100%</button>
        <Tool label="放大" onClick={()=>void flow.zoomIn()}><Plus/></Tool><Tool label="适应全部" onClick={()=>void flow.fitView({maxZoom:1,padding:.25})}><Maximize/></Tool></div>
      {g.sync&&<button className="map-sync" onClick={sync}>核对来源 · {g.sync.mode==='independent'?'独立':g.sync.mode==='follow'?'单向':'双向'}</button>}
    </section>
  </div>
}
