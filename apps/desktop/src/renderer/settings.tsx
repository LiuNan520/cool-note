import { useState } from 'react'
import { Licenses } from './licenses'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { Dialog } from '../../../../packages/ui/src/controls'
import type { VaultSession } from '@cool-note/contracts'

export type Preferences = {
  theme:'system'|'light'|'dark'; size:number; wrap:boolean; numbers:boolean; extensions:boolean
  markdown:'ir'|'wysiwyg'|'source'|'split'; richBar:boolean; bubble:boolean; typewriter:boolean; wordFull:boolean
  reduced:boolean; treeWidth:number
}
const defaults: Preferences = { theme:'system', size:16, wrap:true, numbers:true, extensions:false,
  markdown:'ir', richBar:true, bubble:true, typewriter:false, wordFull:false, reduced:false, treeWidth:260 }
export const usePrefs = create<Preferences & { patch: (p:Partial<Preferences>)=>void }>()(persist(
  set => ({ ...defaults, patch: p => set(p) }), {name:'cool-note.preferences.v1'}))
export const modes = {ir:'即时渲染', wysiwyg:'所见即所得', source:'源码', split:'分栏预览'}
export const fonts = [12,14,16,18,20,22,24,28,32]
export function Settings({session,close,backup,health}: {
  session:VaultSession; close:()=>void; backup:()=>void; health:()=>void
}) {
  const prefs = usePrefs()
  const [query, search] = useState('')
  const [licenses,showLicenses] = useState(false)
  const [confirmReset, reset] = useState(false)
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
    ['文件树宽度 · ' + prefs.treeWidth + ' px',<input type="range" min={180} max={600} value={prefs.treeWidth} onChange={e => prefs.patch({treeWidth:Number(e.target.value)})}/>],
    ['第三方许可与声明',<button data-testid="licenses" className="secondary" onClick={()=>showLicenses(true)}>查看离线许可</button>],
    ['当前笔记库 · ' + session.name,<span className="row"><button className="secondary" onClick={health}>健康检查</button><button className="secondary" onClick={backup}>备份与恢复</button></span>],
  ]
  const visible = fields.filter(([label]) => label.toLowerCase().includes(query.trim().toLowerCase()))
  return <Dialog title="设置" close={close} className="settings">
    <div className="fields">
      <input type="search" aria-label="搜索设置" placeholder="搜索设置" value={query} onChange={e => search(e.target.value)}/>
      <div>{visible.map(([label,control]) => <label className="pref" key={label.split(' · ')[0]}><span className="truncate">{label}</span>{control}</label>)}
        {!visible.length && <p>没有符合的设置。</p>}</div>
      {!query && <small>快捷键　⌘P 快速打开　⌘⇧F 搜索　⌘S 保存　⌘⇧T 恢复标签　⌘, 设置</small>}
    </div>
    {licenses && <Licenses close={()=>showLicenses(false)}/>}
    <footer>{confirmReset ? <><span className="grow">仅重置应用偏好和文件树宽度</span>
      <button onClick={() => reset(false)}>取消</button><button className="secondary" onClick={() => { prefs.patch(defaults); reset(false) }}>确认重置</button></> :
      <><button onClick={() => reset(true)}>恢复默认设置</button><span className="grow"/><button className="primary" onClick={close}>完成</button></>}</footer>
  </Dialog>
}
