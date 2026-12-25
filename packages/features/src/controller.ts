import { type DataOf,type Entry,type Graph,type GraphNode,type Link,type Method,type RequestOf,type Reply } from '@cool-note/contracts'
import { anchor, validGraph, uid } from '../../contracts/src/model'
import { avoidOverlap } from './geometry'

export async function invoke<R extends {protocol:1;requestId:string},T>(api:(r:R)=>Promise<{protocol:number;requestId:string}&({ok:true;data:T}|{ok:false;error:{code:string}})>,fields:Omit<R,'requestId'|'protocol'>):Promise<T>{
  const requestId=uid()
  const value=await api({...fields,protocol:1,requestId} as R)
  if(value.requestId!==requestId||value.protocol!==1)throw new Error('请求未获确认，请检查输入')
  if(!value.ok) throw new Error(value.error.code)
  return value.data
}
export const message=(e:unknown)=>{
  const key=e instanceof Error?e.message:''
  const messages:Record<string,string>={
    'INVALID_FORMAT':'文件格式不支持或内容校验失败，原件已保留。','BUSY':'此笔记已有可回写的脑图或操作未结束，请使用独立模式。','NAME_EXISTS':'名称已存在，请换一个名称。','UNSAFE_PATH':'目标位置或名称不可用。','NOT_FOUND':'找不到原来的文件。','NO_SPACE':'磁盘空间不足。','READ_ONLY':'对象为只读，请先解除锁定。','CONFLICT':'版本已变化，已暂停覆盖。请另存副本。','CANCELLED':'','LEASE_EXPIRED':'当前编辑权限已过期，请重新打开。','OFFLINE':'笔记库已离线，请重新连接。','PERMISSION_DENIED':'无法访问所选位置。','SERVICE_DOWN':'本地服务暂不可用，内容已留在窗口内。'
  }
  return messages[key]??(key.match(/[\u4e00-\u9fff]/)?key:'操作未完成，请重试。')
}

export function attach(n:GraphNode,link:Link):GraphNode {
  if(n.links.some(a=>[a.docId,a.kind,a.nodeId,a.quote,a.start].join('|')===[link.docId,link.kind,link.nodeId,link.quote,link.start].join('|')))return n
  return {...n,links:[...n.links,link]}
}

export function freshPoint(g:Graph,p:{x:number;y:number}) {
  return avoidOverlap(p,g.nodes)
}

export class BoardState {
  graph:Graph
  entry:Entry
  undoStack:Graph[]=[]
  redoStack:Graph[]=[]
  error=''
  private editSeq=0
  private savedSeq=0
  private writing?:Promise<boolean>
  private timer?:ReturnType<typeof setTimeout>
  private op?:RequestOf<'library.save'>
  private previousEdit=''
  private lastTime=0
  constructor(public sessionId:string, data:DataOf<'library.map'>,private update:()=>void){
    this.entry=data.entry
    this.graph=data.graph
  }
  get dirty(){return this.editSeq!==this.savedSeq}
  get status(){return this.error||(!this.dirty?'已保存':this.writing?'保存中':'有未保存的修改')}
  change(next:Graph,key=''){
    if(!validGraph(next)){this.error='不能建立循环层级或重复连线';this.update();return}
    const now=Date.now()
    if(!key||key!==this.previousEdit||now-this.lastTime>650){
      this.undoStack.push(this.graph)
      if(this.undoStack.length>100)this.undoStack.shift()
    }
    this.redoStack=[]
    this.previousEdit=key
    this.lastTime=now
    this.set(next)
  }
  private set(next:Graph){
    this.graph=next
    this.editSeq++
    clearTimeout(this.timer)
    if(!this.error)this.timer=setTimeout(()=>void this.flush(),640)
    this.update()
  }
  undo(forward=false){
    const [from,to]=forward?[this.redoStack,this.undoStack]:[this.undoStack,this.redoStack]
    const next=from.pop()
    if(next){to.push(this.graph);this.previousEdit='';this.set(next)}
  }
  async flush():Promise<boolean>{
    clearTimeout(this.timer)
    while(this.dirty){
      if(!this.writing){
        this.writing=this.write().finally(()=>{this.writing=undefined;this.update()})
        this.update()
      }
      if(!await this.writing)return false
    }
    return true
  }
  private async write(){
    this.op??={protocol:1,requestId:uid(),sessionId:this.sessionId,id:this.entry.id,baseRev:this.entry.rev,opId:uid(),graph:this.graph}
    const sent=this.op
    const seq=this.editSeq
    try{
      const r:Reply<'library.save'>=await window.coolNote.library.save(sent)
      if(!r.ok){
        if(r.error.code!=='SERVICE_DOWN')this.op=undefined
        throw new Error(r.error.code)
      }
      if(r.requestId!==sent.requestId||r.data.entry.id!==this.entry.id||r.data.entry.rev<=this.entry.rev)throw new Error('CONFLICT')
      this.entry=r.data.entry
      if(this.graph===sent.graph)this.savedSeq=seq
      this.error='';this.op=undefined
      return true
    }catch(e){
      this.error=message(e)
      if(e instanceof Error&&['NO_SPACE','OFFLINE','IO_ERROR'].includes(e.message)){
        this.timer=setTimeout(()=>void this.flush(),5000)
      }
      return false
    }
  }
  dispose(){clearTimeout(this.timer)}
  async fork(){
    const g={...this.graph,sync:undefined}
    const result=await invoke(window.coolNote.library.create,{sessionId:this.sessionId,opId:uid(),name:this.entry.name+' - 副本 '+Date.now().toString().slice(-5),parentId:this.entry.parentId!,graph:g})
    this.entry=result.entry
    if(this.graph.nodes===g.nodes&&this.graph.edges===g.edges)this.savedSeq=this.editSeq
    this.graph={...this.graph,sync:undefined}
    this.error='';this.op=undefined;this.update()
  }
}
