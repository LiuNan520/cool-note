import { forwardRef, useImperativeHandle, useState } from 'react'
import type { ToolsHandle, ToolsProps } from './types'
export * from './types'

export const Tools=forwardRef<ToolsHandle,ToolsProps>(function Tools(props,ref){
  const [search,setSearch]=useState(false)
  const [items,setItems]=useState<import('@cool-note/contracts').Entry[]>([])
  const [q,query]=useState('')
  useImperativeHandle(ref,()=>({
    show(){
      setSearch(true)
      void window.coolNote.tree.listChildren({protocol:1,requestId:crypto.randomUUID(),sessionId:props.session.sessionId,parentId:props.session.rootId}).then(r=>{if(r.ok)setItems(r.data.items)})
    },
    flush:async()=>true,
  }))
  return search?<dialog open><input autoFocus placeholder="搜索文件名" value={q} onChange={e=>query(e.target.value)}/><button onClick={()=>setSearch(false)}>关闭</button>
    {items.filter(i=>i.kind!=='folder' && i.name.includes(q)).map(i=><button key={i.id} onClick={()=>{setSearch(false);void props.openEntry(i)}}>{i.name}</button>)}</dialog>:null
})
export async function restoreBackup():Promise<boolean> {return false}
