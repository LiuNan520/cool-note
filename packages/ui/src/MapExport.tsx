import { useEffect, useMemo, useState } from 'react'
import { Position, getBezierPath, getSmoothStepPath, getStraightPath } from '@xyflow/react'
import type { Graph, GraphEdge, GraphNode } from '@cool-note/contracts'
import { treePositions } from '../../contracts/src/model'
import { floatingEnds, type Rect } from '../../features/src/geometry'
import './MapExport.css'

type Format='png'|'jpg'|'svg'|'pdf'
type Props={
  graph:Graph; name:string; save:(format:Format,base64:string)=>Promise<void>; print:()=>Promise<void>
  selected?:string[]; catalog?:{id:string;name:string}[]
}
type Visibility={
  icons:boolean; note:boolean; description:boolean; tags:boolean; documents:boolean; maps:boolean; dots:boolean
}
type PictureOptions=Partial<Visibility> & {
  background?:string; selected?:string[]; group?:string; viewport?:Rect
  names?:Map<string,string>; images?:Map<string,string>
}
const dots={todo:'#9ca3af',doing:'#ec4899',done:'#16a34a',blocked:'#f97316'}
const positions={top:Position.Top,bottom:Position.Bottom,left:Position.Left,right:Position.Right}
const hex=(value:string|undefined,fallback:string)=>value&&/^#[0-9a-f]{6}$/i.test(value)?value:fallback

// Only emit explicitly visible text. No source IDs, raw graph objects, links,
// hidden titles, comments, original image metadata, or external resources.
function label(value:string,max:number) {
  const clean=value.replace(/[\u0000-\u001f\u007f-\u009f\ufffe\uffff]/g,' ')
    .replace(/(?:file:\/\/|[A-Za-z]:[\\/]|~?\/(?:Users|Volumes|Applications|private|tmp|var|home|opt|etc|mnt|root)\/)[^\s]*/gi,'[路径]')
  let chars='',width=0
  for(const ch of clean){
    width+=ch.charCodeAt(0)<128?.58:1
    if(width>max){ chars+='…'; break }
    chars+=ch
  }
  return chars.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}
function card(n:GraphNode,point:{x:number;y:number},o:PictureOptions) {
  const width=n.width??208
  const {x,y}=point
  const rows:string[]=[]
  if(o.note && n.note)rows.push(n.note)
  if(o.description && n.description)rows.push(n.description)
  if(o.tags && n.tags.length) rows.push(n.tags.map(t=>'#'+t).join(' '))
  if(o.documents||o.maps){
    const related=new Set<string>()
    for(const link of n.links) {
      if(!(link.kind==='node'||link.kind==='map'?o.maps:o.documents)) continue
      const name=o.names?.get(link.docId)
      if(name)related.add(name)
    }
    if(related.size) rows.push(Array.from(related).join(' · '))
  }
  const shape=n.shape
  const height=shape==='circle'?width:48+rows.length*19+(shape==='oval'?18:0)
  const rect={x,y,width,height}
  const inset=shape==='circle'||shape==='oval'?width*.12:shape==='pill'?10:0
  const icon=n.iconId && o.icons
  const start=inset+(icon?53:31)
  const top=(height-rows.length*19)/2
  const fill=hex(n.color,'#ffffff')
  const radius=shape==='pill'?height/2:shape==='rect'?0:10
  const base=shape==='oval'||shape==='circle'
    ? '<ellipse cx="'+width/2+'" cy="'+height/2+'" rx="'+width/2+'" ry="'+height/2+'"/>'
    : shape==='diamond'?'<path d="M 11 0 H '+width+' L '+(width-11)+' '+height+' H 0 Z"/>'
    : shape==='text'?'':'<rect width="'+width+'" height="'+height+'" rx="'+radius+'"/>'
  const image=icon?o.images?.get(n.iconId!):undefined
  const decoration=image&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image)
    ? '<image href="'+image+'" x="'+(start-24)+'" y="'+(top-9)+'" width="18" height="18"/>'
    : icon?'<text x="'+(start-23)+'" y="'+(top+5)+'" font-size="15">'+(n.iconId!.length<=4?label(n.iconId!,2):'◆')+'</text>':''
  const stroke=hex(n.borderColor,'#d2d6de')
  const ink=parseInt(fill.slice(1,3),16)*.3+parseInt(fill.slice(3,5),16)*.59+parseInt(fill.slice(5),16)*.11
  const body='<g transform="translate('+x+' '+y+')" fill="'+hex(n.titleColor,ink<125?'#ffffff':'#1f2328')+'">'+
    '<g fill="'+fill+'" stroke="'+stroke+'">'+base+'</g>'+
    '<circle cx="'+(17+inset)+'" cy="'+top+'" r="4.6" stroke="'+dots[n.status]+'" fill="'+(n.status==='todo'?'none':dots[n.status])+'"/>'+
    decoration+'<text font-size="14" font-weight="600" x="'+start+'" y="'+(top+5)+'">'+
    label(n.name||'新卡片',(width-start-16-inset)/14)+'</text>'+
    rows.map((s,i)=>'<text x="'+start+'" y="'+(top+25+i*19)+'" font-size="12" opacity=".74">'+label(s,(width-start-14-inset)/12)+'</text>').join('')+'</g>'
  return {rect,body,n}
}
function connection(a:ReturnType<typeof card>,b:ReturnType<typeof card>,edge?:GraphEdge) {
  const {from,to,fromSide,toSide}=floatingEnds(a.rect,b.rect)
  const args={sourceX:from.x,sourceY:from.y,targetX:to.x,targetY:to.y,sourcePosition:positions[fromSide],targetPosition:positions[toSide]}
  const style=edge?edge.path:'smoothstep'
  const [d,x,y]=style==='line'?getStraightPath(args):style==='step'||style==='smoothstep'?
    getSmoothStepPath({...args,borderRadius:style==='step'?0:10}):getBezierPath(args)
  const active=edge && (edge.activity==='always'||edge.activity==='follow' && (a.n.status==='doing'||b.n.status==='doing'))
  const color=active?'#ec4899':hex(edge?.color,'#a3a8b0')
  let attrs=active||edge?.dashed?' stroke-dasharray="6 4"':''
  if(edge?.direction==='forward'||edge?.direction==='both')attrs+=' marker-end="url(#arrow)"'
  if(edge?.direction==='backward'||edge?.direction==='both')attrs+=' marker-start="url(#arrow)"'
  const title=edge?.label?'<text x="'+x+'" y="'+(y+4)+'" stroke="white" stroke-width="5" paint-order="stroke" text-anchor="middle" font-size="12" fill="#565b63">'+label(edge.label,20)+'</text>':''
  return '<path d="'+d+'" stroke="'+color+'" stroke-width="'+(edge?.weight??1.5)+'" fill="none"'+attrs+'/>'+title
}

export function mapPicture(graph:Graph,o:PictureOptions={}) {
  const tree=graph.mode==='tree'
  const coords=tree?(graph.treePositions??treePositions(graph)):undefined
  const selected=o.selected&&new Set(o.selected)
  const groupById=new Map(graph.groups?.map(g=>[g.id,g]))
  const index=new Map(graph.nodes.map(n=>[n.id,n]))
  const cards=new Map<string,ReturnType<typeof card>>()
  let left=Infinity, top=Infinity, right=-Infinity, bottom=-Infinity
  const v=o.viewport
  for(const n of graph.nodes) {
    if(selected&&!selected.has(n.id))continue
    let group=n.group,inside=!o.group
    while(group){
      if(group===o.group)inside=true
      group=groupById.get(group)?.parent
    }
    if(!inside)continue
    if(tree){
      let p=n.parentId,hidden=false
      while(p){
        const node=index.get(p)
        if(node?.folded){hidden=true;break}
        p=node?.parentId??null
      }
      if(hidden)continue
    }
    const item=card(n,coords?.[n.id]??n,o)
    const {x,y,width,height}=item.rect
    if(v && (x<v.x || y<v.y || x+width>v.x+v.width || y+height>v.y+v.height))continue
    cards.set(n.id,item)
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+width);bottom=Math.max(bottom,y+height)
  }
  const margin=48
  const width=v?Math.ceil(v.width):cards.size?Math.ceil(right-left+margin*2):1
  const height=v?Math.ceil(v.height):cards.size?Math.ceil(bottom-top+margin*2):1
  const x=v?.x??(cards.size?left-margin:0), y=v?.y??(cards.size?top-margin:0)
  const lines:string[]=[]
  function connect(start:string,end:string,edge?:GraphEdge) {
    const a=cards.get(start),b=cards.get(end)
    if(a&&b)lines.push(connection(a,b,edge))
  }
  if(tree)for(const {n} of cards.values())if(n.parentId)connect(n.parentId,n.id)
  for(const e of graph.edges)connect(e.a,e.b,e)
  const background='<rect width="100%" height="100%" fill="'+hex(o.background,'none')+'"/>'
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" font-family="PingFang SC, Helvetica Neue, sans-serif">'+
    '<defs><marker id="arrow" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto-start-reverse"><path d="M0 1L9 5L0 9Z" fill="#858e9e"/></marker>'+
    '<pattern id="grid" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="1" fill="#d8dce0"/></pattern></defs>'+
    background+(o.dots?'<rect width="100%" height="100%" fill="url(#grid)"/>':'')+
    '<g transform="translate('+(-x)+' '+(-y)+')">'+lines.join('')+Array.from(cards.values(),item=>item.body).join('')+'</g></svg>'
  return {width,height,svg,count:cards.size,lines:lines.length}
}

type Paper={size:'A4'|'A3'; landscape:boolean; margin:number; tile:boolean}
export function planPages({width,height}:{width:number;height:number},p:Paper) {
  const short=p.size==='A4'?210:297,long=p.size==='A4'?297:420
  const w=(p.landscape?long:short)-p.margin*2
  const h=(p.landscape?short:long)-p.margin*2
  const scale=p.tile?25.4/96:Math.min(w/width,h/height)
  const columns=Math.ceil(width*scale/w-1e-8)||1,rows=Math.ceil(height*scale/h-1e-8)||1
  const imageWidth=width*scale,imageHeight=height*scale
  return {columns,rows,w,h,imageWidth,imageHeight,
    left:(w*columns-imageWidth)/2,top:(h*rows-imageHeight)/2,total:columns*rows}
}
type Pages=ReturnType<typeof planPages>
async function printPages(url:string,p:Paper,plan:Pages,execute:()=>Promise<void>){
  const stage=document.createElement('div')
  stage.className='map-print-pages'
  const rule=document.createElement('style')
  rule.textContent='@media print { @page { size: '+p.size+(p.landscape?' landscape':' portrait')+'; margin:'+p.margin+'mm } }'
  stage.append(rule)
  const ready:Promise<void>[]=[]
  for(let i=0;i<plan.total;i++){
    const sheet=document.createElement('div')
    sheet.style.width=plan.w+'mm'
    sheet.style.height=(plan.h-.1)+'mm'
    const image=new Image()
    image.src=url
    image.style.width=plan.imageWidth+'mm'
    image.style.height=plan.imageHeight+'mm'
    image.style.left=(plan.left-(i%plan.columns)*plan.w)+'mm'
    image.style.top=(plan.top-Math.floor(i/plan.columns)*plan.h)+'mm'
    sheet.append(image)
    stage.append(sheet)
    ready.push(image.decode())
  }
  document.body.append(stage)
  try {
    await Promise.all(ready)
    await document.fonts.ready
    await execute()
  } finally {stage.remove()}
}
function toBase64(blob:Blob) {
  return new Promise<string>((resolve,reject)=>{
    const r=new FileReader()
    r.onload=()=>resolve(String(r.result).split(',')[1])
    r.onerror=()=>reject(new Error())
    r.readAsDataURL(blob)
  })
}
async function paint(url:string,width:number,height:number,type:string) {
  const img=new Image()
  img.src=url
  await img.decode()
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d')
  if(!ctx)throw new Error()
  ctx.drawImage(img,0,0,width,height)
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error()),type,.94))
  return toBase64(blob)
}
function currentViewport(graph:Graph):Rect|undefined {
  const canvas=document.querySelector('.map-canvas .react-flow')
  if(!canvas)return
  const layer=canvas.querySelector('.react-flow__viewport')
  if(!layer)return
  const transform=new DOMMatrixReadOnly(getComputedStyle(layer).transform)
  const {x,y,zoom}=transform.a>0?{x:transform.e,y:transform.f,zoom:transform.a}
    :(graph.mode==='tree'?graph.treeViewport:graph.viewport)??{x:0,y:0,zoom:1}
  return {x:-x/zoom,y:-y/zoom,width:canvas.clientWidth/zoom,height:canvas.clientHeight/zoom}
}
export function MapExport({graph,name,save,print,selected,catalog}:Props) {
  const [format,setFormat]=useState<Format>('png')
  const [range,setRange]=useState('all')
  const [zoom,multiply]=useState(2)
  const [clear,transparent]=useState(false)
  const [color,bg]=useState('#ffffff')
  const [visible,set]=useState<Visibility>({icons:false,note:false,description:false,tags:false,documents:false,maps:false,dots:false})
  const [paper,adjust]=useState<Paper>({size:'A4',landscape:true,margin:12,tile:false})
  const [busy,pending]=useState(false)
  const [error,report]=useState('')
  const [images,update]=useState<Map<string,string>>()
  const [failed,iconError]=useState(0)
  const viewport=useMemo(()=>currentViewport(graph),[graph])
  const names=useMemo(()=>new Map(catalog?.map(c=>[c.id,c.name])),[catalog])
  const pdf=format==='pdf', bitmap=format==='jpg'||format==='png'
  const alpha=format!=='jpg'&&!pdf&&clear
  useEffect(()=>{
    if(!visible.icons){update(undefined);return}
    let valid=true
    const result=new Map<string,string>()
    void (async()=>{
      let errors=0
      const ids=new Set(graph.nodes.map(n=>n.iconId).filter(Boolean))
      for(const id of ids){
        if(!valid)return
        const data=id&&graph.icons?.[id]
        if(!id||!data)continue
        if(!/^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-zA-Z0-9+/]+=*$/.test(data)){errors++;continue}
        try {
          // Re-encode visible pixels rather than embedding raw uploads.
          result.set(id,'data:image/png;base64,'+await paint(data,64,64,'image/png'))
        } catch { errors++ }
      }
      if(valid){update(result);iconError(errors)}
    })()
    return ()=>{valid=false}
  },[graph,visible.icons])
  const picture=useMemo(()=>mapPicture(graph,{
    ...visible,background:alpha?undefined:color,names,images,
    selected:range==='selected'?selected:undefined, viewport:range==='view'?viewport:undefined,
    group:range.startsWith('group:')?range.slice(6):undefined,
  }),[graph,visible,color,alpha,names,images,range,selected,viewport])
  const [preview,show]=useState('')
  useEffect(()=>{
    const url=URL.createObjectURL(new Blob([picture.svg],{type:'image/svg+xml;charset=utf-8'}))
    show(url)
    return ()=>URL.revokeObjectURL(url)
  },[picture])
  const pages=planPages(picture,paper)
  const width=picture.width*zoom,height=picture.height*zoom
  const blocked=!picture.count?'当前范围内没有可导出的节点。':
    bitmap&&(width>16384||height>16384||width*height>48e6)?'图片尺寸过大，请降低倍率、缩小范围或改用分割 PDF。':
    pdf&&pages.total>100?'页数超过 100 页，请选择单页适配或缩小范围。':
    visible.icons&&!images?'正在处理本地图标…':''
  async function output(system=false) {
    if(busy||blocked)return
    pending(true);report('')
    const source=new Blob([picture.svg],{type:'image/svg+xml;charset=utf-8'})
    const url=URL.createObjectURL(source)
    try {
      if(pdf)await printPages(url,paper,pages,system?print:()=>save('pdf',''))
      else {
        const content=bitmap?await paint(url,width,height,format==='jpg'?'image/jpeg':'image/png'):await toBase64(source)
        if(content.length>64*1024*1024){report('文件过大，请缩小范围或降低倍率。');return}
        await save(format,content)
      }
    } catch { report('输出未完成，请检查文件权限或缩小导出范围。') }
    finally { URL.revokeObjectURL(url);pending(false) }
  }
  function check(key:keyof Visibility,title:string){
    return <label>{title}<input type="checkbox" checked={visible[key]} onChange={e=>set({...visible,[key]:e.target.checked})}/></label>
  }
  return <section className="map-export" data-testid="map-export">
    <div className="map-sample">
      <small className="truncate">{name}　·　{picture.count} 个节点，{picture.lines} 条连接</small>
      <div className={'map-preview'+(alpha?' alpha':'')}>
        {preview && !!picture.count && (pdf?<div className="map-pages" style={{
          aspectRatio:(pages.w*pages.columns)/(pages.h*pages.rows),
          width:'min(100%, '+(pages.w*pages.columns/(pages.h*pages.rows)*268)+'px)',
          gridTemplateColumns:'repeat('+Math.min(100,pages.columns)+',1fr)'}}>
          <img alt="打印预览" src={preview} style={{width:100*pages.imageWidth/(pages.w*pages.columns)+'%'}}/>
          {pages.total<=100 && Array.from({length:pages.total},(_,i)=><small key={i}>{i+1}</small>)}
        </div>:<img src={preview} alt="脑图导出预览"/>)}
      </div>
      <small>{pdf?pages.total+' 页 · 虚线表示分割边界':bitmap?width+' × '+height+' px':'矢量图 · '+picture.width+' × '+picture.height}</small>
      <small>仅导出预览中的字段，不附带笔记正文或链接。请检查图中可见的私人信息。</small>
      {range==='view'&&<small>仅包含完全位于视口内的节点。</small>}
      {visible.icons&&!!failed&&<small>有 {failed} 个图标无法读取，已用占位符替代。</small>}
    </div>
    <fieldset className="map-options" disabled={busy}>
      <label>格式<select data-testid="map-format" value={format} onChange={e=>setFormat(e.target.value as Format)}>
        <option value="png">PNG</option><option value="jpg">JPG</option><option value="svg">SVG</option><option value="pdf">PDF 与打印</option>
      </select></label>
      <label>范围<select value={range} onChange={e=>setRange(e.target.value)}>
        <option value="all">整张脑图</option>
        {viewport&&<option value="view">当前视口</option>}
        {!!selected?.length&&<option value="selected">选中节点</option>}
        {graph.groups?.map(g=><option key={g.id} value={'group:'+g.id}>{g.name}</option>)}
      </select></label>
      {bitmap && <div className="map-resolution">{[1,2,3,4].map(n=><button type="button" key={n} aria-pressed={n===zoom} onClick={()=>multiply(n)}>{n}×</button>)}</div>}
      {pdf&&<>
        <label>纸张<select value={paper.size} onChange={e=>adjust({...paper,size:e.target.value as Paper['size']})}><option>A4</option><option>A3</option></select></label>
        <label>方向<select value={paper.landscape?'wide':'tall'} onChange={e=>adjust({...paper,landscape:e.target.value==='wide'})}><option value="wide">横向</option><option value="tall">纵向</option></select></label>
        <label>页边距<select value={paper.margin} onChange={e=>adjust({...paper,margin:Number(e.target.value)})}>{[5,12,20].map(m=><option value={m} key={m}>{m} mm</option>)}</select></label>
        <label>缩放<select value={paper.tile?'tile':'fit'} onChange={e=>adjust({...paper,tile:e.target.value==='tile'})}><option value="fit">单页适配</option><option value="tile">分割为多页</option></select></label>
      </>}
      {!pdf&&format!=='jpg'&&<label>透明背景<input type="checkbox" checked={alpha} onChange={e=>transparent(e.target.checked)}/></label>}
      {!alpha&&<label>背景颜色<input type="color" value={color} onChange={e=>bg(e.target.value)}/></label>}
      {check('dots','显示点阵')}{check('icons','包含图标')}{check('note','包含节点简介')}{check('description','包含描述摘要')}{check('tags','包含标签')}
      {!!catalog&&<>{check('documents','关联笔记名称')}{check('maps','引用脑图名称')}</>}
    </fieldset>
    <div className="map-output row">
      <span className="grow error" role="status">{blocked||error}</span>
      {pdf&&<button type="button" className="secondary" disabled={!!blocked||busy} onClick={()=>void output(true)}>系统打印…</button>}
      <button type="button" className="primary" data-testid="export-map" disabled={!!blocked||busy} onClick={()=>void output()}>{busy?'正在处理…':'导出 '+format.toUpperCase()}</button>
    </div>
  </section>
}
