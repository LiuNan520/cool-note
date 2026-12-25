import { expect, it } from 'vitest'
import { project, outline, moveSection } from './markdown'

it('可视化编辑不重排前置信息、换行和链接定义',()=>{
  const original='---\r\ntags: [试用]\r\n---\r\n\r\n第一段\r\n\r\n独有的原文内容\n\n\n[注释]: ./note\r\n'
  const before='第一段\n\n独有的原文内容\n'
  expect(project(original,before,before.replace('原文','新句'))).toBe(original.replace('原文','新句'))
  expect(project(original,before,before)).toBe(original)
})
it('不能唯一定位时拒绝写回',()=>expect(project('甲甲\n甲甲\n','甲甲\n','甲乙\n')).toBeNull())
it('排除代码内伪标题，移动整节包含子级',()=>{
  const source='# 甲\n## 孩子\n~~~\n# 这不是标题\n~~~\n# 乙\n正文\n# 丙\n'
  const items=outline(source)
  expect(items.map(h=>h.title)).toEqual(['甲','孩子','乙','丙'])
  expect(moveSection(source,items[0],items[1])).toBeNull()
  expect(moveSection(source,items[2],items[0])).toBe('# 乙\n正文\n# 甲\n## 孩子\n~~~\n# 这不是标题\n~~~\n# 丙\n')
})
