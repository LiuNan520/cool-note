import { _electron as electron, expect, type ElectronApplication, type Page, type TestInfo } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'

export async function desktop(info: TestInfo) {
  const root = await mkdtemp(join(tmpdir(), 'cool-note-'))
  const vault = join(root, '学习')
  await mkdir(vault)
  let app!: ElectronApplication
  let page!: Page
  const exceptions: string[] = []
  const outgoing: string[] = []
  async function start() {
    const env = { ...process.env } as Record<string,string>
    delete env.ELECTRON_RUN_AS_NODE
    app = await electron.launch({
      args: [resolve(process.env.COOL_NOTE_TEST_APP || '.'), '--user-data-dir=' + join(root, 'profile'), '--disable-gpu', '--disable-background-networking'],
      env, chromiumSandbox: process.platform !== 'linux', timeout: 20000
    })
    page = await app.firstWindow()
    if(env.COOL_NOTE_OFFLINE==='1'){
      await app.context().setOffline(true)
      await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false)
    }
    // Only automate the native chooser. Vault authorisation, preload, service and writes are real.
    await app.evaluate(({ dialog }, target) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target] })
    }, vault)
    page.on('pageerror', e => { exceptions.push(e.message); console.warn(e.message) })
    page.on('request', req => { if (/^https?:/.test(req.url())) outgoing.push(new URL(req.url()).hostname) })
    await expect(page.getByTestId('create-vault')).toBeVisible()
    expect(await page.evaluate(()=>[typeof window.coolNote, typeof (window as any).require, typeof (window as any).process])).toEqual(['object','undefined','undefined'])
  }
  async function create() {
    await click('create-vault')
    await page.getByTestId('vault-name').fill('学习')
    await click('choose-directory')
    await click('confirm-vault')
    await expect(page.getByTestId('new-entry')).toBeVisible()
  }
  const click = (testId: string) => page.getByTestId(testId).click({ timeout: 6000 })
  async function add(kind: string, name: string) {
    await click('new-entry')
    await click('new-' + kind)
    await page.getByTestId('entry-name').fill(name)
    await page.getByTestId('entry-name').press('Enter')
  }
  async function shot(name: string) {
    await page.screenshot({path:info.outputPath(name+'.png'), animations:'disabled'})
  }
  async function close() {
    if (!app) return
    if (page && !page.isClosed()) await shot('last-screen').catch(()=>{})
    const child = app.process()
    if (child.exitCode !== null || child.signalCode) return
    const exited = new Promise<void>(resolve=>child.once('exit',()=>resolve()))
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    try { await app.close(); await exited } finally { clearTimeout(timer) }
  }
  return { start, close, click, create, add, vault, root, shot,
    get app(){return app}, get page(){return page}, exceptions, outgoing }
}
