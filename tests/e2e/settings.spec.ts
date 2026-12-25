import { expect,test } from '@playwright/test'
import { readFile,writeFile,stat } from 'node:fs/promises'
import { join } from 'node:path'
import { desktop } from './desktop'

type UI=Awaited<ReturnType<typeof desktop>>
async function open(ui:UI,source:string){
  const path=join(ui.vault,'本地试验.md')
  await writeFile(path,source)
  await ui.start()
  await ui.click('open-vault')
  await ui.page.locator('.tree-list [title="本地试验.md"]').click()
  await expect(ui.page.locator('.vditor-ir:visible')).toBeVisible()
  return path
}
const button=(ui:UI,name:string)=>ui.page.getByRole('button',{name,exact:true}).last()
async function token(path:string){
  const s=await stat(path,{bigint:true})
  return [s.ino,s.mtimeNs,s.size]
}
async function stable(ui:UI,path:string,content:string,before:bigint[]){
  // Wait through a full autosave interval. A byte-identical rewrite still
  // changes either the modification timestamp or the inode.
  await ui.page.waitForTimeout(1100)
  expect(await token(path)).toEqual(before)
  expect(await readFile(path,'utf8')).toBe(content)
  expect(ui.exceptions).toEqual([])
  expect(ui.outgoing).toEqual([])
}
test('M2 | 整表编辑、混合换行撤销、切换视图与重开不重复写回',async({},info)=>{
  const ui=await desktop(info)
  const prefix='\uFEFF---\r\nname: 编程\r\n---\n\n# 线程池\r\n\r\n'
  const suffix='\n\n[注释]: ./链接.md\r\n\r\n```js\nconst x = 1\n```\r\n'
  const source=prefix+'| A | B |\r| --- | --- |\n| 1 | 2 |'+suffix
  try{
    const path=await open(ui,source)
    const mode=ui.page.getByTestId('md-mode')
    await mode.selectOption('split')
    await ui.page.locator('.cm-line').filter({hasText:'| A | B |'}).click()
    await ui.click('edit-table')
    await expect(ui.page.locator('[data-cell="0-0"]')).toHaveValue('A')
    await button(ui,'向右合并').click()
    await ui.page.getByLabel('列宽',{exact:true}).fill('168')
    await ui.click('apply-table')
    await expect.poll(()=>readFile(path,'utf8')).toContain('colspan="2"')
    const edited=await readFile(path,'utf8')
    expect(edited).toContain('width="168"')
    expect(edited).toContain('A<br>B')
    expect(edited.startsWith(prefix)&&edited.endsWith(suffix)).toBe(true)
    const modifier=process.platform==='darwin'?'Meta':'Control'
    await ui.page.keyboard.press(modifier+'+z')
    await expect.poll(()=>readFile(path,'utf8')).toBe(source)
    await ui.page.keyboard.press(modifier+'+Shift+z')
    await expect.poll(()=>readFile(path,'utf8')).toBe(edited)
    const saved=await token(path)
    for(const view of ['ir','wysiwyg','source','split']){
      await mode.selectOption(view)
      if(view==='ir'||view==='wysiwyg')await expect(ui.page.locator('.vditor-'+view+':visible')).toContainText('线程池')
      else await expect(ui.page.locator('.cm-content')).toContainText('A<br>B')
    }
    await ui.click('close-tab')
    await ui.page.locator('.tree-list [title="本地试验.md"]').click()
    await expect(ui.page.locator('.vditor-ir:visible')).toContainText('线程池')
    await ui.click('edit-table')
    await ui.page.getByLabel('选择表格').selectOption('0')
    await expect(ui.page.getByLabel('列宽',{exact:true})).toHaveValue('168')
    await expect(ui.page.locator('[data-cell="0-0"]')).toHaveValue('A\nB')
    await button(ui,'拆分单元格').click()
    await expect(ui.page.locator('[data-cell="0-1"]')).toHaveValue('B')
    await ui.shot('table-reopen')
    await button(ui,'取消').click()
    await stable(ui,path,edited,saved)
  }finally{await ui.close()}
})
test('M2 | Office 剪贴板表格预览与取消不会改动原件',async({},info)=>{
  const ui=await desktop(info)
  const source='\uFEFF# 数据\r\n\r\n原文\n'
  try{
    const path=await open(ui,source)
    const original=await token(path)
    const body=ui.page.locator('.vditor-ir [contenteditable="true"]').first()
    for(const html of [
      '<table><tr><th>甲</th><th>乙</th></tr><tr><td>3</td><td>4</td></tr></table>',
      '<table><tr><td width="135" rowspan="2">甲</td><td>乙</td></tr><tr><td>4</td></tr></table>',
    ]){
      // Exercise Electron DOM paste handling with representative clipboard
      // payloads without replacing the computer's system clipboard.
      await body.evaluate((element,html)=>{
        const data=new DataTransfer()
        data.setData('text/html',html)
        data.setData('text/plain','甲\t乙\n3\t4')
        element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
      },html)
      await expect(ui.page.locator('[data-cell="0-0"]')).toHaveValue('甲')
      await expect(ui.page.locator('[data-cell]')).toHaveCount(html.includes('rowspan')?3:4)
      if(html.includes('rowspan'))await expect(ui.page.getByLabel('列宽',{exact:true})).toHaveValue('135')
      else{
        await button(ui,'下方插入行').click()
        await button(ui,'右侧插入列').click()
        await expect(ui.page.locator('[data-cell]')).toHaveCount(9)
        await button(ui,'删除行').click()
        await button(ui,'删除列').click()
        await expect(ui.page.locator('[data-cell]')).toHaveCount(4)
      }
      await button(ui,'取消').click()
    }
    await stable(ui,path,source,original)
  }finally{await ui.close()}
})
test('M10 | 设置检索、冲突提示、离线许可和布局重置保留文档',async({},info)=>{
  const ui=await desktop(info)
  const source='\uFEFF# 设置验证\r\n\r\n保留原文\n'
  try{
    const path=await open(ui,source)
    const original=await token(path)
    await button(ui,'设置').click()
    const search=ui.page.getByLabel('搜索设置')
    await search.fill('快捷键')
    await ui.click('shortcut-settings')
    const field=ui.page.getByLabel('切换侧栏快捷键')
    await field.selectOption('F')
    await expect(ui.page.getByRole('alert')).toContainText('全文检索')
    await expect(field).toHaveValue('L')
    await field.selectOption('O')
    await expect(field).toHaveValue('O')
    await button(ui,'完成').click()
    await search.fill('许可')
    await ui.click('licenses')
    await ui.page.getByLabel('搜索组件或许可').fill('Lucide')
    await button(ui,'Lucide-LICENSE.txt').click()
    await expect(ui.page.locator('.licenses pre')).toContainText('Copyright')
    await ui.shot('license')
    await ui.page.keyboard.press('Escape')
    await expect(ui.page.locator('dialog[open]')).toHaveCount(2)
    await ui.page.keyboard.press('Escape')
    await expect(ui.page.locator('dialog[open]')).toHaveCount(1)
    await search.fill('布局')
    await ui.page.getByText('重置布局',{exact:true}).click()
    await button(ui,'确认重置').click()
    await button(ui,'完成').click()
    const chord=(process.platform==='darwin'?'Meta':'Control')+'+Shift+o'
    await ui.page.keyboard.press(chord)
    await expect(ui.page.locator('.sidebar')).toBeHidden()
    await ui.page.keyboard.press(chord)
    await expect(ui.page.locator('.sidebar')).toBeVisible()
    await stable(ui,path,source,original)
  }finally{await ui.close()}
})
