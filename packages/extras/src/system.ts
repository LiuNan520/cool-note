import { dialog, type BrowserWindow } from 'electron'
import { existsSync, realpathSync } from 'node:fs'
import { basename,dirname,join } from 'node:path'
import { failure,success,schemas,type Method,type Reply } from '@cool-note/contracts'
import { parseMaps, encodeMaps } from '../../core/src/interchange'
import { createBackup,restoreBackup } from '../../core/src/backup'
import { createPoint, listPoints, restorePoint, exportPoint } from '../../core/src/incremental'
import { fail, errorCode, readBytes, safeName,writeNew } from '../../core/src/files'

// Native pickers remain bound to the originating top-level window. No path
// supplied by a renderer can become an OS read or write target.
async function choose(win:BrowserWindow,title:string,extensions?:string[]){
  const r=await dialog.showOpenDialog(win,{title,properties:extensions?['openFile']:['openDirectory','createDirectory'],
    filters:extensions?[{name:title,extensions}]:undefined})
  if(r.canceled||r.filePaths.length!==1||win.isDestroyed())fail('CANCELLED')
  return realpathSync.native(r.filePaths[0])
}
async function output(win:BrowserWindow,title:string,name:string,extension:string){
  const r=await dialog.showSaveDialog(win,{title,defaultPath:safeName(name)+'.'+extension,filters:[{name:title,extensions:[extension]}]})
  if(r.canceled||!r.filePath||win.isDestroyed())fail('CANCELLED')
  const file=safeName(basename(r.filePath))
  const path=join(realpathSync.native(dirname(r.filePath)),file.toLowerCase().endsWith('.'+extension)?file:file+'.'+extension)
  if(existsSync(path))fail('NAME_EXISTS')
  return path
}
const directory=(win:BrowserWindow)=>choose(win,'选择库外的增量备份文件夹')
const empty=(win:BrowserWindow)=>choose(win,'选择用于恢复的空文件夹')
export async function transfer(win:BrowserWindow,method:Method,req:unknown,root?:string):Promise<Reply<Method>>{
  const {requestId}=schemas[method].parse(req)
  try{
    if(method==='transfer.restore'){
      const source=await choose(win,'选择 Cool Note 备份包',['coolbackup'])
      return success(method,requestId,await restoreBackup(source,await empty(win)))
    }
    if(!root)fail('LEASE_EXPIRED')
    switch(method){
      case 'transfer.backup':{
        const {includeTrash}=schemas[method].parse(req)
        const target=await output(win,'创建完整备份','Cool Note '+new Date().toISOString().slice(0,10),'coolbackup')
        return success(method,requestId,await createBackup(root,target,includeTrash))
      }
      case 'transfer.snapshot':{
        const {includeTrash}=schemas[method].parse(req)
        return success(method,requestId,await createPoint(root,await directory(win),includeTrash))
      }
      case 'transfer.points':return success(method,requestId,{items:listPoints(await directory(win))})
      case 'transfer.recoverPoint':{
        const {pointId}=schemas[method].parse(req)
        return success(method,requestId,restorePoint(await directory(win),pointId,await empty(win)))
      }
      case 'transfer.mergePoint':{
        const {pointId}=schemas[method].parse(req)
        return success(method,requestId,exportPoint(await directory(win),pointId,
          await output(win,'导出独立备份','Cool Note '+pointId.slice(0,8),'coolbackup')))
      }
      case 'transfer.import':{
        const file=await choose(win,'导入脑图',['json','xmind'])
        return success(method,requestId,{name:basename(file),...parseMaps(readBytes(file).bytes)})
      }
      case 'transfer.encode':{
        const { maps,format }=schemas[method].parse(req)
        return success(method,requestId,{data:encodeMaps(maps,format).toString('base64')})
      }
      case 'transfer.export':{
        const {name,format,data}=schemas[method].parse(req)
        const target=await output(win,'导出脑图',name,format)
        const bytes=format==='pdf'?await win.webContents.printToPDF({printBackground:true,preferCSSPageSize:true,displayHeaderFooter:false,margins:{top:0,right:0,bottom:0,left:0}}):Buffer.from(data,'base64')
        if(!bytes.length)fail('INVALID_FORMAT')
        writeNew(target,bytes)
        return success(method,requestId,{done:true})
      }
      case 'transfer.print':{
        await new Promise<void>((resolve,reject)=>win.webContents.print({silent:false,printBackground:true,margins:{marginType:'none'}},ok=>{
          if(ok)resolve()
          else reject(new Error('print cancelled'))
        }))
        return success(method,requestId,{done:true})
      }
      default:fail('INVALID_REQUEST')
    }
  }catch(e){return failure(method,requestId,e instanceof Error&&e.message==='print cancelled'?'CANCELLED':errorCode(e))}
}
