import { expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { applyTextEdits, lineEnding } from './line-endings'

it('在混合换行和中文内容中定位多个编辑区间', () => {
  const raw = '甲\r\n乙\r丙\n丁\r\n'
  const state = EditorState.create({ doc: raw.replace(/\r\n?/g,'\n') })
  const {changes} = state.update({ changes:[{from:2,to:3,insert:'线程\n池'},{from:6,to:7,insert:'参数'}] })
  expect(applyTextEdits(raw,state.doc,changes,lineEnding(raw))).toBe('甲\r\n线程\r\n池\r丙\n参数\r\n')
})

import { history,invertedEffects,isolateHistory,undo,redo } from '@codemirror/commands'
import { inverseBreaks,tableBreaks } from './line-endings'
import type {Transaction} from '@codemirror/state'

it('整表转换撤销时还原表格内部的混合换行，重做仍能还原转换结果',()=>{
  const source='前言\r\n| A | B |\r| --- | --- |\n| 1 | 2 |\r\n结尾'
  let raw=source
  const editor={
    state:EditorState.create({doc:source.replace(/\r\n?/g,'\n'),extensions:[history(),invertedEffects.of(tr=>inverseBreaks(raw,tr))]}),
    dispatch(tr:Transaction){
      editor.state=tr.state
      const effect=tr.effects.find(e=>e.is(tableBreaks))
      raw=applyTextEdits(raw,tr.startState.doc,tr.changes,'\r\n',effect?.value)
    }
  }
  editor.dispatch(editor.state.update({
    changes:{from:editor.state.doc.line(2).from,to:editor.state.doc.line(4).to,insert:'<table>\n行\n</table>'},
    effects:tableBreaks.of([]),annotations:isolateHistory.of('full'),
  }))
  const modified=raw
  expect(undo(editor)).toBe(true)
  expect(raw).toBe(source)
  expect(redo(editor)).toBe(true)
  expect(raw).toBe(modified)
})
