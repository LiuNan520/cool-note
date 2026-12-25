import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join, dirname, parse } from 'node:path'
import { pinyin } from 'pinyin-pro'
import type { CatalogItem, Entry, Graph, RequestOf, SearchHit } from '@cool-note/contracts'
import type { Vault } from '../../core/src/vault'
import { readBytes, fail } from '../../core/src/files'
import { decode } from '../../core/src/text'
import { docxText } from '../../core/src/word'

export function contentOf(v:Vault,entry:Entry):string {
  if(entry.kind==='folder'||entry.kind==='map')fail('INVALID_FORMAT')
  const {bytes}=readBytes(v.pathFor(entry.id))
  if(entry.kind==='docx')return docxText(bytes)
  return decode(bytes).content.replace(/\r\n?/g,'\n')
}

type Block={body:string; nodeId?:string}
class Index {
  db=new DatabaseSync(':memory:')
  version=new Map<string,number>()
  errors=new Set<string>()
  spelling=new Map<string,string>()
  tags=new Map<string,string[]>()
  rows=new Map<string,{row:number|bigint;nodeId?:string}[]>()
  source?:CatalogItem[]
  constructor(){
    this.db.exec("CREATE VIRTUAL TABLE docs USING fts5(id UNINDEXED, nodeId UNINDEXED, body, tokenize='trigram')")
  }
  update(v:Vault,items:CatalogItem[]){
    if(this.source===items&&!this.errors.size)return
    const del=this.db.prepare('DELETE FROM docs WHERE rowid=?')
    const remove=(id:string)=>{
      for(const rec of this.rows.get(id)??[]){
        del.run(rec.row)
        if(rec.nodeId)this.tags.delete(id+'_'+rec.nodeId)
      }
      this.rows.delete(id);this.version.delete(id);this.errors.delete(id)
    }
    const add=this.db.prepare('INSERT INTO docs VALUES(?,?,?)')
    const live=new Set(items.map(i=>i.id))
    this.db.exec('BEGIN')
    try{
      for(const id of this.version.keys())if(!live.has(id))remove(id)
      for(const item of items){
        if(item.kind==='folder'||this.version.get(item.id)===item.rev&&!this.errors.has(item.id))continue
        if(this.version.has(item.id))remove(item.id)
        const rows:{row:number|bigint;nodeId?:string}[]=[]
        try{
          if(item.kind==='map'){
            const graph=JSON.parse(String(v.db.prepare('SELECT body FROM maps WHERE id=?').get(item.id)?.body)) as Graph
            for(const n of graph.nodes) {
              const {lastInsertRowid:row}=add.run(item.id,n.id,[n.name,n.note,n.description,...n.tags].join('\n'))
              this.tags.set(item.id+'_'+n.id,n.tags)
              rows.push({row,nodeId:n.id})
            }
          } else rows.push({row:add.run(item.id,null,contentOf(v,item)).lastInsertRowid})
          this.errors.delete(item.id)
        } catch{this.errors.add(item.id)}
        this.rows.set(item.id,rows)
        this.version.set(item.id,item.rev)
      }
      this.db.exec('COMMIT')
    }catch(err){
      this.db.exec('ROLLBACK')
      instances.delete(v)
      this.db.close()
      throw err
    }
    this.source=items
  }
  matchName(name:string,query:string) {
    if(name.toLowerCase().includes(query))return true
    if(!/^[a-z0-9]+$/.test(query)||!/[\p{Script=Han}]/u.test(name))return false
    if(!this.spelling.has(name)){
      const s=pinyin(name,{toneType:'none',type:'array',nonZh:'consecutive'})
      this.spelling.set(name,(s.join('')+' '+s.map(c=>c[0]).join('')).toLowerCase())
    }
    return this.spelling.get(name)!.includes(query)
  }
}
const instances = new WeakMap<Vault,Index>()
export function rebuild(v:Vault,items:CatalogItem[]){
  const replacement=new Index()
  replacement.update(v,items)
  instances.get(v)?.db.close()
  instances.set(v,replacement)
  return replacement.version.size-replacement.errors.size
}
export function search(v:Vault,items:CatalogItem[],req:RequestOf<'library.search'>) {
  const idx=instances.get(v)??new Index()
  instances.set(v,idx)
  const words:string[]=[], filters:Record<string,string>=Object.create(null)
  for(const piece of req.query.toLowerCase().match(/"[^"]+"|\S+/g)??[]){
    const m=/^(type|path|tag|after|is|has):(.+)$/.exec(piece)
    if(m)filters[m[1]]=m[2]
    else words.push(piece.replace(/^"|"$/g,''))
  }
  const primary=words.slice().sort((a,b)=>b.length-a.length)[0]??''
  const matches=new Map<string,Block[]>()
  if(!req.quick){
    idx.update(v,items)
    const long=Array.from(primary).length>=3
    const rows=long ? idx.db.prepare('SELECT * FROM docs WHERE docs MATCH ?').iterate('"'+primary.replaceAll('"','""')+'"')
      : idx.db.prepare('SELECT * FROM docs WHERE instr(lower(body),?)>0').iterate(primary)
    for(const row of rows){
      const id=String(row.id)
      if(!matches.has(id))matches.set(id,[])
      matches.get(id)!.push({body:String(row.body),nodeId:row.nodeId?String(row.nodeId):undefined})
    }
  }
  const hits:SearchHit[]=[]
  const linked=filters.has==='mindmap'?new Set(v.db.prepare("SELECT DISTINCT target FROM map_links JOIN entries ON entries.id=map_links.mapId WHERE state='live'").all().map(r=>r.target)):null
  for(const entry of items){
    if(filters.type&&entry.kind!==filters.type&&!(filters.type==='node'&&entry.kind==='map'))continue
    if(filters.path&&!entry.path.toLowerCase().includes(filters.path))continue
    if(filters.is==='favorite'&&!entry.favorite)continue
    if(filters.after&&entry.modifiedAt<Date.parse(filters.after))continue
    const tagHit=(t:string)=>t.toLowerCase()===filters.tag||t.toLowerCase().startsWith(filters.tag+'/')
    const tagged=!filters.tag||entry.tags.some(tagHit)
    if(!tagged&&(req.quick||entry.kind!=='map'))continue
    if(linked&&!linked.has(entry.id))continue
    if(filters.has==='attachment'&&(entry.kind==='map'||entry.kind==='folder'||!existsSync(join(dirname(v.pathFor(entry.id)),'assets',parse(entry.name).name))))continue
    const nameHit=words.every(w=>idx.matchName(entry.name,w)||entry.path.toLowerCase().includes(w))
    if(req.quick||entry.kind==='folder'){
      if(nameHit)hits.push({entry,snippet:entry.path,count:1})
      continue
    }
    let found=false
    for(const {body,nodeId} of matches.get(entry.id)??[]){
      if(!tagged&&(!nodeId||!idx.tags.get(entry.id+'_'+nodeId)?.some(tagHit)))continue
      const lowered=body.toLowerCase()
      if(filters.type==='node'&&!nodeId)continue
      if(!words.every(w=>lowered.includes(w)||entry.path.toLowerCase().includes(w)))continue
      const at=lowered.indexOf(primary)
      const count=primary?lowered.split(primary).length-1:1
      hits.push({entry,nodeId,snippet:body.slice(Math.max(0,at-38),at+primary.length+75),count,
        start:at>=0&&primary?at:undefined,end:at>=0&&primary?at+primary.length:undefined})
      found=true
    }
    if(!found&&nameHit&&tagged&&filters.type!=='node')hits.push({entry,snippet:entry.path,count:1})
  }
  if(req.quick)hits.sort((a,b)=>Number(b.entry.name.toLowerCase().startsWith(primary))-Number(a.entry.name.toLowerCase().startsWith(primary)))
  const start=req.offset??0
  return {items:hits.slice(start,start+100),total:hits.length,failed:idx.errors.size}
}
