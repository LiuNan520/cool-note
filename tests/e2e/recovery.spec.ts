import { expect, test } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { desktop } from './desktop'

test('M10 | 本地服务被强制终止后保留输入和原租约，外部改写不被覆盖', async ({}, info) => {
  const ui = await desktop(info)
  const path = join(ui.vault, '恢复记录.txt')
  try {
    await ui.start()
    await ui.create()
    await ui.add('txt', '恢复记录')
    const editor = ui.page.locator('.cm-content').first()
    await editor.click()
    await ui.page.keyboard.insertText('第一版')
    await expect.poll(() => readFile(path, 'utf8')).toBe('第一版')
    await ui.page.evaluate(async () => {
      const response = await window.coolNote.system.initial({ protocol: 1, requestId: 'initial' })
      if (!response.ok || !response.data.session) throw new Error('未建立会话')
      const { sessionId, seq } = response.data.session
      window.coolNote.events.subscribe({ protocol: 1, requestId: 'observe', sessionId, afterSeq: seq }, event => {
        if (event.type === 'recovered' || event.type === 'service-down') {
          document.body.dataset[event.type === 'recovered' ? 'recovered' : 'offline'] = String(
            Number(document.body.dataset[event.type === 'recovered' ? 'recovered' : 'offline'] ?? 0) + 1)
        }
      })
    })
    const terminate = () => ui.app.evaluate(({ app }) => {
      const worker = app.getAppMetrics().find(m => m.type === 'Utility' && m.name === 'Cool Note Library')
      if (!worker) throw new Error('找不到当前测试应用的笔记库进程')
      process.kill(worker.pid, 'SIGKILL')
    })
    await ui.page.keyboard.press('ControlOrMeta+a')
    await ui.page.keyboard.insertText('恢复后的内容')
    await terminate()
    await expect(ui.page.locator('body')).toHaveAttribute('data-offline', '1')
    await expect(ui.page.locator('body')).toHaveAttribute('data-recovered', '1')
    await expect(editor).toContainText('恢复后的内容')
    await expect.poll(() => readFile(path, 'utf8')).toBe('恢复后的内容')
    await expect(ui.page.getByTestId('save-status')).toContainText('已保存')
    await ui.page.keyboard.press('ControlOrMeta+a')
    await ui.page.keyboard.insertText('本机尚未保存')
    await writeFile(path, '外部改写')
    await terminate()
    await expect(ui.page.locator('body')).toHaveAttribute('data-recovered', '2')
    await expect(ui.page.getByTestId('save-copy').first()).toBeVisible()
    await expect(editor).toContainText('本机尚未保存')
    expect(await readFile(path, 'utf8')).toBe('外部改写')
    await ui.click('save-copy')
    await ui.page.getByTestId('copy-name').fill('恢复副本')
    await ui.click('confirm-copy')
    await expect.poll(() => readFile(join(ui.vault,'恢复副本.txt'), 'utf8').catch(() => null)).toBe('本机尚未保存')
    expect(ui.exceptions).toEqual([])
    expect(ui.outgoing).toEqual([])
  } finally { await ui.close() }
})
