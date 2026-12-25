import { expect,it,vi } from 'vitest'
import { conflict,initialLayout,loadLayout,saveLayout,shortcuts } from './layout'

it('分库保存分屏和侧栏，损坏布局回退默认值',()=>{
  const items=new Map()
  vi.stubGlobal('localStorage',{setItem:(k:string,v:string)=>items.set(k,v),getItem:(k:string)=>items.get(k)})
  try{
    const custom={...initialLayout,treeWidth:380,ratio:[63,45],pins:['甲']}
    saveLayout('vault-a',custom)
    expect(loadLayout('vault-a')).toEqual(custom)
    expect(loadLayout('vault-b')).toEqual(initialLayout)
    items.set('cool-note.layout.vault-a','invalid')
    expect(loadLayout('vault-a')).toEqual(initialLayout)
  }finally{vi.unstubAllGlobals()}
})
it('区分系统命令和工作区快捷键冲突',()=>{
  expect(conflict(shortcuts,'zen','T')).toContain('恢复关闭的标签')
  expect(conflict(shortcuts,'zen','F')).toContain('全文检索')
  expect(conflict(shortcuts,'zen','')).toBe('')
  expect(conflict(shortcuts,'zen','J')).toBe('')
})
