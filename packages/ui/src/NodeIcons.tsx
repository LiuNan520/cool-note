import { useRef,useState } from 'react'
import type { Graph } from '@cool-note/contracts'
import { AlarmClock,Atom,Bell,Book,BookOpen,Boxes,Brain,Briefcase,Calendar,ChartColumn,Check,Cloud,CodeXml,Cpu,
  Database,File as FileIcon,FileCode,FileText,Folder,GitBranch,Globe,GraduationCap,Heart,Image,KeyRound,Languages,
  Layers,Leaf,Library,Lightbulb,List,Lock,Mail,MessageCircle,Microscope,Monitor,Network,NotebookPen,
  Palette,PenLine,Presentation,Rocket,Ruler,Search,Settings,SlidersHorizontal,Sparkles,Star,Telescope,
  Terminal,Trash2,Upload,WandSparkles,Workflow,type LucideIcon } from 'lucide-react'
import { Dialog,Tool } from './controls'

type Props={graph:Graph;nodeId:string;selected:string[];change:(graph:Graph)=>void;vaultId?:string}
type Item={id:string;name:string;category:string;glyph?:LucideIcon;color?:string;image?:string}
type History={recent:string[];stars:string[];names:Record<string,string>;defaultId?:string}
const palette=['#396ace','#da8f22','#7b60cb','#228669','#d45791']
const categories:Record<string, [string,LucideIcon][]>={
  通用:[['图层',Layers],['设置',Settings],['锁',Lock],['铃铛',Bell],['闹钟',AlarmClock],['叶子',Leaf],['星星',Star],['爱心',Heart],['灯泡',Lightbulb],['火箭',Rocket],['钥匙',KeyRound],['颜色',Palette]],
  文档:[['文件夹',Folder],['正文',FileText],['文件',FileIcon],['书籍',Book],['列表',List],['图片',Image],['笔记',NotebookPen],['演示文稿',Presentation]],
  学习:[['观察',Telescope],['显微镜',Microscope],['原子',Atom],['翻译',Languages],['阅读',BookOpen],['书架',Library],['毕业帽',GraduationCap],['尺子',Ruler]],
  开发:[['终端',Terminal],['代码',CodeXml],['分支',GitBranch],['源文件',FileCode],['数据库',Database],['组件',Boxes],['电脑',Monitor],['芯片',Cpu],['网络',Globe],['云',Cloud],['流程',Workflow],['关系图',Network]],
  办公:[['铅笔',PenLine],['公文包',Briefcase],['邮件',Mail],['日历',Calendar],['完成',Check],['调整',SlidersHorizontal],['会话',MessageCircle],['数据图表',ChartColumn]],
  AI:[['Claude Code',Sparkles],['Codex',CodeXml],['Antigravity',Rocket],['DeepSeek',Brain],['WorkBuddy',WandSparkles]],
}
const builtins:Item[]=Object.entries(categories).flatMap(([category,values])=>values.map(([name,glyph],i)=>({
  id:category==='AI'?name.toLowerCase().replaceAll(' ','-'):'cn-'+Array.from(name,ch=>ch.codePointAt(0)!.toString(16)).join('-'),category,name,glyph,color:palette[i%palette.length],
})))
const builtinById=new Map(builtins.map(i=>[i.id,i]))
const emoji='😀 💡 📚 📝 🗂️ 📅 🎯 🧭 📎 🧩 💻 🔎 🧪 🔥 🌱 ✅ ⚡️ 🏷️ 🧠 🚀 🔔 🪄 🌎 ⚙️'.split(' ')
export function NodeIcon({id,image}:{id?:string;image?:string}){
  if(id==='cn-empty')return null
  if(image&&/^data:image\/(?:png|jpeg|webp|svg\+xml);base64,/.test(image))return <img className="card-icon" alt="" src={image}/>
  const item=id?builtinById.get(id):undefined
  if(item?.glyph)return <item.glyph color={item.color} aria-label={item.name} style={{width:20,height:20}}/>
  if(id&&id.length<=18)return <span style={{fontSize:17,lineHeight:1}}>{id}</span>
  return <Layers size={18}/>
}

export function imageType(bytes:Uint8Array) {
  const head=Array.from(bytes.subarray(0,12),b=>b.toString(16).padStart(2,'0')).join('')
  if(head.startsWith('89504e470d0a1a0a'))return 'image/png'
  if(head.startsWith('ffd8ff'))return 'image/jpeg'
  if(head.startsWith('52494646')&&head.endsWith('57454250'))return 'image/webp'
  const svg=new TextDecoder().decode(bytes)
  if(!/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg)) throw new Error('请使用 PNG、JPG、WebP 或 SVG')
  if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|<(?:[\w-]+:)?(?:foreignObject|script|image|animate\w*|style|set|iframe|embed|audio|video)\b|\bon\w+\s*=|\bhref\s*=\s*["'](?!#)|url\s*\(\s*(?!#)|@import/i.test(svg))throw new Error('SVG 含外部引用或动态内容')
  return 'image/svg+xml'
}
async function raster(file:File) {
  if(file.size>1024*1024)throw new Error('超过 1 MB')
  const bytes=new Uint8Array(await file.arrayBuffer())
  const type=imageType(bytes)
  const url=URL.createObjectURL(new Blob([bytes],{type}))
  try {
    const img=new window.Image()
    img.src=url
    await img.decode()
    const w=img.naturalWidth,h=img.naturalHeight
    if(!w||!h||w*h>25e6)throw new Error('图像尺寸不支持')
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=96
    const ctx=canvas.getContext('2d')
    if(!ctx)throw new Error('无法读取图像')
    const scale=96/Math.max(w,h)
    ctx.drawImage(img,(96-w*scale)/2,(96-h*scale)/2,w*scale,h*scale)
    const image=canvas.toDataURL('image/png')
    const png=Uint8Array.from(atob(image.split(',')[1]),c=>c.charCodeAt(0))
    const hash=await crypto.subtle.digest('SHA-256',png)
    const id=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
    return {image,id}
  }finally{URL.revokeObjectURL(url)}
}

export function assignIcon(graph:Graph,ids:string[],iconId?:string):Graph {
  const chosen=new Set(ids)
  return {...graph,nodes:graph.nodes.map(n=>!chosen.has(n.id)||n.lock==='all'?n:{...n,iconId})}
}
export function removeIcon(graph:Graph,id:string):Graph {
  if(!Object.hasOwn(graph.icons??{},id)||builtinById.has(id))return graph
  const affected=graph.nodes.filter(n=>n.iconId===id)
  if(affected.some(n=>n.lock==='all'))throw new Error('图标被锁定的节点使用，请先解锁。')
  const icons={...graph.icons}
  delete icons[id]
  return {...assignIcon(graph,affected.map(n=>n.id)),icons}
}
function history(key:string):History{
  try{
    const v=JSON.parse(localStorage.getItem(key)??'{}')
    if(Array.isArray(v.recent)&&Array.isArray(v.stars)&&v.names&&typeof v.names==='object')return v
  }catch{/* preferences are optional */}
  return {recent:[],stars:[],names:{}}
}
const preferenceKey=(g:Graph,vaultId?:string)=>'cool-note.icons.'+(vaultId||g.nodes[0]?.id||'')
export function defaultIcon(graph:Graph,vaultId?:string){
  const id=history(preferenceKey(graph,vaultId)).defaultId
  return id&&(id==='cn-empty'||builtinById.has(id)||Object.hasOwn(graph.icons??{},id))?id:undefined
}
export function NodeIcons(props:Props){
  const [open,toggle]=useState(false)
  const node=props.graph.nodes.find(n=>n.id===props.nodeId)
  if(!node)return null
  return <>
    <button type="button" data-testid="node-icons" disabled={node.lock==='all'} onClick={()=>toggle(true)}>
      <NodeIcon id={node.iconId} image={props.graph.icons?.[node.iconId??'']}/>选择图标
    </button>
    {open&&<Picker key={node.id} {...props} close={()=>toggle(false)}/>}
  </>
}
function Picker({graph,nodeId,selected,change,close,vaultId}:Props&{close:()=>void}){
  const node=graph.nodes.find(n=>n.id===nodeId)!
  const key=preferenceKey(graph,vaultId)
  const [prefs,setPrefs]=useState(()=>history(key))
  const emojiId=(e:string)=>'emoji-'+Array.from(e,ch=>ch.codePointAt(0)!.toString(16)).join('-')
  const [chosen,choose]=useState(()=>node.iconId?.startsWith('emoji-')?prefs.names[node.iconId]??'':node.iconId||'')
  const [tab,category]=useState('全部')
  const [query,search]=useState('')
  const [custom,edit]=useState('')
  const [asDefault,makeDefault]=useState(false)
  const [busy,working]=useState(false)
  const [errors,report]=useState<string[]>([])
  const [deleting,confirm]=useState('')
  const [uploads,stage]=useState<Record<string,string>>({})
  const [removed,remove]=useState<string[]>([])
  const file=useRef<HTMLInputElement>(null)
  const gallery=useRef<HTMLDivElement>(null)
  const allImages={...graph.icons,...uploads}
  const icons:Item[]=[...builtins]
  for(const [id,image] of Object.entries(allImages)){
    if(removed.includes(id)||builtinById.has(id)||id.startsWith('emoji-')||id==='cn-empty')continue
    icons.push({id,name:prefs.names[id]||'自定义 '+id.slice(0,6),image,category:'自定义'})
  }
  for(const id of new Set([...emoji,...prefs.recent,...prefs.stars,chosen])){
    if(id&&id!=='cn-empty'&&id.length<=18&&!icons.some(i=>i.id===id)&&!removed.includes(id))icons.push({id,name:id,category:'Emoji'})
  }
  const active=icons.find(i=>i.id===chosen)
  const fav=prefs.stars.includes(chosen)
  const count=graph.nodes.filter(n=>n.iconId===deleting).length
  const rows=icons.filter(i=>(tab==='全部'||i.category===tab||tab==='收藏'&&prefs.stars.includes(i.id)||tab==='最近'&&prefs.recent.includes(i.id))&&
    (i.name+' '+i.category).toLowerCase().includes(query.trim().toLowerCase()))
  if(tab==='最近')rows.sort((a,b)=>prefs.recent.indexOf(a.id)-prefs.recent.indexOf(b.id))
  const ids=selected.includes(nodeId)?selected:[nodeId]
  function pick(id:string){choose(id);confirm('');edit('')}
  async function upload(files:File[]){
    if(!files.length||busy)return
    working(true)
    const messages:string[]=[],names={...prefs.names},pending={...uploads},reuse=new Set<string>()
    let last=''
    for(const source of files){
      try{
        const {image,id}=await raster(source)
        if(!pending[id]&&!graph.icons?.[id]) {
          pending[id]=image
          names[id]=source.name.replace(/\.[^.]+$/,'').slice(0,64)
        }
        reuse.add(id)
        last=id
      }catch(e){messages.push(source.name+' · '+(e instanceof Error?e.message:'无法读取'))}
    }
    if(last){
      remove(removed.filter(id=>!reuse.has(id)))
      stage(pending);setPrefs({...prefs,names});pick(last);category('自定义');search('')
    }
    report(messages);working(false)
  }
  async function apply(){
    if(busy)return
    working(true)
    try {
      let next=graph
      for(const id of removed)next=removeIcon(next,id)
      const images={...next.icons,...uploads}
      for(const id of removed)delete images[id]
      if(chosen.startsWith('cn-')&&builtinById.has(chosen)&&!images[chosen]){
        const svg=gallery.current?.querySelector('.icon-sample svg')
        if(!svg)throw new Error('请先从列表选择要应用的图标。')
        const {image}=await raster(new File([new XMLSerializer().serializeToString(svg)],'icon.svg'))
        images[chosen]=image
      }
      if(chosen==='cn-empty'){
        const blank=document.createElement('canvas')
        blank.width=blank.height=1
        images[chosen]=blank.toDataURL('image/png')
      }
      let target=chosen
      const names={...prefs.names}
      if(active?.category==='Emoji'&&/^\p{Extended_Pictographic}/u.test(chosen)){
        target=emojiId(chosen)
        const canvas=document.createElement('canvas')
        canvas.width=canvas.height=96
        const ctx=canvas.getContext('2d')
        if(!ctx)throw new Error('无法保存系统表情')
        ctx.font='72px system-ui'
        ctx.textAlign='center';ctx.textBaseline='middle'
        ctx.fillText(chosen,48,50)
        images[target]=canvas.toDataURL('image/png')
        names[target]=chosen
      }
      next=assignIcon({...next,icons:images},ids,target||undefined)
      if(new Blob([JSON.stringify(next)]).size>32*1024*1024)throw new Error('已超过脑图容量，减少上传数量后重试。')
      change(next)
      const recent=[chosen,...prefs.recent.filter(i=>i!==chosen)].filter(i=>i&&i!=='cn-empty'&&!removed.includes(i)).slice(0,40)
      const defaultId=asDefault?target:removed.includes(prefs.defaultId||'')?undefined:prefs.defaultId
      for(const id of removed)delete names[id]
      try{localStorage.setItem(key,JSON.stringify({...prefs,recent,names,defaultId,stars:prefs.stars.filter(i=>!removed.includes(i))}))}catch{/* local quota does not block the graph */}
      close()
    }catch(e){report([e instanceof Error?e.message:'无法更新图标']);working(false)}
  }
  return <Dialog className="node-icons" title="选择节点图标" close={busy?undefined:close}>
    <div className="fields" onKeyDown={e=>e.stopPropagation()} onDragOver={e=>e.preventDefault()}
      onDrop={e=>{e.preventDefault();e.stopPropagation();void upload([...e.dataTransfer.files])}}>
      <small>用于{ids.length>1?'选中的 '+ids.length+' 个节点':'「'+node.name+'」'}，已锁定内容的节点将跳过。</small>
      <div className="row"><Search/><input className="grow" type="search" disabled={busy} aria-label="搜索图标" value={query} onChange={e=>search(e.target.value)} placeholder="搜索图标"/>
        <input hidden type="file" multiple ref={file} accept="image/png,image/jpeg,image/webp,image/svg+xml" data-testid="icon-file"
          onChange={e=>{void upload(Array.from(e.target.files??[]));e.target.value=''}}/>
        <button type="button" className="secondary" disabled={busy} onClick={()=>file.current?.click()}><Upload/>上传</button>
      </div>
      <div className="icon-tabs">{['全部','最近','收藏',...Object.keys(categories),'Emoji','自定义'].map(t=>
        <button type="button" key={t} disabled={busy} aria-pressed={tab===t} onClick={()=>{category(t);search('')}}>{t}</button>)}</div>
      <div className="icon-gallery">
        {rows.map(i=><button type="button" key={i.id} title={i.name} aria-label={i.name} disabled={busy}
          aria-pressed={chosen===i.id} onClick={()=>pick(i.id)}><NodeIcon id={i.id} image={i.image}/></button>)}
        {!rows.length&&<small>此分类暂无匹配图标。</small>}
      </div>
      {tab==='Emoji'&&<div className="row">
        <input type="text" aria-label="系统表情" placeholder="输入系统表情　⌃⌘空格" className="grow" value={custom} maxLength={18} onChange={e=>edit(e.target.value)}/>
        <button disabled={busy||!/^\p{Extended_Pictographic}/u.test(custom)||Array.from(new Intl.Segmenter().segment(custom)).length!==1} onClick={()=>pick(custom)}>选用表情</button>
      </div>}
      {active&&<div className="row" ref={gallery}>
        <span className="icon-sample"><NodeIcon id={active.id} image={active.image}/></span>
        {active.image?<input className="grow" aria-label="图标名称" value={active.name} maxLength={64} disabled={busy}
          onChange={e=>setPrefs({...prefs,names:{...prefs.names,[chosen]:e.target.value}})}/>:<span className="grow truncate">{active.name}</span>}
        <Tool label={fav?'取消收藏图标':'收藏图标'} disabled={busy} onClick={()=>setPrefs({...prefs,stars:fav?prefs.stars.filter(i=>i!==chosen):[...prefs.stars,chosen]})}>
          <Star fill={fav?'#e5ad2a':'none'}/></Tool>
        {active.image&&<Tool label="删除上传图标" disabled={busy} onClick={()=>confirm(chosen)}><Trash2/></Tool>}
      </div>}
      {deleting&&<div className="row"><span className="grow">应用后，{count} 个引用节点将恢复默认图标。</span>
        <button onClick={()=>confirm('')}>取消删除</button>
        <button disabled={busy} className="danger" onClick={()=>{remove([...removed,deleting]);pick(node.iconId===deleting?'':node.iconId||'')}}>确认删除</button></div>}
      <div className="row">
        <input type="checkbox" id="default-icon" style={{width:16,height:16}} checked={asDefault} onChange={e=>makeDefault(e.target.checked)}/>
        <label htmlFor="default-icon">设为新节点默认图标</label>
        <span className="grow"/>
        <button disabled={busy} aria-pressed={chosen==='cn-empty'} onClick={()=>pick('cn-empty')}>不显示图标</button>
      </div>
      <small>可批量拖入 PNG、JPG、WebP 或 SVG，每份不超过 1 MB。应用后将本地图标保存到这张脑图。</small>
      {errors.length>0&&<div role="alert" className="error">{errors.map((m,i)=><div key={i}>{m}</div>)}</div>}
    </div>
    <footer><button disabled={busy} onClick={()=>pick('')}>恢复默认图标</button><span className="grow"/>
      <button disabled={busy} onClick={close}>取消</button>
      <button className="primary" disabled={busy||!!deleting} data-testid="apply-icon" onClick={()=>void apply()}>{busy?'处理中…':'应用图标'}</button></footer>
  </Dialog>
}
