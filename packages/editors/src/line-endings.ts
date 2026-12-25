import { StateEffect, type ChangeSet, type Text, type Transaction } from '@codemirror/state'

// Table edits are isolated history items. Save just the removed terminators
// so a single undo can reconstruct a mixed-EOL table byte for byte.
export const tableBreaks=StateEffect.define<readonly string[]>()
export function inverseBreaks(source:string,tr:Transaction){
  if(!tr.effects.some(e=>e.is(tableBreaks)))return []
  const breaks=source.match(/\r\n?|\n/g)??[]
  const removed:string[]=[]
  tr.changes.iterChanges((from,to)=>{
    const start=tr.startState.doc.lineAt(from).number-1
    const end=tr.startState.doc.lineAt(to).number-1
    for(let n=start;n<end;n++)removed.push(breaks[n])
  })
  return [tableBreaks.of(removed)]
}

export function lineEnding(source: string) {
  return source.match(/\r\n?|\n/)?.[0] ?? '\n'
}

/** CodeMirror uses one code unit per line break. Keep the original terminator of
 * every unedited line, even in mixed LF/CRLF/CR files. */
export function applyTextEdits(source: string, start: Text, changes: ChangeSet, preferredEol: string, history?:readonly string[]) {
  const breaks = source.match(/\r\n?|\n/g) || []
  const offsets = [0]
  for (const br of breaks) offsets.push(offsets[offsets.length - 1]! + br.length - 1)
  const rawOffset = (pos: number) => pos + offsets[start.lineAt(pos).number - 1]!
  let last = 0, b = 0
  const parts: string[] = []
  changes.iterChanges((from, to, _newFrom, _newTo, value) => {
    const inserted=history?.length?value.toString().replace(/\n/g,()=>history[b++]??preferredEol):value.sliceString(0,value.length,preferredEol)
    parts.push(source.slice(last, rawOffset(from)), inserted)
    last = rawOffset(to)
  })
  return parts.join('') + source.slice(last)
}
