import { lineEnding } from './line-endings'

export function normalize(raw:string) { return raw.replace(/\r\n?/g,'\n') }
function rawOffset(raw:string, position:number) {
  let offset=0
  for (let i=0; i<position; i++,offset++) if(raw[offset]==='\r' && raw[offset+1]==='\n') offset++
  return offset
}

export function difference(old:string, next:string) {
  let from=0, endOld=old.length, endNew=next.length
  while (from<endOld && from<endNew && old[from]===next[from]) from++
  while (endOld>from && endNew>from && old[endOld-1]===next[endNew-1]) {endOld--;endNew--}
  return { from, to:endOld, insert:next.slice(from,endNew) }
}

/** A visual editor may normalise unrelated syntax. Only accept edits that map
 * back to one region of the retained Markdown; ambiguity requires a new copy. */
export function project(raw:string, previous:string, next:string):string|null {
  const source=normalize(raw)
  const before=normalize(previous), after=normalize(next)
  if (before===after) return raw
  // Vditor terminates even an empty document with LF. Exclude that synthetic
  // terminator on both sides so appending a block never starts past EOF.
  const syntheticEol=before===source+'\n' && after.endsWith('\n')
  const {from,to,insert}=syntheticEol
    ? difference(source,after.slice(0,-1))
    : difference(before,after)
  let anchor=from
  if (before!==source && before!==source+'\n') {
    const candidates=new Set<number>()
    for (const size of [100,48,24,12,6,3,1]) {
      const start=Math.max(0,from-size)
      const part=before.slice(start,to+size)
      if (!part) continue
      const index=source.indexOf(part)
      if (index!==-1 && index===source.lastIndexOf(part)) {
        candidates.add(index+from-start)
        break
      }
    }
    if (candidates.size!==1) return null
    anchor=[...candidates][0]
  }
  if (anchor>source.length || anchor+to-from>source.length) return null
  const start=rawOffset(raw,anchor), end=rawOffset(raw,anchor+to-from)
  return raw.slice(0,start)+insert.replace(/\n/g,lineEnding(raw))+raw.slice(end)
}

export type Heading={from:number; level:number; title:string; end:number}
export function outline(raw:string) {
  const source=normalize(raw), items:Heading[]=[]
  let offset=0, fence='', front=source.startsWith('---\n')
  for (const line of source.split('\n')) {
    const marker=line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (front) { if (offset && /^(---|\.\.\.)\s*$/.test(line)) front=false }
    else if (fence) { if(marker && marker[0]===fence[0] && marker.length>=fence.length) fence='' }
    else if (marker) fence=marker
    else {
      const m=line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
      if (m) items.push({from:offset,level:m[1].length,title:m[2],end:source.length})
    }
    offset+=line.length+1
  }
  const stack:Heading[]=[]
  for(const item of items) {
    while (stack.length && stack[stack.length-1].level>=item.level) stack.pop()!.end=item.from
    stack.push(item)
  }
  return items
}
export function moveSection(raw:string, section:Heading, target:Heading):string|null {
  if (target.from>=section.from && target.from<=section.end) return null
  const from=rawOffset(raw,section.from),to=rawOffset(raw,section.end),dest=rawOffset(raw,target.from)
  const block=raw.slice(from,to)
  const shifted=to<dest?dest-(to-from):dest
  const rest=raw.slice(0,from)+raw.slice(to)
  return rest.slice(0,shifted)+block+(/[\r\n]$/.test(block)?'':lineEnding(raw))+rest.slice(shifted)
}
