import { expect, test, type TestInfo } from '@playwright/test'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { desktop } from './desktop'

async function markdown(info: TestInfo, source: string) {
  const ui = await desktop(info)
  const path = join(ui.vault,'测试.md')
  await writeFile(path,source)
  await writeFile(join(ui.vault,'另一篇.txt'),'另一篇')
  await ui.start()
  await ui.click('open-vault')
  const note = ui.page.locator('.tree-list [title="测试.md"]')
  await note.click()
  const body = ui.page.locator('.vditor-ir [contenteditable="true"]').first()
  await body.click()
  return { ui, path, body, note }
}

test('即时渲染 | 本地图标可见，在无末尾换行的正文后插入表格并重开', async ({},info) => {
  const { ui, path, body, note } = await markdown(info,'')
  const page = ui.page
  try {
    const icons = page.locator('.vditor-toolbar [data-type] > svg:visible')
    const visible = () => icons.evaluateAll(items => items.filter(svg => (svg as SVGSVGElement).getBBox().width > 0).length)
    await expect.poll(visible).toBe(15)
    await page.keyboard.type('#123')
    await page.keyboard.press('Enter')
    await page.locator('.vditor-toolbar [data-type="table"]').click()
    await expect(body.locator('td')).toHaveCount(6)
    await expect.poll(() => readFile(path,'utf8')).toMatch(/^#123\n+\| col1 \| col2 \| col3 \|/)
    await expect(page.getByTestId('save-status')).toHaveText('已保存')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await ui.shot('toolbar-table')
    await ui.click('close-tab')
    await note.click()
    await expect(body.locator('td')).toHaveCount(6)
    await page.getByTestId('md-mode').selectOption('wysiwyg')
    await expect.poll(visible).toBe(15)
    expect(ui.outgoing).toEqual([])
    expect(ui.exceptions).toEqual([])
  } finally { await ui.close() }
})

test('原件保护 | 可切换文件，关闭后重开能恢复最新草稿，原文不变', async ({},info) => {
  // Vditor reformats a compact table. Replacing the entire rendered document
  // cannot be projected back as a unique source edit.
  const source = '|A|B|\n|---|---|\n|1|2|\n\n正文'
  const { ui, path, body, note } = await markdown(info,source)
  const page = ui.page
  try {
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText('待恢复')
    await expect(page.getByTestId('save-status')).toContainText('原件受保护')
    await page.locator('.tree-list [title="另一篇.txt"]').click()
    await expect(page.locator('.cm-content:visible')).toHaveText('另一篇')
    await page.locator('.tab [title="测试.md"]').click()
    await expect(body).toContainText('待恢复')
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.insertText('最新修改')
    await page.getByRole('button',{name:'关闭 测试.md'}).click()
    await expect(page.locator('.tab [title="测试.md"]')).toHaveCount(0)
    await note.click()
    await expect(page.locator('dialog pre')).toContainText('待恢复最新修改')
    await ui.click('confirm-copy')
    await expect.poll(() => readFile(join(ui.vault,'测试 - 恢复.md'),'utf8').catch(()=>'')).toContain('待恢复最新修改')
    expect(await readFile(path,'utf8')).toBe(source)
    expect(ui.exceptions).toEqual([])
    expect(ui.outgoing).toEqual([])
  } finally { await ui.close() }
})
