import { expect,it } from 'vitest'
import { assignIcon,removeIcon,imageType } from './NodeIcons'
import { blank,card } from '../../contracts/src/model'
const bytes=(s:string)=>new TextEncoder().encode(s)
it('读取图标前检查实际格式，限制含脚本、外链的 SVG',()=>{
  expect(imageType(bytes('<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>'))).toBe('image/svg+xml')
  expect(imageType(Uint8Array.from([0xff,0xd8,0xff,0xe0]))).toBe('image/jpeg')
  for(const text of ['伪装成图片','<svg onload="a()"/>','<svg><script/></svg>','<svg><image href="https://example.org/a.png"/></svg>']) expect(()=>imageType(bytes(text))).toThrow()
})
it('多选设置跳过锁定节点，删除上传图标须处理全部引用，保护内置图标',()=>{
  const a=card('A',{x:0,y:0}),b=card('B',{x:10,y:10})
  b.lock='all'
  const graph={...blank(),nodes:[a,b],icons:{one:'data:image/png;base64,AAA='}}
  const updated=assignIcon(graph,[a.id,b.id],'one')
  expect(updated.nodes.map(n=>n.iconId)).toEqual(['one',undefined])
  expect(graph.nodes[0].iconId).toBeUndefined()
  const removed=removeIcon(updated,'one')
  expect(removed.nodes.every(n=>!n.iconId)).toBe(true)
  expect(removed.icons).toEqual({})
  expect(removeIcon(updated,'codex')).toBe(updated)
  b.iconId='one'
  expect(()=>removeIcon(updated,'one')).toThrow('锁定')
})
