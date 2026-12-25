import { describe, expect, it } from 'vitest'
import { mapPicture, planPages } from './MapExport'
import { blank, card, connect } from '../../contracts/src/model'

function fixture(){
  const a=card('主题 & <x>',{x:-440,y:-37})
  const b=card('分支',{x:0,y:0},a.id)
  a.links=[{id:'link',kind:'selection',docId:'secret-id',quote:'私密笔记正文'}]
  a.description='私密描述'
  a.note='私密简介'
  a.iconId='private-icon-id'
  a.tags=['私密标签']
  const edges=connect([],a.id,b.id)
  edges[0].label='/Users/me/secret.txt'
  return {...blank(),nodes:[a,b],edges,icons:{'private-icon-id':'data:image/png;base64,AAAA'}}
}

describe('脑图图片',()=>{
  it('仅嵌入要分享的字段，不包含私有内容、文件地址或原始图标',()=>{
    const g=fixture()
    const {svg,count,lines}=mapPicture(g)
    expect([count,lines]).toEqual([2,1])
    expect(svg).toContain('主题 &amp; &lt;x&gt;')
    expect(svg).not.toMatch(/Users|secret|private|私密|AAAA|<x>/)
    const shared=mapPicture(g,{note:true,tags:true,description:true,documents:true,icons:true,names:new Map([['secret-id','链接名称']])}).svg
    expect(shared).toContain('私密简介')
    expect(shared).toContain('链接名称')
    expect(shared).not.toMatch(/Users|secret|私密笔记正文|AAAA/)
  })
  it('选区、视口和折叠状态均排除范围外的边和文字',()=>{
    const g=fixture()
    const selected=mapPicture(g,{selected:[g.nodes[0].id]})
    expect(selected.lines).toBe(0)
    expect(selected.svg).not.toContain('分支')
    const viewport=mapPicture(g,{viewport:{x:-10,y:-10,width:300,height:200}})
    expect(viewport.count).toBe(1)
    expect(viewport.svg).not.toContain('主题')
    g.mode='tree'
    g.nodes[0].folded=true
    expect(mapPicture(g).svg).not.toContain('分支')
  })
  it('单页适配不产生多余页，分割时完整覆盖所有像素',()=>{
    const p={size:'A4' as const,landscape:true,margin:12,tile:false}
    const image={width:1900,height:1300}
    expect(planPages(image,p).total).toBe(1)
    const pages=planPages(image,{...p,tile:true})
    expect(pages.total).toBe(4)
    expect(pages.left).toBeGreaterThanOrEqual(0)
    expect(pages.top).toBeGreaterThanOrEqual(0)
  })
})
