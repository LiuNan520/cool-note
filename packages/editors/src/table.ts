export type Span={row:number;col:number;rows:number;cols:number}
export type Grid={
  values:string[][]; widths:number[]; spans:Span[]; align:('left'|'center'|'right')[]
}
export type Block={from:number;to:number;grid:Grid;html:boolean}
export function grid(values:string[][]):Grid {
  const width=Math.max(...values.map(r=>r.length))
  if(!width||width>128||values.length*width>5000) throw new Error('表格过大')
  return {values:values.map(row=>Array.from({length:width},(_,i)=>row[i]??'')),widths:Array(width).fill(0),align:Array(width).fill('left'),spans:[]}
}
export function contains(span:Span,row:number,col:number){
  return row>=span.row && row<span.row+span.rows && col>=span.col && col<span.col+span.cols
}
export function merge(g:Grid,area:Span){
  const {row,col,rows,cols}=area
  if(rows*cols<2||row+rows>g.values.length||col+cols>g.widths.length) return false
  const lines=[]
  for(let r=row;r<row+rows;r++) for(let c=col;c<col+cols;c++){
    if(g.spans.some(s=>contains(s,r,c)))return false
    lines.push(g.values[r][c])
  }
  for(let r=row;r<row+rows;r++) g.values[r].fill('',col,col+cols)
  g.values[row][col]=lines.join('\n')
  g.spans.push(area)
  return true
}
export function split(g:Grid,s:Span){
  const {row,col,rows,cols}=s
  const lines=g.values[row][col].split('\n')
  if(lines.length===rows*cols){
    let index=0
    for(let r=row;r<row+rows;r++)for(let c=col;c<col+cols;c++)g.values[r][c]=lines[index++]
  }
  g.spans=g.spans.filter(other=>other.row!==row||other.col!==col)
}
// Split affected merges before changing dimensions. No covered cell can be lost.
export function resize(g:Grid,rowAxis:boolean,at:number,remove=false) {
  const key=rowAxis?'row':'col',size=rowAxis?'rows':'cols'
  const count=rowAxis?g.values.length:g.widths.length
  if((remove&&count<=1)||at<0||at>count||(!remove&&((count+1)*(rowAxis?g.widths.length:g.values.length)>5000||!rowAxis&&count>=128)))return false
  for(const s of [...g.spans]){
    if((remove?s[key]<=at:s[key]<at)&&s[key]+s[size]>at)split(g,s)
    else if(s[key]>=at)s[key]+=remove?-1:1
  }
  function change<T>(a:T[],empty:T){if(remove)a.splice(at,1);else a.splice(at,0,empty)}
  if(rowAxis)change(g.values,Array(g.widths.length).fill(''))
  else {change(g.widths,0);change(g.align,'left');for(const row of g.values)change(row,'')}
  return true
}
export const complex=(g:Grid)=>!!g.spans.length||g.widths.some(Boolean)||g.values.some(row=>row.some(v=>/[\r\n]/.test(v)))
const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/\r\n?|\n/g,'<br>')
export function serialize(g:Grid) {
  if(!complex(g)){
    const line=(values:string[])=>'| '+values.map(s=>s.replace(/(\\*)\|/g,(_m,before:string)=>before+'\\|')).join(' | ')+' |'
    const rows=g.values.map(line)
    rows.splice(1,0,line(g.align.map(a=>a==='left'?'---':a==='center'?':---:':'---:')))
    return rows.join('\n')
  }
  const columns=g.widths.map(w=>w?'<col width="'+w+'">':'<col>').join('')
  const rows=g.values.map((row,r)=>'<tr>'+row.map((v,c)=>{
    const s=g.spans.find(s=>contains(s,r,c))
    if(s&&(s.row!==r||s.col!==c))return ''
    const tag=r===0?'th':'td'
    const span=s?' rowspan="'+s.rows+'" colspan="'+s.cols+'"':''
    return '<'+tag+span+' align="'+g.align[c]+'">'+escape(v)+'</'+tag+'>'
  }).join('')+'</tr>')
  return ['<table data-cool-note="1">','<colgroup>'+columns+'</colgroup>',...rows,'</table>'].join('\n')
}
export function parseOffice(html:string):Grid {
  const template=document.createElement('template')
  template.innerHTML=html
  const doc=template.content
  const tables=doc.querySelectorAll('table')
  const table=tables[0]
  if(tables.length!==1||!table.rows.length||table.querySelector('img,object,script,svg,embed,iframe'))throw new Error()
  // Word may place explanatory paragraphs alongside the table. Preserve them
  // via explicit plain-text fallback instead of silently dropping them.
  table.remove()
  for(const meta of doc.querySelectorAll('style,script,title'))meta.remove()
  if(doc.textContent?.trim()||doc.querySelector('img,object,svg,embed,iframe'))throw new Error()
  for(const el of table.querySelectorAll('br'))el.replaceWith('\n')
  for(const p of table.querySelectorAll('p+p'))p.before('\n')
  const lines:string[][]=[]
  const spans:Span[]=[]
  const widths:number[]=[]
  const align:Grid['align']=[]
  const width=(el:HTMLElement)=>{
    const value=el.style.width||el.getAttribute('width')||''
    if(!/^\d+(\.\d+)?(px|pt)?$/i.test(value))return 0
    const px=Math.round(parseFloat(value)*(value.endsWith('pt')?4/3:1))
    return px>0&&px<=4000?px:0
  }
  for(const col of table.querySelectorAll('col')){
    if(widths.length+col.span>128)throw new Error()
    widths.push(...Array(col.span).fill(width(col)))
  }
  for(const [r,row] of Array.from(table.rows).entries()){
    const values=lines[r]??=[]
    let col=0
    for(const cell of row.cells){
      while(values[col]!==undefined)col++
      const rows=cell.rowSpan||table.rows.length-r,cols=cell.colSpan
      if((r+rows)*(col+cols)>5000||r+rows>table.rows.length||col+cols>128)throw new Error()
      if(rows>1||cols>1)spans.push({row:r,col,rows,cols})
      for(let y=r;y<r+rows;y++){
        const target=lines[y]??=[]
        for(let x=col;x<col+cols;x++){
          if(target[x]!==undefined)throw new Error()
          target[x]=''
        }
      }
      values[col]=(cell.textContent??'').replace(/\r\n?/g,'\n')
      if(cols===1&&!widths[col]) widths[col]=width(cell)
      const a=cell.style.textAlign||cell.align
      if(a==='left'||a==='center'||a==='right')align[col]??=a
      col+=cols
    }
  }
  const g=grid(lines)
  g.spans=spans
  g.widths=g.widths.map((_,i)=>widths[i]??0)
  g.align=g.align.map((a,i)=>align[i]??a)
  return g
}

function pipe(line:string) {
  const trimmed=line.trim()
  if(!trimmed.includes('|'))return []
  const cells=trimmed.split(/(?<!\\)\|/).map(v=>v.trim().replaceAll('\\|','|'))
  if(!cells[0])cells.shift()
  if(!cells.at(-1))cells.pop()
  return cells
}
export function tableBlocks(source:string) {
  const found:Block[]=[]
  const lines=source.split('\n'),offsets:number[]=[]
  let offset=0,fence=''
  for(const l of lines){offsets.push(offset);offset+=l.length+1}
  for(let i=0;i<lines.length-1;i++){
    const marker=lines[i].match(/^ {0,3}(```+|~~~+)/)?.[1]
    if(fence){if(marker?.startsWith(fence)&&!lines[i].trim().slice(marker.length).trim())fence='';continue}
    if(marker){fence=marker;continue}
    const from=offsets[i]
    if(lines[i]==='<table data-cool-note="1">'){
      const end=lines.indexOf('</table>',i+1)
      if(end<0)continue
      const to=offsets[end]+lines[end].length
      try{
        const raw=source.slice(from,to)
        const parsed=parseOffice(raw)
        if(serialize(parsed)===raw)found.push({from,to,html:true,grid:parsed})
      }catch{/* Unknown markup stays in source. */}
      i=end;continue
    }
    if(!lines[i+1].includes('---')||!lines[i].includes('|')||/^ {4}/.test(lines[i]))continue
    const head=pipe(lines[i]),delimiter=pipe(lines[i+1])
    if(!head.length||head.length!==delimiter.length||!delimiter.every(c=>/^:?-{3,}:?$/.test(c)))continue
    const data=[head]
    let end=i+1
    while(end+1<lines.length&&lines[end+1].includes('|')&&pipe(lines[end+1]).length===head.length)data.push(pipe(lines[++end]))
    try{
      const g=grid(data)
      g.align=delimiter.map(c=>c.endsWith(':')?c.startsWith(':')?'center':'right':'left')
      found.push({from,to:offsets[end]+lines[end].length,grid:g,html:false})
    }catch{/* Oversized tables remain source-only. */}
    i=end
  }
  return found
}
