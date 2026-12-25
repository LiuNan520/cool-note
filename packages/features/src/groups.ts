import type {Graph,GraphNode,Point} from '@cool-note/contracts'
import {uid} from '../../contracts/src/model'
import type {Rect} from './geometry'

export type Group=NonNullable<Graph['groups']>[number]

/** Keep persisted node and edge IDs intact. Only substitute the visual endpoints. */
export function membership(g:Graph){
  const groups=new Map(g.groups?.map(x=>[x.id,x]))
  const members=new Map<string,GraphNode[]>()
  const collapsed=new Map<string,string>()
  const locked=new Set<string>()
  const ancestors=(id?:string)=>{
    const path:Group[]=[]
    while(id){
      const p=groups.get(id)
      if(!p||path.includes(p))break
      path.push(p)
      id=p.parent
    }
    return path
  }
  for(const n of g.nodes){
    for(const p of ancestors(n.group)){
      const list=members.get(p.id)??[]
      list.push(n);members.set(p.id,list)
      if(p.collapsed)collapsed.set(n.id,p.id)
      if(p.locked)locked.add(n.id)
    }
  }
  for(const group of groups.values()){
    for(const parent of ancestors(group.parent)){
      if(parent.collapsed)collapsed.set(group.id,parent.id)
      if(parent.locked)locked.add(group.id)
    }
  }
  return {groups,members,collapsed,locked,ancestors}
}
export function wrap(g:Graph,ids:string[],rect:(n:GraphNode)=>Rect,region=false){
  const {members,locked}=membership(g)
  const inside=new Set(ids)
  const nodes=g.nodes.filter(n=>inside.has(n.id))
  if(!nodes.length||nodes.some(n=>n.lock==='all'||locked.has(n.id)))throw new Error('请先选中可编辑的节点。')
  const existing=(g.groups??[]).filter(group=>{
    const old=members.get(group.id)
    return !group.parent&&old?.length&&old.every(n=>inside.has(n.id))
  })
  const boxes:Rect[]=[...nodes.map(rect),...existing]
  const x=Math.min(...boxes.map(b=>b.x))-28,y=Math.min(...boxes.map(b=>b.y))-48
  const group:Group={id:uid(),name:(region?'分区 ':'分组 ')+((g.groups?.length??0)+1),region,x,y,
    width:Math.max(...boxes.map(b=>b.x+b.width))-x+28,height:Math.max(...boxes.map(b=>b.y+b.height))-y+26}
  const nested=new Set(existing.flatMap(c=>members.get(c.id)!.map(n=>n.id)))
  const groups=(g.groups??[]).map(c=>!region&&existing.includes(c)?{...c,parent:group.id}:c)
  return {group,graph:{...g,groups:[...groups,group],nodes:g.nodes.map(n=>region||!inside.has(n.id)||nested.has(n.id)?n:{...n,group:group.id})}}
}
export function ungroup(g:Graph,group:Group):Graph{
  return {...g,groups:g.groups?.filter(c=>c.id!==group.id).map(c=>c.parent===group.id?{...c,parent:group.parent}:c),
    nodes:g.nodes.map(n=>n.group===group.id?{...n,group:group.parent}:n)}
}

export function translate(g:Graph,group:Group,to:Point):Graph{
  if(group.locked)return g
  const {members,ancestors}=membership(g)
  const delta={x:to.x-group.x,y:to.y-group.y}
  const move=<T extends Point>(p:T)=>({...p,x:p.x+delta.x,y:p.y+delta.y})
  const ids=new Set((members.get(group.id)??[]).map(n=>n.id))
  if(!group.region&&(g.groups?.some(c=>c.locked&&ancestors(c.parent).includes(group))||g.nodes.some(n=>ids.has(n.id)&&n.lock)))
    throw new Error('请先解锁组内的节点或分组。')
  return {...g,groups:g.groups?.map(c=>c===group||!group.region&&ancestors(c.parent).includes(group)?move(c):c),
    nodes:group.region?g.nodes:g.nodes.map(n=>ids.has(n.id)?move(n):n)}
}

export function arrange(nodes:GraphNode[],get:(n:GraphNode)=>Rect,action:string) {
  const points:Record<string,Point>={}
  if(nodes.length<2)return points
  const items=nodes.map(n=>({...get(n),id:n.id,locked:!!n.lock}))
  const left=Math.min(...items.map(p=>p.x)),right=Math.max(...items.map(p=>p.x+p.width))
  const top=Math.min(...items.map(p=>p.y)),bottom=Math.max(...items.map(p=>p.y+p.height))
  const nx=Math.ceil(Math.sqrt(items.length))
  const dx=Math.max(...items.map(p=>p.width))+32,dy=Math.max(...items.map(p=>p.height))+32
  const axis=action==='垂直等距'?'y':'x'
  items.sort((a,b)=>action==='网格排列'?a.y-b.y||a.x-b.x:a[axis]-b[axis])
  const step=(items.at(-1)![axis]-items[0][axis])/(items.length-1)
  items.forEach((p,i)=>{
    if(p.locked)return
    let {x,y}=p
    if(action==='左对齐')x=left
    if(action==='居中对齐')x=(left+right-p.width)/2
    if(action==='右对齐')x=right-p.width
    if(action==='顶部对齐')y=top
    if(action==='中部对齐')y=(top+bottom-p.height)/2
    if(action==='底部对齐')y=bottom-p.height
    if(action==='水平等距')x=items[0].x+step*i
    if(action==='垂直等距')y=items[0].y+step*i
    if(action==='网格排列'){x=left+i%nx*dx;y=top+Math.floor(i/nx)*dy}
    points[p.id]={x,y}
  })
  return points
}
