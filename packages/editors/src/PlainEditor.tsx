import { useLayoutEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, drawSelection, highlightActiveLine, lineNumbers, highlightActiveLineGutter } from '@codemirror/view'
import { history, invertedEffects, historyKeymap, defaultKeymap, indentWithTab } from '@codemirror/commands'
import { searchKeymap, search, highlightSelectionMatches } from '@codemirror/search'
import { applyTextEdits, lineEnding, tableBreaks, inverseBreaks } from './line-endings'

export type TextSelection = { from: number; to: number; line: number; column: number; text: string }
export type EditorOptions = {
  source: string; readonly: boolean; wrap: boolean; numbers: boolean; fontSize: number
  onChange: (content: string) => void; onSelect: (selection: TextSelection) => void
  onReady: (view: EditorView | null) => void
  onComposition: (active: boolean) => void
}

const labels = {
  'Find': '查找', 'Replace': '替换', 'next': '下一处', 'previous': '上一处', 'all': '全部选中',
  'match case': '区分大小写', 'by word': '全词匹配', 'regexp': '正则表达式',
  'replace': '替换', 'replace all': '全部替换', 'close': '关闭', 'Go to line': '转到行', 'go': '前往',
  'No matches': '没有匹配项', 'No selections': '没有选区',
}
const config = (options: EditorOptions) => [
  EditorState.readOnly.of(options.readonly),
  EditorView.editable.of(!options.readonly),
  options.wrap ? EditorView.lineWrapping : [],
  options.numbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
]
function selection(state: EditorState): TextSelection {
  const { from, to, head } = state.selection.main
  const line = state.doc.lineAt(head)
  return { from, to, line: line.number, column: head - line.from + 1, text: state.sliceDoc(from, to) }
}

/** Mount once per document. Reconfiguring line numbers or wrapping never
 * re-initialises the editor's selection, history or pending input method. */
export function PlainEditor(props: EditorOptions) {
  const host = useRef<HTMLDivElement>(null)
  const options = useRef(props)
  const compartment = useRef(new Compartment())
  const instance = useRef<EditorView | null>(null)
  useLayoutEffect(() => { options.current = props })
  useLayoutEffect(() => {
    let raw = options.current.source
    const eol = lineEnding(raw)
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: raw.replace(/\r\n?/g, '\n'),
        extensions: [
          compartment.current.of(config(options.current)), history(), drawSelection(),
          invertedEffects.of(tr=>inverseBreaks(raw,tr)),
          highlightActiveLine(), highlightSelectionMatches(), search({ top: true }),
          keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
          EditorState.phrases.of(labels),
          EditorView.contentAttributes.of({ 'aria-label': '笔记正文', spellcheck: 'false' }),
          EditorView.domEventHandlers({
            compositionstart() { options.current.onComposition(true) },
            compositionend() { options.current.onComposition(false) },
          }),
          EditorView.updateListener.of(update => {
            if (update.docChanged) {
              const effect=update.transactions[0]?.effects.find(e=>e.is(tableBreaks))
              raw = applyTextEdits(raw, update.startState.doc, update.changes, eol, effect?.value)
              options.current.onChange(raw)
            }
            if (update.docChanged || update.selectionSet) options.current.onSelect(selection(update.state))
          }),
        ],
      }),
    })
    instance.current = view
    options.current.onReady(view)
    options.current.onSelect(selection(view.state))
    view.focus()
    return () => { options.current.onReady(null); instance.current = null; view.destroy() }
  }, [])
  useLayoutEffect(() => {
    instance.current?.dispatch({ effects: compartment.current.reconfigure(config(props)) })
  }, [props.numbers, props.wrap, props.readonly])
  return <div className="plain-editor" ref={host} style={{ fontSize: props.fontSize }} />
}
