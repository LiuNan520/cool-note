import { useEffect, useState } from 'react'
import { Dialog } from '../../../../packages/ui/src/controls'
import { licenseIndex } from './license-index'

async function read(path:string) {
  const response=await fetch('./licenses/'+path)
  if (!response.ok) throw new Error()
  return response.text()
}
export function Licenses({close}:{close:()=>void}) {
  const [index,setIndex]=useState<ReturnType<typeof licenseIndex>>()
  const [query,search]=useState('')
  const [file,open]=useState('')
  const [text,setText]=useState('')
  const [error,fail]=useState(false)
  useEffect(()=>{
    let valid=true
    fail(false)
    read(file || 'index.txt').then(body=>{
      if (!valid) return
      if (file) setText(body)
      else setIndex(licenseIndex(body))
    }).catch(()=>{if(valid) fail(true)})
    return ()=>{valid=false}
  },[file])
  const filter=query.trim().toLowerCase()
  const items=index?.items.filter(i=>(i.name+' '+i.description).toLowerCase().includes(filter))
  return <Dialog className="licenses" title="第三方许可与声明" close={close}>
    <div className="fields">
      <div className="row">
        <strong>{index?.title}</strong>
        <input className="grow" type="search" aria-label="搜索组件或许可" placeholder="搜索组件或许可" value={query} onChange={e=>search(e.target.value)}/>
      </div>
      {!index && <p>{error?'无法读取随应用安装的许可清单。':'正在读取本地清单…'}</p>}
      {items && <div className="license-list">
        {!items.length && <p>没有匹配的组件。</p>}
        {items.map((item,i)=><section key={i}>
          <b>{item.name}</b><p>{item.description}</p>
          {item.files.map(path=><button key={path} onClick={()=>{fail(false);setText('');open(path)}}>{path.split('/').at(-1)}</button>)}
        </section>)}
      </div>}
    </div>
    {file && <Dialog className="licenses" title="许可全文" close={()=>open('')}>
      <div className="fields"><p>{file}</p><pre tabIndex={0}>{error?'无法读取此本地文件。':text || '正在读取…'}</pre></div>
    </Dialog>}
  </Dialog>
}
