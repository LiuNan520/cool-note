import {useState} from 'react'
import {type DataOf} from '@cool-note/contracts'
import {uid} from '../../contracts/src/model'
import {MapExport} from '../../ui/src/MapExport'
import {invoke,type BoardState} from './controller'
import type {LibraryProps} from './Library'

type Props=Pick<LibraryProps,'sessionId'|'run'|'open'|'notify'|'catalog'|'show'>&{board?:BoardState;parentId:string;selected?:string[]}
export function Exchange({sessionId,run,open,notify,board,catalog,parentId,selected,show}:Props){
  const [preview,set]=useState<DataOf<'transfer.import'>>()
  const [tab,switchTo]=useState(board?'picture':'import')
  const {transfer,library}=window.coolNote
  const name=board?.entry.name??'我的脑图'
  const save=async(format:'svg'|'png'|'jpg'|'json'|'md'|'txt'|'xmind'|'pdf',data:string)=>{
    await invoke(transfer.export,{sessionId,opId:uid(),name,format,data})
    notify('导出成功 · '+format.toUpperCase())
  }
  return <>
    <div className="row">
      <button aria-pressed={tab==='import'} onClick={()=>switchTo('import')}>导入脑图</button>
      {board&&<><button aria-pressed={tab==='picture'} onClick={()=>switchTo('picture')}>图片与打印</button>
        <button aria-pressed={tab==='model'} onClick={()=>switchTo('model')}>结构与大纲</button></>}
      <button onClick={()=>show('backup')}>备份整库</button>
    </div>
    {tab==='import'&&<>
      <p>读取 Cool Note、Session Connect 的 JSON 和 XMind 文件。预览不会修改当前笔记库，确认后以新名称导入。</p>
      <button className="secondary" onClick={()=>run(async()=>{set(undefined);set(await invoke(transfer.import,{sessionId}))})}>选择导入文件</button>
      {preview&&<>
        <strong>{preview.name} · {preview.maps.length} 张脑图</strong>
        <div className="result-list">{preview.maps.map(({name,graph},i)=><p key={i}>{name} · {graph.nodes.length} 个节点 · {graph.edges.length} 条连线</p>)}</div>
        <p>为避免指向同名笔记，导入时移除原库引用和同步配置。{preview.warnings.join(' ')}</p>
        <button className="primary" onClick={()=>run(async()=>{
          const {entries}=await invoke(library.import,{sessionId,parentId,maps:preview.maps,opId:uid()})
          set(undefined);await open(entries[0]);notify('已导入 '+entries.length+' 张脑图。')
        })}>确认导入</button>
      </>}
      {!board&&<p>打开脑图后，可在画布上方导出图片、PDF、JSON、XMind 或大纲。</p>}
    </>}
    {board&&tab==='picture'&&<MapExport graph={board.graph} name={name} catalog={catalog.items} selected={selected} save={save}
      print={async()=>{await invoke(transfer.print,{sessionId})}}/>}
    {board&&tab==='model'&&<>
      <p>JSON 保留画布结构。XMind 和文本大纲按节点层级导出，部分连线、样式及应用内关联不兼容。</p>
      <div className="map-grid">{(['json','xmind','md','txt'] as const).map(format=>
        <button key={format} data-testid={'export-'+format} onClick={()=>run(async()=>{
          const {data}=await invoke(transfer.encode,{sessionId,format,maps:[{name,graph:board.graph}]})
          await save(format,data)
        })}>导出 {format.toUpperCase()}</button>)}</div>
    </>}
  </>
}
