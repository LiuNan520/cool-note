import { useMemo, useRef, useState } from 'react'
import { Dialog } from '../../../../packages/ui/src/controls'
import { grid, tableBlocks, parseOffice, serialize, resize, merge, split, contains, complex, type Grid } from '../../../../packages/editors/src/table'

export type TableRequest={content:string;from:number;to:number;append:boolean;table?:number;paste?:{text:string;html:string}}

function pasted({text,html}:NonNullable<TableRequest['paste']>){
  try{
    if(/<table[\s>]/i.test(html))return parseOffice(html)
    if(/(^|\t)"[^"]*[\n\t]/.test(text))return null
    const rows=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(row=>row.split('\t'))
    if(rows.some(row=>row.length!==rows[0].length))return null
    return grid(rows)
  }catch{return null}
}
export function TableDialog({request,close,apply}:{request:TableRequest;close:()=>void;apply:(from:number,to:number,text:string)=>boolean}){
  const {content,from,to,paste,append}=request
  const blocks=useMemo(()=>tableBlocks(content),[content])
  const [index,choose]=useState(paste?-1:request.table!=null&&blocks[request.table]?request.table:
    blocks.findIndex(b=>from>=b.from&&from<=b.to))
  const [data,setData]=useState(()=>paste?pasted(paste):blocks[index]?.grid??grid([['列一','列二'],['','']]))
  const [pos,select]=useState([0,0])
  const [r,c]=pos
  const area=data?.spans.find(s=>contains(s,r,c))
  const [error,report]=useState('')
  const table=useRef<HTMLTableElement>(null)
  const block=blocks[index]
  const converted=data&&complex(data)
  function change(mutate:(draft:Grid)=>boolean|void,row=r,col=c){
    if(!data)return
    const next=structuredClone(data)
    if(mutate(next)===false){report('无法操作，请先拆分重叠的单元格或缩小表格。');return}
    report('')
    setData(next)
    select([Math.min(next.values.length-1,row),Math.min(next.widths.length-1,col)])
  }
  function focus(row:number,col:number){
    requestAnimationFrame(()=>table.current?.querySelector<HTMLTextAreaElement>('[data-cell="'+row+'-'+col+'"]')?.focus())
  }
  function commit(plain=false){
    if(block&&JSON.stringify(block.grid)===JSON.stringify(data)){close();return}
    const start=block?.from??from,end=block?.to??to
    let body=plain?paste?.text??'':data?serialize(data):''
    if(!body)return
    if(!plain&&!block){
      if(start>0&&!content.slice(0,start).endsWith('\n\n'))body=(content[start-1]==='\n'?'\n':'\n\n')+body
      if(end<content.length&&!content.slice(end).startsWith('\n\n'))body+=content[end]==='\n'?'\n':'\n\n'
    }
    if(!apply(start,end,body))report('原文已变化或处于保护状态，已停止写入。请取消并重新打开表格。')
  }
  return <Dialog className="table-editor" close={close} title={paste?'粘贴表格':'编辑表格'}>
    <div className="fields">
      {!paste&&!!blocks.length&&<select aria-label="选择表格" value={index} onChange={e=>{
        const i=Number(e.target.value)
        choose(i);setData(blocks[i]?.grid??grid([['列一','列二'],['','']]));select([0,0]);report('')
      }}>
        <option value={-1}>新建表格</option>
        {blocks.map((b,i)=><option key={b.from} value={i}>表格 {i+1} · {b.grid.values[0].join(' / ').slice(0,64)}</option>)}
      </select>}
      {data?<><div className="row table-actions">
        <button onClick={()=>change(g=>resize(g,true,r+1),r+1,c)}>下方插入行</button>
        <button onClick={()=>change(g=>resize(g,false,c+1),r,c+1)}>右侧插入列</button>
        <button disabled={!!area||c===data.widths.length-1} onClick={()=>change(g=>merge(g,{row:r,col:c,rows:1,cols:2}))}>向右合并</button>
        <button disabled={!!area||r===data.values.length-1} onClick={()=>change(g=>merge(g,{row:r,col:c,rows:2,cols:1}))}>向下合并</button>
        <button disabled={!area} onClick={()=>area&&change(g=>split(g,area))}>拆分单元格</button>
        <button disabled={data.values.length===1} onClick={()=>change(g=>resize(g,true,r,true))}>删除行</button>
        <button disabled={data.widths.length===1} onClick={()=>change(g=>resize(g,false,c,true))}>删除列</button>
      </div>
      <div className="table-scroll"><table ref={table}><tbody>
        {data.values.map((row,i)=><tr key={i}>{row.map((v,j)=>{
          const s=data.spans.find(s=>contains(s,i,j))
          if(s&&(s.row!==i||s.col!==j))return null
          return <td key={j} className={i===r&&j===c?'active':''} rowSpan={s?.rows} colSpan={s?.cols}>
            <textarea rows={Math.min(5,v.split('\n').length)} aria-label={'第 '+(i+1)+' 行第 '+(j+1)+' 列'} data-cell={i+'-'+j}
              style={{width:data.widths[j]||150,textAlign:data.align[j]}} value={v}
              onFocus={()=>select([i,j])} onChange={e=>change(g=>{g.values[i][j]=e.target.value},i,j)}
              onKeyDown={e=>{
                if(e.nativeEvent.isComposing||e.key!=='Tab'||e.shiftKey)return
                const cells=table.current!.querySelectorAll('textarea')
                if(e.currentTarget!==cells[cells.length-1])return
                e.preventDefault()
                change(g=>resize(g,true,g.values.length),data.values.length,0)
                focus(data.values.length,0)
              }}/>
          </td>
        })}</tr>)}
      </tbody></table></div>
      <div className="row table-options">
        <span>第 {c+1} 列</span><select aria-label="列对齐" value={data.align[c]} onChange={e=>change(g=>{g.align[c]=e.target.value as Grid['align'][number]})}>
          <option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option>
        </select>
        <span>列宽</span><input aria-label="列宽" type="number" min={1} max={4000} placeholder="自动" value={data.widths[c]||''}
          onChange={e=>change(g=>{g.widths[c]=Math.max(0,Math.min(4000,Math.round(Number(e.target.value))))})}/><span>px</span>
        <button onClick={()=>change(g=>{g.widths.fill(0)})}>全部自动</button>
      </div>
      <small>{converted?'合并、换行或固定列宽需要受限 HTML，确认后只转换当前表格。':'将保存为标准 Markdown。'}
        {paste&&'仅粘贴单元格文字与表格结构，首行作为表头。'}{append&&!block?'将追加到文末。':!block&&to>from?'将替换当前选区。':''}应用后可在源码或分栏视图撤销。</small></>
       :<><p>无法准确转换此表格，请检查纯文本内容后再粘贴。</p><pre>{paste?.text||'剪贴板中没有可用的纯文本。'}</pre></>}
       {error&&<p role="alert" className="error">{error}</p>}
    </div>
    <footer>
      <button onClick={close}>取消</button>
      {paste?.text&&<button className="secondary" onClick={()=>commit(true)}>按纯文本粘贴</button>}
      {data&&<button className="primary" data-testid="apply-table" onClick={()=>commit()}>{converted?'确认使用 HTML':'应用表格'}</button>}
    </footer>
  </Dialog>
}
