import { test, expect } from '@playwright/test'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { desktop } from './desktop'

for (const replace of [false,true]) test('M0 | 真实 TXT 建库、保存、重启并保留外部' + (replace?'替换':'原位改写'), async ({}, info) => {
  const ui = await desktop(info)
  const path = join(ui.vault, 'Java', '运行记录.txt')
  try {
    await ui.start()
    await ui.shot('welcome')
    await ui.create()
    await ui.add('folder','Java')
    await ui.add('txt','运行记录')
    const body = () => ui.page.locator('.cm-content').first()
    await body().click()
    await ui.page.keyboard.insertText('线程池参数')
    await expect.poll(()=>readFile(path,'utf8').catch(()=>null)).toBe('线程池参数')
    await expect(ui.page.getByTestId('save-status')).toContainText('已保存')
    await ui.shot('editor')
    await ui.click('close-tab')
    await ui.page.getByTitle('Java/运行记录.txt',{exact:true}).first().click()
    await expect(body()).toContainText('线程池参数')
    await ui.close()
    await ui.start()
    await ui.click('open-vault')
    await ui.page.getByText('Java',{exact:true}).first().click()
    await ui.page.getByTitle('Java/运行记录.txt',{exact:true}).first().click()
    await expect(body()).toContainText('线程池参数')
    await body().click()
    await ui.page.keyboard.press('ControlOrMeta+a')
    await ui.page.keyboard.insertText('内存乙')
    if (replace) {
      await writeFile(path+'.tmp','外部丙')
      await rename(path+'.tmp',path)
    } else await writeFile(path,'外部丙')
    await expect(ui.page.getByTestId('save-copy').first()).toBeVisible()
    await expect(body()).toContainText('内存乙')
    await ui.shot('conflict')
    await ui.click('save-copy')
    await ui.page.getByTestId('copy-name').fill('保留这份.txt')
    await ui.click('confirm-copy')
    await expect.poll(()=>readFile(join(ui.vault,'Java','保留这份.txt'),'utf8').catch(()=>null)).toBe('内存乙')
    expect(await readFile(path,'utf8')).toBe('外部丙')
    expect(ui.exceptions).toEqual([])
    expect(ui.outgoing).toEqual([])
  } finally { await ui.close() }
})
