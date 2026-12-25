import { expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { applyTextEdits, lineEnding } from './line-endings'

it('在混合换行和中文内容中定位多个编辑区间', () => {
  const raw = '甲\r\n乙\r丙\n丁\r\n'
  const state = EditorState.create({ doc: raw.replace(/\r\n?/g,'\n') })
  const {changes} = state.update({ changes:[{from:2,to:3,insert:'线程\n池'},{from:6,to:7,insert:'参数'}] })
  expect(applyTextEdits(raw,state.doc,changes,lineEnding(raw))).toBe('甲\r\n线程\r\n池\r丙\n参数\r\n')
})
