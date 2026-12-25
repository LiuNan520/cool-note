import { describe,it,expect } from 'vitest'
import { merge,split,grid,complex,resize,serialize,tableBlocks } from './table'
import {project,normalize} from './markdown'

describe('可视化表格',()=>{
  it('标准表格与对齐、竖线往返，跳过代码块',()=>{
    const g=grid([['标题','价格'],['甲|乙','35']])
    g.align=['center','right']
    const text=serialize(g)
    expect(text).toContain('| :---: | ---: |')
    const blocks=tableBlocks('~~~md\n'+text+'\n~~~\n前文\n'+text+'\n正文')
    expect(blocks).toHaveLength(1)
    expect(blocks[0].grid).toEqual(g)
  })
  it('合并保留所有单元格，拆分恢复。调整列宽只输出允许的 HTML',()=>{
    const g=grid([['<script>alert(1)</script>','乙'],['丙','丁']])
    expect(complex(g)).toBe(false)
    expect(merge(g,{row:0,col:0,rows:2,cols:2})).toBe(true)
    expect(merge(g,{row:0,col:0,rows:1,cols:2})).toBe(false)
    g.widths[0]=160
    expect(serialize(g)).toContain('rowspan="2" colspan="2"')
    expect(serialize(g)).toContain('&lt;/script&gt;<br>乙<br>丙<br>丁')
    expect(serialize(g)).not.toContain('<script>')
    split(g,g.spans[0])
    expect(g.values[1]).toEqual(['丙','丁'])
    expect(serialize(g)).toContain('<col width="160">')
  })
  it('插入及删除调整合并位置，保留相邻内容',()=>{
    const g=grid([['A','B'],['C','D']])
    merge(g,{row:0,col:1,rows:2,cols:1})
    resize(g,false,1);resize(g,true,0)
    expect(g.spans[0]).toMatchObject({row:1,col:2})
    resize(g,true,1,true)
    expect(g.spans).toHaveLength(0)
    expect(g.values[1]).toEqual(['C','','D'])
  })
  it('转换当前表格不改相邻的前言、注释和混合换行',()=>{
    const before='---\r\n标签: 甲\n---\r\n\r\n'
    const after='\n\r\n<!-- 完整保留 -->\r\n[链接]: ../原件.md'
    const raw=before+'| A | B |\n| --- | --- |\n| 1 | 2 |'+after
    const source=normalize(raw)
    const b=tableBlocks(source)[0]
    b.grid.widths[1]=176
    const updated=project(raw,source,source.slice(0,b.from)+serialize(b.grid)+source.slice(b.to))
    expect(updated?.startsWith(before)).toBe(true)
    expect(updated?.endsWith(after)).toBe(true)
  })
})
