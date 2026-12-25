import { test,expect } from '@playwright/test'
import { readFile,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { docxText } from '../../packages/core/src/word'
import { desktop } from './desktop'

test('M2 | 切换四种视图不改原文，源码只改一句',async({},info)=>{
  const ui=await desktop(info)
  const path=join(ui.vault,'笔记.md')
  const source='\uFEFF---\r\nname: 示例\r\n---\n\n# 并发编程\r\n\r\n旧句子\n\n```js\nconst id=7\n```\r\n'
  await writeFile(path,source)
  try{
    await ui.start()
    await ui.click('open-vault')
    await ui.page.locator('.tree-list [title="笔记.md"]').click()
    const mode=ui.page.getByTestId('md-mode')
    await expect(ui.page.locator('.vditor-ir:visible')).toContainText('并发编程')
    for(const value of ['wysiwyg','split','ir','source']){
      await mode.selectOption(value)
      if(value==='ir'||value==='wysiwyg')await expect(ui.page.locator('.vditor-'+value+':visible')).toContainText('并发编程')
      else await expect(ui.page.locator('.cm-content').first()).toContainText('旧句子')
    }
    expect(await readFile(path,'utf8')).toBe(source)
    await ui.page.locator('.cm-line').filter({hasText:'旧句子'}).click({position:{x:10,y:8}})
    await ui.page.keyboard.press('Home')
    await ui.page.keyboard.press('Shift+End')
    await ui.page.keyboard.insertText('线程池参数')
    await expect.poll(()=>readFile(path,'utf8')).toBe(source.replace('旧句子','线程池参数'))
    expect(ui.exceptions).toEqual([])
    expect(ui.outgoing).toEqual([])
    await ui.shot('md')
  }finally{await ui.close()}
})

test('M3 | 本地 SuperDoc 输入、存盘、重开和切换视图',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start()
    await ui.create()
    await ui.add('docx','离线文档')
    const layout=ui.page.getByTestId('word-layout')
    await expect(layout).toBeEnabled({timeout:15000})
    await ui.shot('docx-blank')
    const box=await ui.page.locator('.word-host').boundingBox()
    if(!box)throw Error('Word 视图尚未就绪')
    await ui.page.mouse.click(box.x+box.width/2,box.y+130)
    await ui.page.keyboard.insertText('离线编辑中文')
    const path=join(ui.vault,'离线文档.docx')
    await expect.poll(async()=>docxText(await readFile(path)),{timeout:12000}).toContain('离线编辑中文')
    const edited=await readFile(path)
    await ui.click('word-toolbar')
    await ui.click('word-layout')
    await expect(layout).toBeEnabled({timeout:12000})
    await ui.click('close-tab')
    await ui.page.locator('.tree-list [title="离线文档.docx"]').click()
    await expect(layout).toBeEnabled({timeout:12000})
    await expect(ui.page.locator('.word-host [data-role=v2-stage]')).toBeVisible()
    expect((await readFile(path)).equals(edited)).toBe(true)
    expect(ui.exceptions).toEqual([])
    expect(ui.outgoing).toEqual([])
    await ui.shot('docx')
  }finally{await ui.close()}
})
