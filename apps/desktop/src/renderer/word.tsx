import { useLayoutEffect, useRef, useState } from 'react'
import { Bold, Italic, Underline, List, ListOrdered, Undo2, Redo2, ZoomIn, ZoomOut } from 'lucide-react'
import { DOCX, SuperDoc } from 'superdoc'
import 'superdoc/style.css'
import type { Writer } from './writer'
import { usePrefs } from './settings'
import { Tool } from '../../../../packages/ui/src/controls'
import { call } from './bridge'

const pointSizes = [['初号',42],['小初',36],['一号',26],['小一',24],['二号',22],['小二',18],
  ['三号',16],['小三',15],['四号',14],['小四',12],['五号',10.5],['小五',9],['六号',7.5],['小六',6.5]] as const
const buttons = [
  ['undo','撤销',Undo2],['redo','重做',Redo2],['bold','加粗',Bold],['italic','斜体',Italic],
  ['underline','下划线',Underline],['bullet-list','项目符号',List],['numbered-list','编号',ListOrdered],
] as const
const strings={
  'toolbar.bold':'加粗', 'toolbar.italic':'斜体','toolbar.underline':'下划线','toolbar.fontSize':'字号',
  'toolbar.fontFamily':'字体','toolbar.undo':'撤销','toolbar.redo':'重做','toolbar.zoom':'缩放',
  'toolbar.search':'查找','toolbar.strikethrough':'删除线','toolbar.image':'图片','toolbar.table':'表格',
  'toolbar.link':'链接','toolbar.comment':'批注','toolbar.highlight':'高亮','toolbar.textColor':'文字颜色',
}
function documentFile(base64:string,name:string) {
  const binary=atob(base64)
  const bytes=new Uint8Array(binary.length)
  for (let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i)
  return new File([bytes],name,{type:DOCX})
}
function asBase64(blob:Blob) {
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject({code:'INVALID_FORMAT'})
    reader.readAsDataURL(blob)
  })
}
export default function Word({writer}:{writer:Writer}) {
  const host=useRef<HTMLDivElement>(null)
  const toolbar=useRef<HTMLDivElement>(null)
  const current=useRef<SuperDoc|null>(null)
  const {wordFull,patch}=usePrefs()
  const [layout,chooseLayout]=useState<'print'|'web'>('print')
  const [error,setError]=useState('')
  const [ready,setReady]=useState(false)
  const [pages,count]=useState(0)
  const [points,size]=useState('10.5')
  const [zoom,setZoom]=useState(100)
  const [review,track]=useState(false)
  const [find,search]=useState(false)
  const [query,setQuery]=useState('')
  useLayoutEffect(()=>{
    let disposed=false
    setReady(false);setError('')
    const release:(()=>void)[]=[]
    const notify=()=>{ if (!disposed) setError('此文档无法完整显示。可在访达中定位原件，使用 Microsoft Word 检查。') }
    const source=writer.content
    let sd:SuperDoc
    try {
      sd=new SuperDoc({
        selector:host.current!, document:documentFile(source,writer.entry.name),
        documentMode:writer.doc.readOnly?'viewing':review?'suggesting':'editing',
        allowSelectionInViewMode:true,
        telemetry:{enabled:false}, locale:'zh-CN', translations:{'zh-CN':strings},
        ui:{toolbar:{container:toolbar.current!,responsiveTo:'container'}},
        viewOptions:{layout},measurementUnit:'cm',
        appearance:document.documentElement.dataset.theme==='dark'?'dark':'light',
        user:{name:'本机用户',email:'local@cool-note.invalid'}, isDev:false,
        onContentError:notify,
        onException:notify,
        onPaginationUpdate:event=>{if(!disposed) count(event.totalPages)},
        onReady:({superdoc})=>{
          if (disposed) return
          current.current=superdoc
          superdoc.setZoomMode('fit-width')
          setZoom(Math.round(superdoc.getZoom()))
          release.push(superdoc.ui.document.onChange(()=>{
            if (disposed || writer.doc.readOnly) return
            writer.changedBinary(async()=>{
              const blob=await superdoc.export({exportType:['docx'],commentsType:'external',triggerDownload:false,isFinalDoc:false})
              if (!blob?.size) throw {code:'INVALID_FORMAT'}
              return asBase64(blob)
            })
          }))
          release.push(superdoc.ui.commands.get('font-size').observe(state=>{
            if (typeof state.value==='number' || typeof state.value==='string') {
              const value=parseFloat(String(state.value))
              if(Number.isFinite(value)) size(String(value))
            }
          }))
          writer.view={
            focus:()=>superdoc.activeEditor?.focus?.(),find:()=>search(true),getText:()=>null,select:()=>{},replace:()=>false,
          }
          setReady(true)
        },
      })
    } catch {notify();return}
    return ()=>{
      disposed=true
      release.forEach(stop=>stop())
      current.current=null
      writer.view=undefined
      sd.destroy()
    }
  },[layout,writer])
  async function command(name:string,value?:number) {
    const sd=current.current
    if(!sd || writer.doc.readOnly) return
    try {
      const result=await sd.ui.commands.executeAsync(name,value)
      if (!result || typeof result==='object' && 'ok' in result && !result.ok) throw new Error()
      setError('')
    } catch {setError('当前位置无法执行此命令，请先在正文中定位或选中文字。')}
  }
  async function toggleView() {
    if (writer.composing || !await writer.capture()) return
    chooseLayout(layout==='print'?'web':'print')
  }
  function scale(n:number) {
    const value=Math.min(300,Math.max(25,zoom+n))
    current.current?.setZoom(value); setZoom(value)
  }
  return <section className="word" data-testid="word-editor"
    onCompositionStartCapture={()=>writer.compose(true)} onCompositionEndCapture={()=>writer.compose(false)}>
    <div className="word-actions">
      {!wordFull && !writer.doc.readOnly && buttons.map(([name,label,Icon])=><Tool key={name} label={label} disabled={!ready}
        onMouseDown={e=>e.preventDefault()} onClick={()=>void command(name)}><Icon/></Tool>)}
      {!writer.doc.readOnly && <>
        <select aria-label="中文字号" disabled={!ready} value={points} onChange={e=>{size(e.target.value);void command('font-size',Number(e.target.value))}}>
          {!pointSizes.some(([,n])=>String(n)===points) && <option>{points}</option>}
          {pointSizes.map(([label,n])=><option key={n} value={n}>{label} · {n} 磅</option>)}
        </select>
        <input aria-label="字号磅值" type="number" min={1} max={1638} step=".5" value={points} onChange={e=>size(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter' && e.currentTarget.validity.valid && points) void command('font-size',Number(points))}}/>
        <button aria-pressed={review} disabled={!ready} onClick={()=>{current.current?.setDocumentMode(review?'editing':'suggesting');track(!review)}}>修订</button>
        <button data-testid="word-toolbar" onClick={()=>patch({wordFull:!wordFull})}>{wordFull?'极简工具栏':'完整工具栏'}</button>
      </>}
      <span className="grow"/>
      <button data-testid="word-layout" disabled={!ready} onClick={toggleView}>{layout==='print'?'连续视图':'分页视图'}</button>
      {layout==='print' && pages>0 && <small>{pages} 页</small>}
      <Tool label="缩小" onClick={()=>scale(-10)}><ZoomOut/></Tool><small>{zoom}%</small><Tool label="放大" onClick={()=>scale(10)}><ZoomIn/></Tool>
    </div>
    <div ref={toolbar} hidden={!wordFull || writer.doc.readOnly} className="word-native-tools"/>
    {find && <div className="notice"><input autoFocus type="search" placeholder="查找文档" value={query}
      onChange={e=>{setQuery(e.target.value);current.current?.ui.search.find(e.target.value)}}/>
      <button onClick={()=>current.current?.ui.search.previous()}>上一处</button>
      <button onClick={()=>current.current?.ui.search.next()}>下一处</button>
      <button onClick={()=>{search(false);current.current?.ui.search.close()}}>关闭</button></div>}
    {!ready && !error && <p className="notice">正在加载本地 Word 编辑器…</p>}
    {error && <div role="alert" className="notice error">{error}
      <button onClick={()=>void call(window.coolNote.system.reveal,{sessionId:writer.sessionId,id:writer.entry.id}).catch(()=>setError('无法在访达中定位原件。'))}>在访达中显示</button>
      <button onClick={()=>setError('')}>关闭提示</button></div>}
    <div className="word-host" ref={host}/>
  </section>
}
