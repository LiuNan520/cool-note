import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import Vditor from 'vditor'
import 'vditor/dist/js/icons/ant.js'
import 'vditor/dist/index.css'
import { normalize, outline, project, moveSection } from '../../../../packages/editors/src/markdown'
import { usePrefs } from './settings'
import { call, id } from './bridge'
import type { Writer } from './writer'

const cdn = new URL('./vditor',document.baseURI).href

export async function attachment(writer:Writer,file:File) {
  if (!/^image\/(png|jpeg|bmp|webp|gif)$/.test(file.type) || file.size>32*1024*1024) throw new Error()
  const encoded = await new Promise<string>((resolve,reject) => {
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1]); reader.onerror=reject;reader.readAsDataURL(file)
  })
  const saved = await call(window.coolNote.attachment.put,{ sessionId:writer.sessionId,docId:writer.entry.id,opId:id(),
    name:file.name || '截图.png', content:encoded })
  const path=saved.path.split('/').map(s=>encodeURIComponent(s).replaceAll('(','%28').replaceAll(')','%29')).join('/')
  return '!['+file.name.replace(/[\[\]\\\n]/g,'')+']('+path+')'
}
export function Preview({writer}:{writer:Writer}) {
  const panel=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const host=panel.current!
    const raw=writer.content
    const timer=setTimeout(()=>{
      const html=marked.parse(raw,{async:false})
      const safe=DOMPurify.sanitize(html,{
        RETURN_DOM_FRAGMENT:true, USE_PROFILES:{html:true},
        FORBID_TAGS:['style','form','audio','video','source','canvas','iframe','object','embed','base','link'],
        FORBID_ATTR:['style','srcset','formaction','action','autofocus','target','id','name'],
      })
      if(!safe) return
      for(const link of safe.querySelectorAll('a')) link.removeAttribute('href')
      for(const img of safe.querySelectorAll('img')) {
        const src=img.getAttribute('src') ?? ''
        img.removeAttribute('src')
        img.alt=img.alt || src
        if(!src || /^([a-z]+:|\/|#)/i.test(src)) { img.title=src;continue }
        try {
          void call(window.coolNote.attachment.read,{sessionId:writer.sessionId,docId:writer.entry.id,path:decodeURIComponent(src)})
            .then(({mime,content})=>{ if (host.contains(img)) img.src='data:'+mime+';base64,'+content })
            .catch(()=>{img.title='无法读取本地附件'})
        } catch {img.title='附件路径无效'}
      }
      host.replaceChildren(safe)
    },100)
    return ()=>clearTimeout(timer)
  },[writer,writer.content])
  return <div className="markdown-preview" ref={panel}/>
}
export function Outline({writer}:{writer:Writer}) {
  const headings=outline(writer.content)
  return <aside className="doc-outline">
    <h3>大纲</h3>
    {!headings.length && <p className="muted">添加标题后将在此显示。</p>}
    {headings.map((h,i)=><button key={h.from} draggable={!writer.doc.readOnly}
      onDragStart={e=>e.dataTransfer.setData('application/x-cool-heading',writer.entry.id+':'+i)}
      onDragOver={e=>e.preventDefault()} onDrop={e=>{
        const [docId,index]=e.dataTransfer.getData('application/x-cool-heading').split(':')
        const origin=headings[Number(index)]
        if (docId!==writer.entry.id || !origin) return
        const result=moveSection(writer.content,origin,h)
        if(result!=null) writer.view?.replace(result)
      }}
      style={{paddingLeft:8+12*(h.level-1)}} onClick={()=>writer.view?.select({from:h.from,to:h.from})}>
      <span className="truncate">{h.title}</span>
    </button>)}
  </aside>
}
export function RichMarkdown({writer, mode, source, link}:{
  writer:Writer;mode:'ir'|'wysiwyg';source:()=>void;link:()=>void
}) {
  const host=useRef<HTMLDivElement>(null)
  const editor=useRef<Vditor|null>(null)
  const [ready,setReady]=useState(false)
  const [selected,setSelected]=useState('')
  const prefs=usePrefs()
  useLayoutEffect(()=>{
    const node=host.current!
    let disposed=false, initial=false
    let previous='', raw=writer.content
    let range={from:0,to:0}
    const sync=(value:string)=>{
      if (disposed || !initial || writer.doc.readOnly || writer.composing || value===previous) return
      const projected=project(raw,previous,value)
      if (projected===null || writer.protectedReason) {
        writer.protectedReason='无法将修改安全写回原文。可另存副本，或关闭标签保留恢复草稿。'
        writer.change(value); previous=value
      } else {
        writer.change(projected); previous=value; raw=projected
      }
    }
    const editorReady=()=>{
      if (disposed) { v.destroy(); return }
      previous=v.getValue()
      initial=true
      if(writer.doc.readOnly) v.disabled()
      setReady(true)
      writer.view={
        focus:()=>v.focus(),
        find:()=>{source();setTimeout(()=>writer.view?.find(),100)},
        select:r=>{writer.pendingRange=r;source()},
        getText:()=>({content:normalize(writer.content),...range}),
        replace:next=>{
          if (writer.doc.readOnly || writer.composing || writer.protectedReason) return false
          const replacement=project(raw,normalize(raw),normalize(next))
          if (replacement===null) return false
          raw=replacement
          v.setValue(normalize(raw))
          previous=v.getValue()
          writer.change(raw)
          return true
        },
      }
      if (writer.pendingRange) source()
      else v.focus()
    }
    const v=new Vditor(node,{
      cdn,lang:'zh_CN',mode,height:'100%',width:'100%',value:normalize(raw),cache:{enable:false},
      // The icon sprite is bundled above. Disable Vditor's inline script under CSP.
      icon:undefined,
      placeholder:'开始写作…',typewriterMode:prefs.typewriter,undoDelay:60,
      toolbar:['headings','bold','italic','strike','quote','list','ordered-list','check','link','upload','table','code','inline-code','undo','redo'],
      theme:document.documentElement.dataset.theme==='dark'?'dark':'classic',
      preview:{ markdown:{sanitize:true,autoSpace:false,fixTermTypo:false}, actions:[],
        theme:{current:'light',path:cdn+'/dist/css/content-theme'},hljs:{enable:true}},
      link:{isOpen:false}, image:{isPreview:false}, toolbarConfig:{pin:true},
      upload:{ accept:'image/png,image/jpeg,image/bmp,image/gif,image/webp',handler:async files=>{
        try {
          for (const file of files) {
            const text=await attachment(writer,file)
            if (!disposed) {v.insertMD(text);sync(v.getValue())}
          }
          return ''
        } catch { return '附件写入失败，正文未插入链接' }
      }},
      after:editorReady,input:sync,
      select:text=>{
        if (disposed || !initial) return
        const md=normalize(writer.content)
        const from=md.indexOf(text)
        if (from<0 || !text || md.lastIndexOf(text)!==from) {range={from:0,to:0};setSelected('');return}
        range={from,to:from+text.length};setSelected(text)
      },
    })
    editor.current=v
    const input=()=>queueMicrotask(()=>{if(initial && !disposed) sync(v.getValue())})
    const start=()=>writer.compose(true)
    const end=()=>{writer.compose(false);input()}
    node.addEventListener('input',input,true)
    node.addEventListener('compositionstart',start,true)
    node.addEventListener('compositionend',end,true)
    writer.syncView=()=>{ if (initial && !disposed) sync(v.getValue()) }
    return ()=>{
      disposed=true
      node.removeEventListener('input',input,true)
      node.removeEventListener('compositionstart',start,true)
      node.removeEventListener('compositionend',end,true)
      writer.syncView=undefined
      writer.view=undefined
      if (initial) v.destroy()
    }
  },[])
  return <section className={'rich-markdown'+(prefs.richBar?'':' hide-rich-bar')} style={{'--md-font':prefs.size+'px'} as React.CSSProperties}>
    {!ready && <div className="notice">正在加载本地编辑器…<button onClick={source}>切换到源码</button></div>}
    <div ref={host}/>
    {selected && prefs.bubble && <div className="selection-tools" onMouseDown={e=>e.preventDefault()}>
      <button onClick={()=>link()}>关联脑图</button>
      {!writer.doc.readOnly && <button onClick={()=>editor.current?.updateValue('**'+selected+'**')}>加粗</button>}
      <button onClick={()=>setSelected('')}>关闭</button>
    </div>}
  </section>
}
