import { describe, test, expect } from 'vitest'
import { schemas } from '@cool-note/contracts'
import { conflict, receipt41, sampleSave } from './protocol'
import { DatabaseSync } from 'node:sqlite'

describe('Protocol 1',()=>{
  test('versioned requests and correlated replies',()=>{
    const parse = (overrides: object) => schemas['document.save'].safeParse({...sampleSave,...overrides}).success
    expect(parse({})).toBe(true)
    for (const fields of [{protocol:2},{sessionId:''},{editSeq:-1},{opId:undefined},{docId:'../log'},{path:'/system'}]) expect(parse(fields)).toBe(false)
    expect(receipt41.requestId).toBe(sampleSave.requestId)
    expect(conflict).toMatchObject({ok:false,error:{operation:'document.save',code:'CONFLICT',retryable:false}})
  })
  test('native SQLite handles Chinese trigram searches',()=>{
    const db=new DatabaseSync(':memory:')
    try {
      db.exec("CREATE VIRTUAL TABLE notes USING fts5(body, tokenize='trigram')")
      db.prepare('INSERT INTO notes VALUES (?)').run(sampleSave.content)
      expect(db.prepare('SELECT body FROM notes WHERE notes MATCH ?').get('线程池')?.body).toBe(sampleSave.content)
    } finally { db.close() }
  })
})
