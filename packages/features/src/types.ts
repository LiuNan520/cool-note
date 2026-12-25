import type { Entry, VaultSession } from '@cool-note/contracts'
export type PageName = 'search'|'quick'|'favorites'|'recent'|'maps'|'newMap'|'graph'|'trash'|'history'|'tags'|'backup'|'generate'|'link'|'backlinks'|'import'|'health'|'smart'|'map'
export type Range = {from:number,to:number}
export interface ToolsHandle {
  show(page:PageName,entry?:Entry): void
  flush(): Promise<boolean>
}
export interface ToolsProps {
  session: VaultSession
  current: Entry | null
  folderId: string
  replaceText?: (expected:string,next:string,guard:{mapId:string;rev:number})=>Promise<boolean>
  getText: () => (Range & {content:string}) | null
  flush: () => Promise<boolean>
  openEntry: (entry:Entry, range?:Range) => Promise<void>
  refresh: () => Promise<void>
}
