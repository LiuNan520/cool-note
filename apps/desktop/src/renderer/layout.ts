export type Layout={treeWidth:number;collapsed:boolean;vertical:boolean;ratio:number[];pins:string[]}
export const initialLayout:Layout={treeWidth:260,collapsed:false,vertical:false,ratio:[56,50],pins:[]}
const storageKey=(vaultId:string)=>'cool-note.layout.'+vaultId
export function loadLayout(vaultId:string):Layout {
  try{
    const raw=JSON.parse(localStorage.getItem(storageKey(vaultId))||'{}')
    return {
      treeWidth:Number.isInteger(raw.treeWidth)&&raw.treeWidth>=180&&raw.treeWidth<=600?raw.treeWidth:260,
      collapsed:raw.collapsed===true,vertical:raw.vertical===true,
      ratio:Array.isArray(raw.ratio)&&raw.ratio.length===2&&raw.ratio.every((n:unknown)=>typeof n==='number'&&n>0&&n<100)?raw.ratio:[56,50],
      pins:Array.isArray(raw.pins)?raw.pins.filter((s:unknown)=>typeof s==='string'):[],
    }
  }catch{return initialLayout}
}
export function saveLayout(vaultId:string,value:Layout){
  try{localStorage.setItem(storageKey(vaultId),JSON.stringify(value))}catch{/* Window state never blocks document saving. */}
}

export const actions={reopen:'恢复关闭的标签',sidebar:'切换侧栏',zen:'专注写作',reverse:'分屏换向'}
export type Shortcuts=Record<keyof typeof actions,string>
export const shortcuts:Shortcuts={reopen:'T',sidebar:'L',zen:'J',reverse:'Y'}
export const reserved:Record<string,string>={F:'当前库全文检索',N:'新建文件夹',R:'在访达中显示',W:'关闭窗口',Z:'重做',V:'粘贴并匹配样式'}
export function conflict(keys:Shortcuts,action:keyof Shortcuts,key:string){
  if(!key)return ''
  if(reserved[key])return '与系统或应用快捷键「'+reserved[key]+'」冲突。'
  const other=(Object.keys(keys) as (keyof Shortcuts)[]).find(k=>k!==action&&keys[k]===key)
  return other?'与工作区「'+actions[other]+'」冲突。请先为其选择其他按键。':''
}
