// Service-side timing only. Does not measure the time to an interactive result in Electron.
import {buildSync} from 'esbuild'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir,cpus} from 'node:os'
import {createRequire} from 'node:module'
import {performance} from 'node:perf_hooks'

const env=mkdtempSync(join(tmpdir(),'cool-note-measure-'))
const app=join(env,'bench.cjs')
const sessionId=crypto.randomUUID()
const round=ms=>Math.round(ms*100)/100
const docs=join(env,'学习')
let lib
try{
  buildSync({
    stdin:{contents:"export {Vault} from './packages/core/src/vault';export {extend} from './packages/extras/src/extension'", resolveDir:process.cwd()},
    bundle:true,platform:'node',target:'node24',format:'cjs',outfile:app,external:['electron']
  })
  const {Vault,extend}=createRequire(import.meta.url)(app)
  console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,cpu:cpus()[0].model,seed:'i % 40',samples:'service only / deterministic small UTF-8 text files'}))
  const make=(size)=>{
    mkdirSync(docs,{recursive:true})
    for(let i=0;i<size;i++){
      const dir=join(docs,'单元'+Math.floor(i/1000))
      if(i%1000===0)mkdirSync(dir,{recursive:true})
      writeFileSync(join(dir,'记录'+i+'.txt'),'第 '+i+' 篇\n'+(i%40===0?'线程池参数与阻塞队列':'基础笔记，日常练习。')+'\n')
    }
  }
  const run=(query)=>{
    const start=performance.now()
    const reply=extend(lib,'library.search',{protocol:1,sessionId,requestId:crypto.randomUUID(),query,quick:false})
    if(!reply.total||reply.failed)throw new Error('Benchmark result not usable')
    return round(performance.now()-start)
  }
  for(const size of [1e3,1e4,5e4,1e5]){
    make(size)
    const ts=performance.now()
    lib=new Vault(docs,join(env,'profiles'),'open','临时检索样本')
    const scanMs=round(performance.now()-ts)
    const coldMs=run('线程池')
    const queries=['线程池','队列','type:txt 阻塞队列']
    const hotMs=Array.from({length:30},(_,i)=>run(queries[i%queries.length]))
    console.log(JSON.stringify({size,scanMs,coldMs,queries,p95HotMs:hotMs.toSorted((a,b)=>a-b)[28],hotMs}))
    lib.close();lib=null
  }
}finally{
  lib?.close()
  rmSync(env,{recursive:true,force:true})
}
