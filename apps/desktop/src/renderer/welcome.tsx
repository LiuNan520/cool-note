import { useEffect, useState } from 'react'
import { ArchiveRestore, ChevronRight, Clock3, Ellipsis, FolderOpen, FolderPlus, Layers, X } from 'lucide-react'
import type { DataOf, VaultSession } from '@cool-note/contracts'
import { restoreBackup } from '@cool-note/features'
import { Dialog, Tool, Popup, below, type Point } from '../../../../packages/ui/src/controls'
import { call, code, reason } from './bridge'

export function Welcome({ enter }: { enter: (vault: VaultSession) => void }) {
  const [recent, setRecent] = useState<DataOf<'vault.recent'>['items']>([])
  const [options, setOptions] = useState<{id:string; point:Point}>()
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    void call(window.coolNote.vault.recent, {}).then(r => setRecent(r.items)).catch(e => setError(reason(e)))
  }, [])
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [grant, setGrant] = useState<DataOf<'vault.choose'>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => { setCreating(false); setGrant(undefined); setError(''); setName('') }
  async function run(action: () => Promise<void>) {
    if (busy) return
    setError(''); setBusy(true)
    try { await action() }
    catch (e) { if (code(e) !== 'CANCELLED') setError(reason(e)) }
    finally { setBusy(false) }
  }
  async function choose(mode: 'create' | 'open') {
    const selected = await call(window.coolNote.vault.choose, { mode })
    if (mode === 'open') enter(await call(window.coolNote.vault.open, { mode, grantId: selected.grantId }))
    else { setGrant(selected); if (!name.trim()) setName(selected.displayName) }
  }
  async function create() {
    if (!grant || !name.trim()) return
    setGrant(undefined)
    enter(await call(window.coolNote.vault.open, { mode: 'create', grantId: grant.grantId, name: name.trim() }))
  }
  return <main className="start">
    <section><div className="start-content">
      <div className="app-mark"><Layers /></div>
      <h1>Cool Note</h1><p>笔记和脑图，都保存在你的 Mac 上。</p>
      <button className="start-action" data-testid="create-vault" disabled={busy} onClick={() => { setError(''); setCreating(true) }}>
        <FolderPlus/><span className="grow"><b>新建笔记库</b><small>选择一个空目录，开始写第一篇笔记</small></span><ChevronRight/>
      </button>
      <button className="start-action" data-testid="open-vault" disabled={busy} onClick={() => run(() => choose('open'))}>
        <FolderOpen/><span className="grow"><b>打开已有文件夹</b><small>保留原文件，在目录中使用 .coolnote 管理资料</small></span><ChevronRight/>
      </button>
      <button className="start-action" data-testid="restore-backup" disabled={busy} onClick={() => run(async () => {
        setRestored(await restoreBackup())
      })}>
        <ArchiveRestore/><span className="grow"><b>从备份恢复</b><small>使用 Cool Note 备份包还原笔记与脑图</small></span><ChevronRight/>
      </button>
      {restored && <p role="status">恢复完成。请点「打开已有文件夹」，选择恢复的目录。</p>}
      {!creating && error && <div className="notice error" role="alert">{error}<Tool label="关闭" onClick={() => setError('')}><X/></Tool></div>}
    </div></section>
    <section><div className="recent"><h2>最近打开</h2>
      {!recent.length && <div className="recent-empty"><Clock3/>尚未打开过笔记库</div>}
      {recent.map((r, i) => <div className="recent-item row" key={r.id}>
        <button className="grow" disabled={busy} onClick={() => run(async () => enter(await call(window.coolNote.vault.reopen,{id:r.id})))}>
          <Layers style={{color:['#7663b6','#3976c4','#229463'][i%3]}}/><b className="truncate">{r.name}</b>
        </button>
        <Tool label={'管理“' + r.name + '”'} onClick={e => setOptions({id:r.id, point:below(e.currentTarget)})}><Ellipsis/></Tool>
      </div>)}
      {options && <Popup point={options.point} close={() => setOptions(undefined)}>
        <button onClick={() => run(async () => {
          await call(window.coolNote.vault.forget,{id:options.id})
          setRecent(list => list.filter(r => r.id !== options.id))
        })}>从列表移除（保留磁盘文件）</button>
      </Popup>}
    </div></section>
    {creating && <Dialog title="新建笔记库" close={busy ? undefined : close}>
      <form onSubmit={e => { e.preventDefault(); void run(create) }}>
        <div className="fields">
          <p>为笔记库选择存放位置，之后可以直接在访达中打开。</p>
          <label>笔记库名称<input data-testid="vault-name" required maxLength={255} placeholder="例如，学习" value={name} onChange={e => setName(e.target.value)} /></label>
          <div><label htmlFor="directory">本地目录</label>
            <div className="row"><input id="directory" className="grow" readOnly value={grant?.displayName ?? ''} placeholder="请选择一个空目录"/>
              <button type="button" className="secondary" data-testid="choose-directory" disabled={busy} onClick={() => run(() => choose('create'))}>选择…</button>
            </div></div>
          {error && <div className="error" role="alert">{error}，请重新选择目录。</div>}
        </div>
        <footer><button type="button" className="secondary" disabled={busy} onClick={close}>取消</button>
          <button className="primary" data-testid="confirm-vault" disabled={busy || !name.trim() || !grant}>创建笔记库</button></footer>
      </form>
    </Dialog>}
  </main>
}
