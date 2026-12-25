import { test,expect } from '@playwright/test'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { desktop } from './desktop'

test('M1 | 保留未收录文件，三层目录、三种原件、改名与窗口隔离',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start()
    await writeFile(join(ui.vault,'原有.csv'),'保留')
    await ui.click('open-vault')
    for(const name of ['学习','Java','并发']){
      await ui.add('folder',name)
      await expect(ui.page.locator('.tree-list').getByText(name,{exact:true})).toBeVisible()
    }
    const nested=join(ui.vault,'学习/Java/并发')
    await ui.add('txt','记录')
    await ui.page.locator('.cm-content').first().click()
    await ui.page.keyboard.insertText('测试')
    await expect.poll(()=>readFile(join(nested,'记录.txt'),'utf8')).toBe('测试')
    await ui.click('close-tab')
    await ui.page.getByTitle('学习/Java/并发/记录.txt',{exact:true}).click({button:'right'})
    await ui.page.getByRole('menu').getByText('重命名').click()
    await ui.page.getByTestId('rename-entry').fill('重命名.txt')
    await ui.page.getByTestId('rename-entry').press('Enter')
    await expect(ui.page.getByTitle('学习/Java/并发/重命名.txt',{exact:true})).toBeVisible()
    expect(await readFile(join(nested,'重命名.txt'),'utf8')).toBe('测试')
    await ui.add('md','项目')
    await expect.poll(()=>readFile(join(nested,'项目.md'),'utf8').catch(()=>null)).toBe('')
    await ui.add('docx','会议')
    await expect.poll(async()=> (await readFile(join(nested,'会议.docx')).catch(()=>Buffer.alloc(0))).subarray(0,2).toString()).toBe('PK')
    expect(await readFile(join(ui.vault,'原有.csv'),'utf8')).toBe('保留')
    const invalid=await ui.page.evaluate(()=>window.coolNote.tree.listChildren({protocol:1,requestId:'a',sessionId:'stale-id',parentId:'root'}))
    expect(invalid).toMatchObject({ok:false,error:{code:'LEASE_EXPIRED'}})
    expect(ui.exceptions).toEqual([])
    expect(ui.outgoing).toEqual([])
  }finally{await ui.close()}
})
