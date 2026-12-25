import { BrowserWindow, Menu } from 'electron'

export function installMenu(createWindow: () => void) {
  function command(label: string, key: string, name: string) {
    return { label, accelerator: 'CommandOrControl+' + key, click: () => {
      BrowserWindow.getFocusedWindow()?.webContents.send('cool:command', name)
    } }
  }
  const isMac = process.platform === 'darwin'
  const settings = command('设置…', ',', 'settings')
  const items: Electron.MenuItemConstructorOptions[] = []
  if (isMac) items.push({ label: 'Cool Note', submenu: [
    { role: 'about' }, { type: 'separator' }, settings, { type: 'separator' },
    { role: 'services' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { role: 'quit' },
  ] })
  items.push(
    { label: '文件', submenu: [
      command('新建笔记', 'N', 'new'), { label: '新建窗口', click: createWindow },
      command('快速打开…', 'P', 'quick'), command('保存', 'S', 'save'), { type: 'separator' },
      command('关闭标签页', 'W', 'closeTab'),
      { label: '关闭窗口', role: 'close', accelerator: 'CommandOrControl+Shift+W' },
      ...(!isMac ? [settings] : []),
    ] },
    { label: '编辑', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' },
      { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' },
      command('查找', 'F', 'find'), command('在笔记库中搜索…', 'Shift+F', 'search'),
    ] },
    { label: '显示', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu', label: '窗口' },
  )
  Menu.setApplicationMenu(Menu.buildFromTemplate(items))
}
