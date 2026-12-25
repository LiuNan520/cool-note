import type { BrowserWindow } from 'electron'
import { failure, type Method, type Reply } from '@cool-note/contracts'
export async function transfer(win:BrowserWindow,method:Method,req:unknown,root?:string):Promise<Reply<Method>> {
  return failure(method,(req as {requestId:string}).requestId,'CANCELLED')
}
