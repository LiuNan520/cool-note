import type { ChangeSet, Text } from '@codemirror/state'

export function lineEnding(source: string) {
  return source.match(/\r\n?|\n/)?.[0] ?? '\n'
}

/** CodeMirror uses one code unit per line break. Keep the original terminator of
 * every unedited line, even in mixed LF/CRLF/CR files. */
export function applyTextEdits(source: string, start: Text, changes: ChangeSet, preferredEol: string) {
  const breaks = source.match(/\r\n?|\n/g) || []
  const offsets = [0]
  for (const br of breaks) offsets.push(offsets[offsets.length - 1]! + br.length - 1)
  const rawOffset = (pos: number) => pos + offsets[start.lineAt(pos).number - 1]!
  let last = 0
  const parts: string[] = []
  changes.iterChanges((from, to, _newFrom, _newTo, value) => {
    parts.push(source.slice(last, rawOffset(from)), value.sliceString(0, value.length, preferredEol))
    last = rawOffset(to)
  })
  return parts.join('') + source.slice(last)
}
