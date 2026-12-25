import { randomUUID } from 'node:crypto'
import { graphSchema, schemas, type DataOf, type Method, type Graph, type CatalogItem } from '@cool-note/contracts'
import { validGraph } from '../../contracts/src/model'
import type { Vault } from '../../core/src/vault'
import { fail, hash, safeName } from '../../core/src/files'
import { inspect } from '../../core/src/inspect'
import { resolveAnchor } from '../../contracts/src/model'
import { contentOf, search, rebuild } from './search'

function init(v:Vault) {
  v.checkRoot()
  v.db.exec(`
    CREATE TABLE IF NOT EXISTS maps(id TEXT PRIMARY KEY REFERENCES entries(id), body TEXT NOT NULL, digest TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS map_versions(id TEXT PRIMARY KEY, mapId TEXT NOT NULL REFERENCES maps(id), rev INTEGER, body TEXT, createdAt INTEGER);
    CREATE INDEX IF NOT EXISTS byMap ON map_versions(mapId,rev);
    CREATE TABLE IF NOT EXISTS map_links(mapId TEXT NOT NULL REFERENCES maps(id), nodeId TEXT NOT NULL, target TEXT NOT NULL, link TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS backLinks ON map_links(target);
    CREATE TABLE IF NOT EXISTS sync_owners(docId TEXT PRIMARY KEY, mapId TEXT REFERENCES maps(id));
    CREATE TABLE IF NOT EXISTS collections(id TEXT PRIMARY KEY REFERENCES entries(id), favorite INTEGER DEFAULT 0, tags TEXT DEFAULT '[]', visited INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS smart(name TEXT PRIMARY KEY, query TEXT NOT NULL);`)
}

// Catalog reads never authorize a file access. Files are revalidated separately
// by Vault.pathFor() before I/O. Invalidate the projection on local or external writes.
const catalogs=new WeakMap<Vault,{revision:string;data:DataOf<'library.catalog'>}>()
function catalog(v:Vault) {
  const revision=String(v.db.prepare('SELECT total_changes() AS n').get()?.n)+'/'+v.db.prepare('PRAGMA data_version').get()?.data_version
  const previous=catalogs.get(v)
  if(previous?.revision===revision)return previous.data
  const rows=v.db.prepare(`SELECT e.id,e.parentId,e.name,e.kind,e.rev,e.modifiedAt,c.favorite,c.tags,c.visited FROM entries e
    LEFT JOIN collections c ON e.id=c.id WHERE e.state='live' AND e.parentId IS NOT NULL ORDER BY e.modifiedAt DESC`).all()
  const items:CatalogItem[]=rows.map(row=>({
    id:String(row.id),parentId:String(row.parentId),name:safeName(String(row.name)),kind:row.kind as CatalogItem['kind'],
    rev:Number(row.rev),path:'',favorite:!!row.favorite,modifiedAt:Number(row.modifiedAt),
    tags:JSON.parse(String(row.tags??'[]')),visited:Number(row.visited??0)
  }))
  const index=new Map(items.map(i=>[i.id,i]))
  const path=(item:CatalogItem,depth=0):string=>{
    if(item.path)return item.path
    if(depth>512)fail('INVALID_FORMAT')
    if(item.parentId===v.rootId)return item.path=item.name
    const parent=index.get(item.parentId!)
    if(!parent||parent.kind!=='folder')fail('INVALID_FORMAT')
    return item.path=path(parent,depth+1)+'/'+item.name
  }
  for(const item of items)path(item)
  const data={items,smart:v.db.prepare('SELECT * FROM smart ORDER BY name').all() as {name:string;query:string}[]}
  catalogs.set(v,{revision,data})
  return data
}

function validate(graph:Graph) {
  if(!validGraph(graph)||Buffer.byteLength(JSON.stringify(graph))>32*1024*1024)fail('INVALID_FORMAT')
}
function readMap(v:Vault,id:string,version?:string) {
  const entry=v.entry(id)
  if(entry.kind!=='map')fail('INVALID_FORMAT')
  const row=version?v.db.prepare('SELECT body FROM map_versions WHERE id=? AND mapId=?').get(version,id)
    :v.db.prepare('SELECT body,digest FROM maps WHERE id=?').get(id)
  if(!row || (!version && hash(String(row.body))!==row.digest))fail('INVALID_FORMAT')
  const graph=graphSchema.parse(JSON.parse(String(row.body)))
  validate(graph)
  const versions=v.db.prepare('SELECT id,rev,createdAt FROM map_versions WHERE mapId=? ORDER BY rev DESC LIMIT 100').all(id) as
    {id:string;rev:number;createdAt:number}[]
  return {entry,graph,versions}
}
function putMap(v:Vault,id:string,g:Graph){
  validate(g)
  const body=JSON.stringify(g)
  v.db.prepare('DELETE FROM sync_owners WHERE mapId=?').run(id)
  v.db.prepare('INSERT OR REPLACE INTO maps(id,body,digest) VALUES (?,?,?)').run(id,body,hash(body))
  if(g.sync?.mode==='both'){
    if(v.db.prepare('SELECT * FROM sync_owners WHERE docId=?').get(g.sync.docId))fail('BUSY')
    v.db.prepare('INSERT INTO sync_owners VALUES (?,?)').run(g.sync.docId,id)
  }
  v.db.prepare('DELETE FROM map_links WHERE mapId=?').run(id)
  const insert=v.db.prepare('INSERT INTO map_links VALUES (?,?,?,?)')
  for(const n of g.nodes) for(const link of n.links)insert.run(id,n.id,link.docId,JSON.stringify(link))
}
function createMap(v:Vault,parentId:string,title:string,g:Graph,append=false) {
  if(v.entry(parentId).kind!=='folder')fail('UNSAFE_PATH')
  v.pathFor(parentId)
  const exists=v.db.prepare("SELECT id FROM entries WHERE parentId=? AND nameKey=? AND state='live'")
  let name=safeName(title.trim())
  let suffix=1
  while(exists.get(parentId,v.nameKey(name))){
    if(!append)fail('NAME_EXISTS')
    name=safeName(title+' ('+(++suffix)+')')
  }
  if(g.sync && !append){
    const source=v.entry(g.sync.docId)
    if(source.rev!==g.sync.rev)fail('CONFLICT')
  }
  const id=randomUUID()
  v.db.prepare("INSERT INTO entries(id,parentId,name,nameKey,kind,diskId,rev,modifiedAt) VALUES(?,?,?,?,'map',?,1,?)")
    .run(id,parentId,name,v.nameKey(name),id,Date.now())
  putMap(v,id,g)
  v.db.prepare('UPDATE entries SET rev=rev+1 WHERE id=?').run(parentId)
  return v.entry(id)
}

function commit<T>(v:Vault,method:Method,params:{opId:string;sessionId:string;requestId:string},fn:()=>T):T{
  const {sessionId,requestId,opId,...fields}=params
  const fingerprint=hash(JSON.stringify([method,fields]))
  return v.transaction(()=>{
    const previous=v.db.prepare('SELECT fingerprint,receipt FROM journal WHERE opId=?').get(opId)
    if(previous){
      if(previous.fingerprint!==fingerprint)fail('OP_MISMATCH')
      if(!previous.receipt)fail('BUSY')
      return JSON.parse(String(previous.receipt))
    }
    const result=fn()
    v.db.prepare("INSERT INTO journal(opId,fingerprint,state,receipt) VALUES(?,?,'committed',?)").run(opId,fingerprint,JSON.stringify(result))
    v.bump()
    return result
  })
}
export function extend(v:Vault,method:Method,req:unknown):DataOf<Method>{
  init(v)
  switch(method){
    case 'library.catalog': return catalog(v)
    case 'library.text': {
      const {id}=schemas[method].parse(req)
      const entry=v.entry(id)
      return {entry,content:contentOf(v,entry)}
    }
    case 'library.map':{
      const {id,version}=schemas[method].parse(req)
      return readMap(v,id,version)
    }
    case 'library.create':{
      const r=schemas[method].parse(req)
      return commit(v,method,r,()=>({entry:createMap(v,r.parentId,r.name,r.graph)}))
    }
    case 'library.import':{
      const r=schemas[method].parse(req)
      return commit(v,method,r,()=>({entries:r.maps.map(({name,graph})=>{
        delete graph.sync
        graph.nodes.forEach(n=>{delete n.source;n.links=[]})
        return createMap(v,r.parentId,name,graph,true)
      })}))
    }
    case 'library.save':{
      const r=schemas[method].parse(req)
      return commit(v,method,r,()=>{
        const {entry,graph:old}=readMap(v,r.id)
        if(entry.rev!==r.baseRev)fail('CONFLICT')
        const next=new Map(r.graph.nodes.map(n=>[n.id,n]))
        for(const n of old.nodes){
          if(!n.lock)continue
          const after=next.get(n.id)
          if(!after || n.x!==after.x || n.y!==after.y) fail('READ_ONLY')
          if(n.lock==='all'&& JSON.stringify({...n,lock:null})!==JSON.stringify({...after,lock:null}))fail('READ_ONLY')
        }
        v.db.prepare('INSERT INTO map_versions VALUES(?,?,?,?,?)').run(randomUUID(),entry.id,entry.rev,JSON.stringify(old),Date.now())
        putMap(v,r.id,r.graph)
        v.db.prepare('UPDATE entries SET rev=rev+1, modifiedAt=? WHERE id=?').run(Date.now(),r.id)
        return {entry:v.entry(r.id)}
      })
    }
    case 'library.mark':{
      const r=schemas[method].parse(req)
      return commit(v,method,r,()=>{
        v.entry(r.id)
        v.db.prepare('INSERT OR IGNORE INTO collections(id) VALUES(?)').run(r.id)
        if(r.favorite!==undefined)v.db.prepare('UPDATE collections SET favorite=? WHERE id=?').run(+r.favorite,r.id)
        if(r.tags)v.db.prepare('UPDATE collections SET tags=? WHERE id=?').run(JSON.stringify([...new Set(r.tags)]),r.id)
        if(r.visited)v.db.prepare('UPDATE collections SET visited=? WHERE id=?').run(Date.now(),r.id)
        return {done:true}
      })
    }
    case 'library.smart':{
      const r=schemas[method].parse(req)
      return commit(v,method,r,()=>{
        if(r.query===null)v.db.prepare('DELETE FROM smart WHERE name=?').run(r.name)
        else v.db.prepare('INSERT OR REPLACE INTO smart VALUES(?,?)').run(r.name,r.query)
        return {done:true}
      })
    }
    case 'library.check':{
      const {items}=catalog(v)
      const active=new Map(items.map(i=>[i.id,i]))
      const byId=new Map<string,string>()
      const mapNodes=new Map<string,Set<string>>()
      const broken:string[]=[]
      let maps=0,files=0
      for(const i of items){
        try {
          if(i.kind==='map'){
            maps++
            for(const n of readMap(v,i.id).graph.nodes)for(const link of n.links){
              const target=active.get(link.docId)
              const label=i.path+' / '+n.name
              if(!target){broken.push(label+' 的关联已失效');continue}
              if(link.nodeId&&target.kind==='map'){
                if(!mapNodes.has(target.id))mapNodes.set(target.id,new Set(readMap(v,target.id).graph.nodes.map(n=>n.id)))
                if(!mapNodes.get(target.id)!.has(link.nodeId))broken.push(label+' 的目标节点已移除')
              }
              if(link.quote&&target.kind!=='map'&&target.kind!=='folder'){
                if(!byId.has(target.id))byId.set(target.id,contentOf(v,target))
                const hit=resolveAnchor(link,byId.get(target.id)!,target.rev)
                if(hit.status!=='found')broken.push(label+' 的选文需要重新核对')
              }
            }
          }else{
            v.pathFor(i.id)
            if(i.kind!=='folder')files++
          }
        }catch{broken.push(i.path+' 暂不可读')}
      }
      const ok=v.db.prepare('PRAGMA quick_check').get()?.quick_check==='ok'&&!v.db.prepare('PRAGMA foreign_key_check').get()
      const refresh=schemas[method].parse(req).rebuild
      return {files,maps,broken,ok,...inspect(v),indexed:refresh?rebuild(v,items):undefined}
    }
    case 'library.search':return search(v,catalog(v).items,schemas[method].parse(req))
    default:return fail('INVALID_REQUEST')
  }
}
