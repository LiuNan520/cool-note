import {afterEach,beforeEach,expect,test} from 'vitest'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {Vault} from '../../core/src/vault'
import {changeTree} from '../../core/src/tree'
import {type DataOf,type Method,type RequestOf,type Graph,layouts} from '@cool-note/contracts'
import {blank,uid,card,generate,anchor,resolveAnchor,reconcile,connect,validGraph,treePositions} from '../../contracts/src/model'
import {extend} from './extension'

let v:Vault,dir:string
const sessionId=uid()
const header=()=>({protocol:1 as const,requestId:uid(),sessionId,opId:uid()})
function call<M extends Method>(method:M,args:Omit<RequestOf<M>,'protocol'|'requestId'|'sessionId'|'opId'>&{opId?:string}){
  const all={...header(),...args}
  if(!('opId' in args)&&['library.map','library.search','library.catalog','library.check','library.text'].includes(method))Reflect.deleteProperty(all,'opId')
  return extend(v,method,all) as DataOf<M>
}
beforeEach(()=>{
  dir=mkdtempSync(join(import.meta.dirname,'.sample-'))
  mkdirSync(join(dir,'学习'))
  v=new Vault(join(dir,'学习'),join(dir,'cache'),'create','学习')
})
afterEach(()=>{v.close();rmSync(dir,{force:true,recursive:true})})
function note(text:string){
  const {entry}=v.create({...header(),parentId:v.rootId,name:'并发编程.md',kind:'md'})
  const doc=v.open({...header(),docId:entry.id,writable:true})
  v.save({...header(),docId:entry.id,editSeq:1,leaseEpoch:doc.leaseEpoch,diskToken:doc.diskToken,baseRev:entry.rev,content:text})
  return v.entry(entry.id)
}
function map(graph:Graph,name='学习图'){
  return call('library.create',{name,parentId:v.rootId,graph}).entry
}
test('保存重试、同版本竞争、旧版本与拒绝锁定节点覆盖',()=>{
  const g=blank(),n=card('起点',{x:8,y:250})
  const first=map({...g,nodes:[n]})
  const save={opId:uid(),id:first.id,baseRev:first.rev,graph:{...g,nodes:[{...n,name:'锁定',lock:'all' as const}]}}
  const result=call('library.save',save)
  expect(call('library.save',save)).toEqual(result)
  expect(()=>call('library.save',{...save,opId:uid()})).toThrow('CONFLICT')
  expect(()=>call('library.save',{...save,opId:uid(),baseRev:result.entry.rev,graph:{...g,nodes:[n]}})).toThrow('READ_ONLY')
  const stored=call('library.map',{id:first.id})
  expect(stored.versions).toHaveLength(1)
  expect(call('library.map',{id:first.id,version:stored.versions[0].id}).graph.nodes[0].name).toBe('起点')
  expect(stored.graph.nodes[0].name).toBe('锁定')
})
test('双向写入者唯一，章节变化和双边修改均保留原文',()=>{
  const text='# 并发\n## 队列\n正文\n```ts\n# 不是标题\n```'
  const e=note(text)
  const g=generate(e,text,'both')
  expect(g.nodes).toHaveLength(3)
  map(g)
  expect(()=>map(g,'重复绑定')).toThrow('BUSY')
  expect(call('library.catalog',{}).items).toHaveLength(2)
  g.nodes[2].name='图上修改'
  const r=reconcile(g,text.replace('队列','文中修改'),e.kind,e.rev+1)
  expect(r.conflicts).toHaveLength(1)
  expect(r.graph.nodes[2].name).toBe('图上修改')
  expect(reconcile(g,text+'\n## 新章节',e.kind,e.rev+1).conflicts).toHaveLength(2)
  expect(call('library.text',{id:e.id}).content).toBe(text)
})
test('改名保持关联，选文歧义不武断定位，全文索引与拼音首字母命中',()=>{
  const text='Java 的线程池参数和队列'
  const e=note(text)
  const link=anchor(e.id,e.rev,text,6,9)
  const n={...card('参考',{x:12,y:22}),links:[link]}
  map({...blank(),nodes:[n]})
  expect(call('library.search',{query:'bfbc',quick:true}).items[0].entry.id).toBe(e.id)
  changeTree(v,'move',{id:e.id,parentId:v.rootId,name:'参数笔记.md',baseRev:e.rev,opId:uid()})
  expect(call('library.check',{}).broken).toEqual([])
  expect(call('library.text',{id:link.docId}).entry.name).toBe('参数笔记.md')
  const updated='新段落\n'+text
  expect(resolveAnchor(link,updated,e.rev+1)).toEqual({from:10,to:13,status:'found'})
  expect(resolveAnchor(link,text+text,e.rev+2).status).toBe('ambiguous')
  call('library.mark',{id:e.id,tags:['学习/并发'],favorite:true})
  for(const q of ['队列','线程池参数','tag:学习 is:favorite','has:mindmap']){
    expect(call('library.search',{query:q,quick:false}).items.map(r=>r.entry.id)).toContain(e.id)
  }
})
test('导入批次失败全部回滚，同名追加且不能绑定上一个库',()=>{
  const source=note('# 甲')
  const graph=generate(source,'# 甲','both')
  const maps=[{name:'导入',graph},{name:'异常/路径',graph}]
  expect(()=>call('library.import',{parentId:v.rootId,maps})).toThrow('UNSAFE_PATH')
  expect(call('library.catalog',{}).items).toHaveLength(1)
  const {entries}=call('library.import',{parentId:v.rootId,maps:[maps[0],maps[0]]})
  expect(entries.map(e=>e.name)).toEqual(['导入','导入 (2)'])
  const r=call('library.map',{id:entries[0].id})
  expect(r.graph.sync).toBeUndefined()
  expect(r.graph.nodes.every(n=>!n.links.length&&!n.source)).toBe(true)
})
test('七种布局不覆盖自由坐标，反向连线去重，父子循环无法落盘',()=>{
  const a=card('甲',{x:8,y:7})
  const b=card('乙',{x:33,y:38},a.id)
  const graph={...blank(),nodes:[a,b],edges:connect(connect([],a.id,b.id),b.id,a.id)}
  expect(graph.edges).toHaveLength(1)
  expect(graph.edges[0].direction).toBe('both')
  for(const layout of layouts)expect(Object.keys(treePositions(graph,layout))).toHaveLength(2)
  expect(a.x).toBe(8)
  a.parentId=b.id
  expect(validGraph(graph)).toBe(false)
  expect(()=>map(graph)).toThrow('INVALID_FORMAT')
})

test('即使编辑器持有笔记租约，已撤销或版本过期的脑图也不能回写',()=>{
  const e=note('# 原文')
  const doc=v.open({...header(),docId:e.id,writable:true})
  const g=generate(e,'# 原文','both')
  const graph=map(g)
  const request={...header(),docId:e.id,editSeq:2,leaseEpoch:doc.leaseEpoch,diskToken:doc.diskToken,
    baseRev:doc.rev,content:'# 旧预览',syncGuard:{mapId:graph.id,rev:graph.rev}}
  const {entry}=call('library.save',{id:graph.id,baseRev:graph.rev,graph:{...g,sync:undefined}})
  expect(()=>v.save(request)).toThrow('CONFLICT')
  expect(()=>v.save({...request,syncGuard:{mapId:graph.id,rev:entry.rev}})).toThrow('CONFLICT')
  expect(call('library.text',{id:e.id}).content).toBe('# 原文')
  expect(v.open({...header(),docId:e.id,writable:true}).draft).toBeNull()
})

test('节点分级标签与短词增量索引在更新、移入废纸篓与恢复后同步',()=>{
  const n={...card('记录',{x:100,y:100}),tags:['备考/英语'],note:'真题详解'}
  const entry=map({...blank(),nodes:[n]})
  const find=(query:string)=>call('library.search',{query,quick:false}).items
  expect(find('tag:备考 type:node')[0].nodeId).toBe(n.id)
  expect(find('真题详解')[0].entry.id).toBe(entry.id)
  const saved=call('library.save',{id:entry.id,baseRev:entry.rev,graph:{...blank(),nodes:[{...n,note:'词汇练习',tags:['记忆']}]}})
  expect(find('真题详解')).toHaveLength(0)
  expect(find('词汇 tag:记忆')).toHaveLength(1)
  expect(find('tag:备考 type:node')).toHaveLength(0)
  changeTree(v,'trash',{opId:uid(),id:entry.id,baseRev:saved.entry.rev})
  expect(find('词汇')).toHaveLength(0)
  changeTree(v,'restore',{opId:uid(),id:entry.id})
  expect(find('词汇')).toHaveLength(1)
  const current=call('library.check',{rebuild:true})
  expect(current.indexed).toBe(1)
  expect(find('词汇')).toHaveLength(1)
})
