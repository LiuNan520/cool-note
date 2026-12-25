import { test, expect } from '@playwright/test'
import { readFile, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { desktop } from './desktop'
type UI=Awaited<ReturnType<typeof desktop>>
const button=(ui:UI,name:string)=>ui.page.getByRole('button',{name,exact:true})
async function output(ui:UI,dest:string){
  await ui.app.evaluate(({dialog},filePath)=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath})
  },dest)
}
async function input(ui:UI,...files:string[]){
  await ui.app.evaluate(({dialog},queue)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[queue.shift()!]})
  },files)
}
async function write(ui:UI,content:string){
  await ui.add('txt','并发编程')
  await ui.page.locator('.cm-content').first().click()
  await ui.page.keyboard.insertText(content)
  await expect.poll(()=>readFile(join(ui.vault,'并发编程.txt'),'utf8').catch(()=>null)).toBe(content)
}

test('M4–M5 | 编辑卡片、切换布局、保存、重开、选文关联与返回',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start();await ui.create()
    await ui.click('new-entry');await ui.click('new-map')
    await ui.page.getByTestId('map-name').fill('路线图')
    await ui.click('confirm-map')
    await ui.click('add-card')
    await ui.page.getByTestId('node-name').fill('任务队列')
    await button(ui,'进行中').click()
    await ui.click('mode');await ui.click('mode')
    await expect(ui.page.getByTestId('map-status')).toHaveText('已保存')
    await ui.shot('board')
    await button(ui,'关闭脑图').click()
    await ui.page.getByTitle('路线图',{exact:true}).first().click()
    await expect(ui.page.locator('.card-name')).toHaveText('任务队列')
    await button(ui,'关闭脑图').click()
    await write(ui,'线程池参数')
    await ui.page.keyboard.press('ControlOrMeta+a')
    await ui.click('link-note')
    await expect(ui.page.locator('dialog pre')).toHaveText('线程池参数')
    await ui.click('confirm-link')
    await expect(ui.page.getByTestId('node-name')).toHaveValue('线程池参数')
    await ui.shot('linked-card')
    await ui.page.locator('.map-panel .map-ref').first().click()
    await expect(ui.page.locator('.cm-content')).toContainText('线程池参数')
    await expect(button(ui,'返回「路线图」')).toBeVisible()
    await button(ui,'返回「路线图」').click()
    await expect(ui.page.getByTestId('node-name')).toHaveValue('线程池参数')
    expect(ui.outgoing).toEqual([]);expect(ui.exceptions).toEqual([])
  }finally{await ui.close()}
})

for (const revoked of [false,true]) test(revoked?'M6 | 另一窗口解除同步后拒绝过期回写':'M6–M7 | 短词检索、从编号标题生成脑图并核对标题回写',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start();await ui.create()
    const value='1 线程池\n记录任务队列\n1.1 核心参数\n2 线程安全'
    await write(ui,value)
    await ui.page.getByRole('button',{name:/全文检索/}).click()
    await ui.page.getByTestId('query').fill('队列')
    await expect(ui.page.locator('dialog .result')).toHaveCount(1)
    await ui.shot('search')
    await ui.page.locator('dialog .result').click()
    await ui.click('note-more');await button(ui,'从标题生成脑图').click()
    await ui.page.locator('dialog select').selectOption('both')
    await expect(ui.page.locator('dialog strong')).toContainText('3 个标题')
    await ui.click('confirm-map')
    await expect(ui.page.locator('.card-name')).toHaveCount(4)
    await ui.page.locator('.card-name').filter({hasText:'核心参数'}).click()
    await ui.page.getByTestId('node-name').fill('核心线程数')
    await ui.page.locator('.map-sync').click()
    await ui.shot('sync')
    if(revoked){
      const pending=ui.app.waitForEvent('window')
      await ui.app.evaluate(({Menu})=>Menu.getApplicationMenu()!.items.find(i=>i.label==='文件')!.submenu!.items.find(i=>i.label==='新建窗口')!.click())
      const other=await pending
      other.on('pageerror',e=>ui.exceptions.push(e.message))
      await other.getByTestId('open-vault').click()
      await other.getByTitle('并发编程 · 大纲',{exact:true}).first().click()
      await other.locator('.map-sync').click()
      await other.getByRole('button',{name:'解除同步',exact:true}).click()
      await expect(other.locator('dialog')).toHaveCount(0)
      await expect(other.getByTestId('map-status')).toHaveText('已保存')
      await expect(other.locator('.map-sync')).toHaveCount(0)
      await ui.page.bringToFront()
      await button(ui,'确认回写标题').click()
      await expect(ui.page.locator('dialog footer')).toContainText('原文未改动')
      expect(await readFile(join(ui.vault,'并发编程.txt'),'utf8')).toBe(value)
      expect(ui.exceptions).toEqual([])
      return
    }
    await button(ui,'确认回写标题').click()
    await expect.poll(()=>readFile(join(ui.vault,'并发编程.txt'),'utf8')).toBe(value.replace('核心参数','核心线程数'))
    await expect(ui.page.getByTestId('map-status')).toHaveText('已保存')
    await button(ui,'关闭脑图').click()
    expect(ui.outgoing).toEqual([]);expect(ui.exceptions).toEqual([])
  }finally{await ui.close()}
})

test('M8 | 通过桌面端备份、恢复至新目录并建立每日备份计划',async({},info)=>{
  const ui=await desktop(info)
  const dest=join(ui.root,'学习.coolbackup')
  const recovery=join(ui.root,'恢复'),store=join(ui.root,'备份')
  try{
    await ui.start();await ui.create()
    await write(ui,'备份用笔记')
    await mkdir(recovery);await mkdir(store)
    await output(ui,dest)
    await button(ui,'设置').click()
    await button(ui,'备份与恢复').click()
    await ui.click('full-backup')
    await expect(ui.page.locator('dialog footer')).toContainText('备份完成并已校验')
    await input(ui,dest,recovery)
    await button(ui,'从完整包恢复到空目录').click()
    await expect(ui.page.locator('dialog footer')).toContainText('已还原')
    expect(await readFile(join(recovery,'并发编程.txt'),'utf8')).toBe('备份用笔记')
    await input(ui,store)
    await ui.click('set-plan')
    await expect(ui.page.getByTestId('disable-plan')).toBeEnabled({timeout:12000})
    await expect.poll(async()=>(await readdir(store)).length).toBeGreaterThan(0)
    await ui.shot('backups')
    await ui.click('disable-plan')
    await expect(ui.page.getByTestId('disable-plan')).toHaveCount(0)
    expect(ui.outgoing).toEqual([]);expect(ui.exceptions).toEqual([])
  }finally{await ui.close()}
})

test('M9 | JSON 和 XMind 导出、导入预览及同名保留',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start();await ui.create()
    await ui.click('new-entry');await ui.click('new-map')
    await ui.click('confirm-map');await ui.click('add-card')
    await ui.page.getByTestId('node-name').fill('离线资料')
    for(const format of ['json','xmind']){
      const dest=join(ui.root,'画布.'+format)
      await output(ui,dest)
      await button(ui,'导入与导出').click()
      await button(ui,'结构与大纲').click()
      await ui.click('export-'+format)
      await expect(ui.page.locator('dialog footer')).toContainText('导出成功')
      expect((await readFile(dest)).length).toBeGreaterThan(70)
      await input(ui,dest)
      await button(ui,'导入脑图').click();await button(ui,'选择导入文件').click()
      await ui.shot('preview-'+format)
      await button(ui,'确认导入').click()
      await expect(ui.page.locator('dialog')).toHaveCount(0)
      await expect(ui.page.locator('.card-name').filter({hasText:'离线资料'})).toHaveCount(1)
    }
    await expect(ui.page.locator('.map-sidebar button[draggable=true]:visible')).toHaveCount(3)
    expect(ui.outgoing).toEqual([]);expect(ui.exceptions).toEqual([])
  }finally{await ui.close()}
})


test('M8 | 历史命名、标记重要与恢复副本不影响当前笔记',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start();await ui.create();await write(ui,'修改前')
    await ui.click('note-more');await button(ui,'历史版本').click()
    await ui.page.getByTestId('name-version').fill('第一份记录')
    await button(ui,'创建版本').click()
    await expect(ui.page.locator('dialog .result').filter({hasText:'第一份记录'})).toBeVisible()
    await button(ui,'取消重要标记').first().click()
    await button(ui,'关闭对话框').click()
    const text=ui.page.locator('.cm-content').first()
    await text.click();await ui.page.keyboard.press('ControlOrMeta+a')
    await ui.page.keyboard.insertText('最新修改')
    await expect.poll(()=>readFile(join(ui.vault,'并发编程.txt'),'utf8')).toBe('最新修改')
    await ui.click('note-more');await button(ui,'历史版本').click()
    await ui.page.locator('dialog .result').filter({hasText:'第一份记录'}).click()
    await expect(ui.page.locator('dialog pre')).toHaveText('修改前')
    await ui.shot('history')
    await button(ui,'恢复为副本').click()
    await expect(ui.page.locator('dialog')).toHaveCount(0)
    await expect.poll(()=>readdir(ui.vault)).toContainEqual(expect.stringContaining(' - 版本 '))
    const restored=(await readdir(ui.vault)).find(f=>f.includes(' - 版本 '))!
    expect(await readFile(join(ui.vault,restored),'utf8')).toBe('修改前')
    expect(await readFile(join(ui.vault,'并发编程.txt'),'utf8')).toBe('最新修改')
    expect(ui.exceptions).toEqual([])
  }finally{await ui.close()}
})

test('M4 / M9 | 编组与解组，真实图像、结构和 PDF 输出',async({},info)=>{
  const ui=await desktop(info)
  try{
    await ui.start();await ui.create()
    await ui.click('new-entry');await ui.click('new-map')
    await ui.page.getByTestId('map-name').fill('课程安排')
    await ui.click('confirm-map')
    for(const name of ['现代汉语','计算机基础','研究方法']){
      await ui.click('add-card')
      await ui.page.getByTestId('node-name').fill(name)
    }
    await button(ui,'进行中').click()
    await ui.page.keyboard.press('ControlOrMeta+a')
    await button(ui,'网格排列').click()
    await button(ui,'编组').click()
    await ui.page.locator('.map-panel').getByText('折叠分组',{exact:true}).click()
    await expect(ui.page.locator('.group-box small')).toContainText('3 个节点')
    await ui.shot('cluster')
    await ui.page.locator('.map-panel').getByText('展开分组',{exact:true}).click()
    await button(ui,'取消分组').click()
    await expect(ui.page.locator('.card-name')).toHaveCount(3)
    await button(ui,'导入与导出').click()
    for(const format of ['png','jpg','svg','pdf']){
      const path=join(ui.root,'课程安排.'+format)
      await output(ui,path)
      await ui.page.getByTestId('map-format').selectOption(format)
      await expect(ui.page.locator('.map-preview img').first()).toBeVisible()
      if(format==='pdf')await ui.shot('print-preview')
      await ui.click('export-map')
      await expect.poll(async()=>readFile(path).then(b=>b.length).catch(()=>0)).toBeGreaterThan(80)
      const data=await readFile(path)
      if(format==='pdf'){
        expect(data.subarray(0,5).toString()).toBe('%PDF-')
        expect(data.toString('latin1')).toMatch(/\/Type\s*\/Page\b/)
        await expect(ui.page.locator('.map-print-pages')).toHaveCount(0)
      }else if(format==='svg')expect(data.toString()).toContain('现代汉语')
      else expect(data.subarray(0,2).toString('hex')).toBe(format==='png'?'8950':'ffd8')
    }
    await button(ui,'结构与大纲').click()
    for(const format of ['md','txt']){
      const path=join(ui.root,'课程安排.'+format)
      await output(ui,path);await ui.click('export-'+format)
      await expect.poll(()=>readFile(path,'utf8').catch(()=>null)).toContain('现代汉语')
    }
    expect(ui.outgoing).toEqual([]);expect(ui.exceptions).toEqual([])
  }finally{await ui.close()}
})
