import { useState,useEffect } from 'react'
import { Archive, FolderSync, History, HardDrive } from 'lucide-react'
import type { AutoBackupStatus,RecoveryPoint } from '@cool-note/contracts'
import { uid } from '../../contracts/src/model'
import { invoke,message } from './controller'

export async function restoreBackup(){
  try {
    await invoke(window.coolNote.transfer.restore,{opId:uid()})
    return true
  }catch(e){
    if((e as Error).message==='CANCELLED')return false
    throw {code:(e as Error).message}
  }
}
export function Backup({sessionId,flush,run,notify}:{
  sessionId:string;flush:()=>Promise<boolean>;run:(fn:()=>Promise<unknown>)=>void;notify:(s:string)=>void
}){
  const [includeTrash,include]=useState(false)
  const [points,list]=useState<RecoveryPoint[]>([])
  const {transfer}=window.coolNote
  const [plan,update]=useState<AutoBackupStatus>()
  useEffect(()=>{
    let live=true
    const load=()=>run(async()=>{const r=await invoke(transfer.plan,{sessionId});if(live)update(r)})
    load()
    const timer=setInterval(load,3000)
    return ()=>{live=false;clearInterval(timer)}
  },[sessionId])
  const schedule=(action:'select'|'run'|'disable')=>run(async()=>{
    if(action!=='disable'&&!await flush())throw new Error('仍有内容未保存，请处理后再试。')
    const status=await invoke(transfer.schedule,{sessionId,opId:uid(),action,includeTrash})
    update(status)
    notify(action==='disable'?'已停用自动备份。':status.lastError?message(new Error(status.lastError)):'计划已更新。')
  })
  async function backup(incremental=false){
    if(!await flush())throw new Error('仍有内容未保存，请处理后再备份。')
    const payload={sessionId,opId:uid(),includeTrash}
    const r=incremental?await invoke(transfer.snapshot,payload):await invoke(transfer.backup,payload)
    notify(('created'in r&&!r.created?'内容未变，沿用上次恢复点':'备份完成并已校验')+' · '+r.count+' 项 · '+(r.bytes/1048576).toFixed(2)+' MB')
  }
  return <>
    <p>包含笔记原件、图片与附件、脑图、标签、关联和历史。其他未收录文件与本机草稿不在备份中。备份包为明文，请妥善保管。</p>
    <label className="check"><input type="checkbox" checked={includeTrash} onChange={e=>include(e.target.checked)}/>同时包含废纸篓</label>
    <div className="row"><button className="primary" data-testid="full-backup" onClick={()=>run(()=>backup())}><Archive/>创建完整备份</button>
      <button className="secondary" onClick={()=>run(()=>backup(true))}><FolderSync/>增量备份</button>
      <button className="secondary" onClick={()=>run(async()=>{const {items}=await invoke(transfer.points,{sessionId});list(items);notify('找到 '+items.length+' 个恢复点')})}><History/>查看恢复点</button>
    </div>
    <h3>每日自动备份</h3>
    <p>在应用运行时执行，启动和唤醒后补做。首次选择目录后立即检查。</p>
    {plan&&<><p>{plan.enabled?plan.location+' · '+(plan.includeTrash?'包含':'排除')+'废纸篓':'未启用'}
      {plan.running?' · 正在备份':plan.lastError?' · '+message(new Error(plan.lastError)):plan.lastAt?' · 上次检查 '+new Date(plan.lastAt).toLocaleString('zh-CN'):''}</p>
      <div className="row"><button className="secondary" data-testid="set-plan" disabled={plan.running} onClick={()=>schedule('select')}>{plan.enabled?'更改目录':'选择目录并启用'}</button>
        {plan.enabled&&<><button disabled={plan.running} onClick={()=>schedule('run')}>立即检查</button>
          <button disabled={plan.running} data-testid="disable-plan" onClick={()=>schedule('disable')}>停用</button></>}
      </div></>}
    {points.length>0&&<div className="result-list">{points.map(p=><div className="row" key={p.id}><div className="grow">
      {new Date(p.createdAt).toLocaleString('zh-CN')} · {p.count} 项{p.complete?'':' · 依赖缺失'}</div>
      <button disabled={!p.complete} onClick={()=>run(async()=>{
        const r=await invoke(transfer.mergePoint,{sessionId,opId:uid(),pointId:p.id});notify('独立备份已导出 · '+r.count+' 项')
      })}>合成为完整包</button>
      <button disabled={!p.complete} onClick={()=>run(async()=>{
        const r=await invoke(transfer.recoverPoint,{sessionId,opId:uid(),pointId:p.id});notify('已还原 '+r.count+' 项，请在启动页打开新目录。')
      })}>恢复到空目录</button></div>)}</div>}
    <p>请选择笔记库以外的目录。外接磁盘须保持连接，选择 iCloud Drive 时仅确认本机写入，云端进度请在访达中查看。</p>
    <button className="secondary" onClick={()=>run(async()=>{
      const {count}=await invoke(transfer.restore,{opId:uid()});notify('已还原 '+count+' 项，请在启动页打开新目录。')
    })}><HardDrive/>从完整包恢复到空目录</button>
  </>
}
