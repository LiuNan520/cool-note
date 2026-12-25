import type { Graph, GraphNode, GraphEdge, Link, Point } from './graph'

export const uid = () => crypto.randomUUID()
export function blank(mode:Graph['mode']='free'):Graph {
  return {mode, layout:'左右发散', nodes:[], edges:[]}
}
export function card(name:string,point:Point,parentId:string|null=null):GraphNode {
  return {...point, id:uid(), name, parentId, status:'todo', note:'',description:'',links:[],tags:[]}
}
export function pair(a:string,b:string){return a<b?a+':'+b:b+':'+a}
export function connect(edges:GraphEdge[],a:string,b:string) {
  if(a===b) return edges
  const found = edges.find(e=>pair(a,b)===pair(e.a,e.b))
  if(!found) return [...edges,{id:uid(),a,b,label:'',direction:'forward',activity:'follow'} satisfies GraphEdge]
  if(found.direction==='none'||found.direction==='both'|| (found.a===a)===(found.direction==='forward')) return edges
  return edges.map(e=>e===found?{...e,direction:'both' as const}:e)
}
export function validGraph(g:Graph) {
  function forest(items:{id:string;parentId?:string|null}[]){
    const ids=new Map(items.map(n=>[n.id,n.parentId]))
    if(ids.size!==items.length)return false
    const done=new Set<string>()
    for(const item of items){
      const path=new Set<string>()
      for(let id:string|null|undefined=item.id;id && !done.has(id);id=ids.get(id)){
        if(path.has(id)||!ids.has(id)||path.size>500)return false
        path.add(id)
      }
      for(const id of path) done.add(id)
    }
    return true
  }
  const ids=new Set(g.nodes.map(n=>n.id))
  const groups=new Set(g.groups?.map(n=>n.id))
  if(!forest(g.nodes)||!forest((g.groups??[]).map(group=>({id:group.id,parentId:group.parent}))))return false
  if(g.nodes.some(n=>groups.has(n.id)||n.group&&!groups.has(n.group)))return false
  const seen=new Set<string>()
  for(const edge of g.edges){
    const key=pair(edge.a,edge.b)
    if(edge.a===edge.b||!ids.has(edge.a)||!ids.has(edge.b)||seen.has(key)||seen.has(edge.id))return false
    seen.add(key);seen.add(edge.id)
  }
  return true
}
export function anchor(docId:string,baseRev:number,content:string,from:number,to:number,kind:Link['kind']='selection'):Link{
  if(from===to)return {id:uid(),docId,kind:'file'}
  return {id:uid(),docId,baseRev,kind,start:from,quote:content.slice(from,to),
    before:content.slice(Math.max(0,from-40),from),after:content.slice(to,to+40)}
}
export function resolveAnchor(link:Link,text:string,rev:number) {
  if(!link.quote)return {status:'file' as const}
  const q=link.quote
  const range=(from:number)=>({status:'found' as const,from,to:from+q.length})
  if(link.baseRev===rev && link.start!==undefined && text.startsWith(q,link.start))return range(link.start)
  const options:number[]=[]
  let best=-1, position=-1, tied=false
  for(let at=text.indexOf(q);at>=0;at=text.indexOf(q,at+1)){
    if(options.length<100) options.push(at)
    let score=0
    const l=link.before??'',r=link.after??''
    for(let i=1;i<=l.length&&l[l.length-i]===text[at-i];i++)score++
    for(let i=0;i<r.length&&r[i]===text[at+q.length+i];i++)score++
    if(score>best){best=score;position=at;tied=false}
    else if(score===best)tied=true
  }
  if(position>=0&&!tied&&(options.length===1||best>3))return range(position)
  return {status:options.length?'ambiguous' as const:'missing' as const,options}
}
export interface Heading {name:string;level:number;start:number;end:number;parent:number}
export function headings(text:string, kind='md') {
  const result:Heading[]=[]
  const stack:number[]=[]
  let fence='',comment=false,off=0
  for(const raw of text.split('\n')){
    const base=off
    off+=raw.length+1
    if(kind==='md'){
      const mark=/^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1]
      if(fence){
        if(mark && mark[0]===fence[0]&&mark.length>=fence.length&&!raw.trim().slice(mark.length).trim())fence=''
        continue
      }
      if(!comment && mark){fence=mark;continue}
      if(comment||raw.includes('<!--')) {
        comment=raw.lastIndexOf('<!--')>raw.lastIndexOf('-->')||(comment&&!raw.includes('-->'))
        continue
      }
    }
    const m=kind==='txt'?/^(\d+(?:\.\d+)*[、.)]?|第[一二三四五六七八九十百\d]+[章节])\s+(.+?)\s*$/.exec(raw)
      : /^ {0,3}(#{1,6})[ \t]+(.+?)(?:\s+#+)?\s*$/.exec(raw)
    if(!m)continue
    const level=kind==='txt'?Math.min(9,m[1].replace(/\.$/,'').split('.').length):m[1].length
    const start=base+raw.indexOf(m[2],raw.indexOf(m[1])+m[1].length)
    while(stack.length&&result[stack.at(-1)!].level>=level)stack.pop()
    result.push({name:m[2],level,start,end:start+m[2].length,parent:stack.at(-1)??-1})
    stack.push(result.length-1)
  }
  return result
}

export function generate(entry:{id:string;name:string;rev:number;kind:string},text:string,mode:NonNullable<Graph['sync']>['mode']):Graph{
  const root=card(entry.name.replace(/\.[^.]+$/,''),{x:0,y:0})
  root.links=[{id:uid(),docId:entry.id,kind:'file'}]
  const g:Graph={...blank('tree'),nodes:[root],sync:{docId:entry.id,mode,rev:entry.rev}}
  headings(text,entry.kind).forEach((h,i)=>{
    const n=card(h.name,{x:290*h.level,y:i*116},g.nodes[h.parent+1].id)
    n.links=[anchor(entry.id,entry.rev,text,h.start,h.end,'heading')]
    n.source={ordinal:i,level:h.level,baseline:h.name}
    g.nodes.push(n)
  })
  return g
}

// Never infer section identity from an offset alone when the source structure changed.
export function reconcile(g:Graph,text:string,kind:string,rev:number) {
  const parsed=headings(text,kind)
  const tracked=g.nodes.filter(n=>n.source)
  const sameStructure=parsed.length===tracked.length &&
    tracked.every(n=>parsed[n.source!.ordinal]?.level===n.source!.level)
  const conflicts:Array<{nodeId:string;note?:string;graph:string;baseline:string;reason:string}>=[]
  const nodes=g.nodes.map(n=>{
    if(!n.source||!g.sync)return n
    const {ordinal,baseline}=n.source
    const h=parsed[ordinal]
    const l=n.links.find(link=>link.kind==='heading'&&link.docId===g.sync!.docId)
    const moved=!!l&&parsed.some((other,i)=>i!==ordinal&&other.name===baseline)&&h?.name!==baseline
    if(!sameStructure||!h||moved||n.lock==='all'||(h.name!==baseline && n.name!==baseline && h.name!==n.name)){
      conflicts.push({nodeId:n.id,note:h?.name,graph:n.name,baseline,reason:!sameStructure||moved?'章节变化，需重新核对':n.lock==='all'?'节点已锁定':'两侧标题都已更改'})
      return {...n,source:{...n.source,pending:true}}
    }
    if(h.name===baseline && n.name!==baseline && g.sync.mode==='both')return n
    return {...n,name:h.name,source:{...n.source,baseline:h.name,pending:false},
      links:n.links.map(a=>a===l?{...anchor(a.docId,rev,text,h.start,h.end,'heading'),id:a.id}:a)}
  })
  return {graph:{...g,nodes,sync:g.sync?{...g.sync,rev}:undefined},conflicts}
}

export function treePositions(g:Graph,layout:Graph['layout']=g.layout) {
  const positions:Record<string,Point>=Object.create(null)
  const children=new Map<string|null,GraphNode[]>()
  for(const n of g.nodes) {
    if(!children.has(n.parentId))children.set(n.parentId,[])
    children.get(n.parentId)!.push(n)
  }
  const vertical=layout.startsWith('向下')||layout.startsWith('向上')
  const timeline=layout==='时间轴'||layout==='鱼骨图'
  let next=0
  const gap=Math.max(260,...g.nodes.map(n=>(n.width??240)+56))
  function visit(n:GraphNode,depth:number,side:number,branch:number):number {
    const kids=children.get(n.id)??[]
    const rows=kids.map((k,i)=>visit(k,depth+1,depth===0&&layout==='左右发散'&&i%2===1?-1:side,depth===0?i:branch))
    const mid=rows.length?(rows[0]+rows.at(-1)!)/2:next++
    let p:Point={x:side*gap*depth,y:mid*130}
    if(vertical)p={x:mid*gap,y:depth*165*(layout==='向上组织结构图'?-1:1)}
    if(timeline){
      const sign=branch%2===1?-1:1
      const shift=layout==='鱼骨图'?depth*70:0
      p=depth===0?{x:0,y:mid*130}:{x:(mid+1)*gap+shift,y:(depth-(layout==='时间轴'?1:0))*135*sign}
    }
    positions[n.id]=n.lock?{x:n.x,y:n.y}:p
    return mid
  }
  for(const root of children.get(null)??[])visit(root,0,layout==='向左逻辑图'?-1:1,0)
  return positions
}

