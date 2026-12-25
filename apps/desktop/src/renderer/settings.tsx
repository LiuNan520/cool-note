import { useState } from 'react'
import { shortcuts, actions, reserved, conflict, type Shortcuts } from './layout'
import { Licenses } from './licenses'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { Dialog } from '../../../../packages/ui/src/controls'
import type { VaultSession } from '@cool-note/contracts'

export type Preferences = {
  theme:'system'|'light'|'dark'; size:number; wrap:boolean; numbers:boolean; extensions:boolean
  markdown:'ir'|'wysiwyg'|'source'|'split'; richBar:boolean; bubble:boolean; typewriter:boolean; wordFull:boolean
  reduced:boolean; keys:Shortcuts
}
const defaults: Preferences = { theme:'system', size:16, wrap:true, numbers:true, extensions:false,
  markdown:'ir', richBar:true, bubble:true, typewriter:false, wordFull:false, reduced:false, keys:shortcuts }
export const usePrefs = create<Preferences & { patch: (p:Partial<Preferences>)=>void }>()(persist(
  set => ({ ...defaults, patch: p => set(p) }), {name:'cool-note.preferences.v1'}))
export const modes = {ir:'即时渲染', wysiwyg:'所见即所得', source:'源码', split:'分栏预览'}
export const fonts = [12,14,16,18,20,22,24,28,32]
function Keys({close}:{close:()=>void}){
  const prefs=usePrefs()
  const [error,notify]=useState('')
  function assign(action:keyof Shortcuts,key:string){
    const problem=conflict(prefs.keys,action,key)
    notify(problem)
    if(!problem)prefs.patch({keys:{...prefs.keys,[action]:key}})
  }
  return <Dialog title="工作区快捷键" close={close}>
    <div className="fields">
      <small>在笔记工作区中按 ⌘⇧ 和所选字母。弹窗、脑图和输入法组词期间暂停。</small>
      <div>{(Object.keys(actions) as (keyof Shortcuts)[]).map(k=><div className="row pref" key={k}>
        <span className="grow">{actions[k]}</span>
        <select aria-label={actions[k]+'快捷键'} value={prefs.keys[k]} onChange={e=>assign(k,e.target.value)}>
          <option value="">禁用</option>
          {[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter=><option key={letter} value={letter}>⌘⇧{letter}{reserved[letter]?' · '+reserved[letter]:''}</option>)}
        </select>
        <button onClick={()=>assign(k,shortcuts[k])}>恢复</button>
      </div>)}</div>
      {error&&<div role="alert" className="error">{error}</div>}
      <small>应用菜单　⌘P 快速打开　⌘⇧F 全文检索　⌘F 查找　⌘S 保存　⌘, 设置</small>
    </div>
    <footer><button onClick={()=>{prefs.patch({keys:shortcuts});notify('')}}>恢复本页默认</button><span className="grow"/><button className="primary" onClick={close}>完成</button></footer>
  </Dialog>
}
export function Settings({session,close,backup,health,treeWidth,setTreeWidth,resetLayout}: {
  treeWidth:number;setTreeWidth:(w:number)=>void;resetLayout:()=>void
  session:VaultSession; close:()=>void; backup:()=>void; health:()=>void
}) {
  const prefs = usePrefs()
  const [query, search] = useState('')
  const [licenses,showLicenses] = useState(false)
  const [confirmReset, reset] = useState<'layout'|'app'>()
  const [keys,showKeys]=useState(false)
  const fields: [string, React.ReactNode][] = [
    ['外观主题',<select aria-label="外观主题" value={prefs.theme} onChange={e => prefs.patch({theme:e.target.value as Preferences['theme']})}>
      <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select>],
    ['减少动态效果',<input type="checkbox" checked={prefs.reduced} onChange={e => prefs.patch({reduced:e.target.checked})}/>],
    ['文件树显示扩展名',<input type="checkbox" checked={prefs.extensions} onChange={e => prefs.patch({extensions:e.target.checked})}/>],
    ['正文默认字号',<select value={prefs.size} onChange={e => prefs.patch({size:Number(e.target.value)})}>{fonts.map(n => <option key={n} value={n}>{n} px</option>)}</select>],
    ['纯文本自动换行',<input type="checkbox" checked={prefs.wrap} onChange={e => prefs.patch({wrap:e.target.checked})}/>],
    ['纯文本行号',<input type="checkbox" checked={prefs.numbers} onChange={e => prefs.patch({numbers:e.target.checked})}/>],
    ['Markdown 默认视图',<select value={prefs.markdown} onChange={e => prefs.patch({markdown:e.target.value as Preferences['markdown']})}>
      {Object.entries(modes).map(([value,title]) => <option key={value} value={value}>{title}</option>)}</select>],
    ['Markdown 固定工具栏',<input type="checkbox" checked={prefs.richBar} onChange={e => prefs.patch({richBar:e.target.checked})}/>],
    ['Markdown 选文工具栏',<input type="checkbox" checked={prefs.bubble} onChange={e => prefs.patch({bubble:e.target.checked})}/>],
    ['Markdown 打字机模式',<input type="checkbox" checked={prefs.typewriter} onChange={e => prefs.patch({typewriter:e.target.checked})}/>],
    ['Word 完整工具栏',<input type="checkbox" checked={prefs.wordFull} onChange={e => prefs.patch({wordFull:e.target.checked})}/>],
    ['文件树宽度 · ' + treeWidth + ' px',<input type="range" min={180} max={600} value={treeWidth} onChange={e => setTreeWidth(Number(e.target.value))}/>],
    ['工作区快捷键',<button data-testid="shortcut-settings" className="secondary" onClick={()=>showKeys(true)}>修改快捷键</button>],
    ['当前库窗口布局',<button className="secondary" onClick={()=>reset('layout')}>重置布局</button>],
    ['第三方许可与声明',<button data-testid="licenses" className="secondary" onClick={()=>showLicenses(true)}>查看离线许可</button>],
    ['当前笔记库 · ' + session.name,<span className="row"><button className="secondary" onClick={health}>健康检查</button><button className="secondary" onClick={backup}>备份与恢复</button></span>],
  ]
  const hints=['⌘P 快速打开','⌘⇧F 全文检索','⌘S 保存','⌘F 查找',...(Object.keys(actions) as (keyof Shortcuts)[]).map(k=>actions[k]+' ⌘⇧'+prefs.keys[k])].join(' ')
  const visible=fields.filter(([label])=>{
    const clue=label.includes('快捷键')?hints:label.startsWith('当前笔记库')?'备份 恢复 健康检查':''
    return (label+' '+clue).toLowerCase().includes(query.trim().toLowerCase())
  })
  return <Dialog title="设置" close={close} className="settings">
    <div className="fields">
      <input type="search" aria-label="搜索设置" placeholder="搜索设置" value={query} onChange={e => search(e.target.value)}/>
      <div>{visible.map(([label,control]) => <label className="pref" key={label.split(' · ')[0]}><span className="truncate">{label}</span>{control}</label>)}
        {!visible.length && <p>没有符合的设置。</p>}</div>
      {!query && <small>快捷键　⌘P 快速打开　⌘⇧F 搜索　⌘S 保存　⌘, 设置</small>}
    </div>
    {keys&&<Keys close={()=>showKeys(false)}/>}
    {licenses && <Licenses close={()=>showLicenses(false)}/>}
    <footer>{confirmReset ? <><span className="grow">{confirmReset==='layout'?'恢复侧栏、固定标签和分屏布局，保留全部打开的笔记。':'恢复外观、编辑器和快捷键设置，保留笔记与布局。'}</span>
      <button onClick={() => reset(undefined)}>取消</button><button className="secondary" onClick={() => { if(confirmReset==='layout')resetLayout();else prefs.patch(defaults); reset(undefined) }}>确认重置</button></> :
      <><button onClick={() => reset('app')}>恢复默认设置</button><span className="grow"/><button className="primary" onClick={close}>完成</button></>}</footer>
  </Dialog>
}
