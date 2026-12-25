import { execFileSync } from 'node:child_process'
import { build as bundle } from 'esbuild'
import { build as render } from 'vite'
import { cp, readFile, writeFile, readdir, mkdir, realpath } from 'node:fs/promises'
import { resolve, join } from 'node:path'

await bundle({
  entryPoints: { main: 'apps/desktop/src/main/index.ts', preload: 'apps/desktop/src/preload/index.ts', service: 'apps/desktop/src/main/service.ts' },
  platform: 'node', target: 'node24', format: 'cjs', outdir: 'dist', outExtension: { '.js': '.cjs' },
  bundle: true, external: ['electron'], logLevel: 'info', legalComments: 'eof'
})
if (process.platform === 'darwin') {
  execFileSync('xcrun',['clang','-arch','arm64','-O2','packages/native/rename.c','-o','dist/cool-rename'],{stdio:'inherit'})
}
const out = resolve('dist/renderer')
await render({
  root: 'apps/desktop/src/renderer', base: './', configFile: false,
  resolve: { alias: {
    '@cool-note/contracts': resolve('packages/contracts/src/index.ts'),
    '@cool-note/features': resolve('packages/features/src/index.tsx')
  } },
  esbuild: { jsx: 'automatic', legalComments: 'eof' },
  build: {
    rollupOptions: {
      external: ['@superdoc/docx-engine'],
      output: { paths: { '@superdoc/docx-engine': './word-engine/docx-engine.es.js' } }
    },
    outDir: out, emptyOutDir: true, target: 'chrome148', reportCompressedSize: false, chunkSizeWarningLimit: 12000 }
})
// SuperDoc's published browser distribution includes its local worker assets.
const sd = await realpath('node_modules/superdoc')
const engine = await realpath(join(sd,'../@superdoc/docx-engine'))
await cp(join(engine,'dist-cdn'),join(out,'assets','word-engine'),{ recursive: true })
await cp('node_modules/vditor/dist', join(out,'vditor','dist'), { recursive: true, dereference: true,
  filter: file => !/\.(map|ts|md)$/.test(file) })
const notices = join(out, 'licenses')
await mkdir(notices, {recursive:true})
const seen = new Set()
const records = []
async function collect(path) {
  if(seen.has(path)) return
  seen.add(path)
  const pkg = JSON.parse(await readFile(join(path,'package.json'),'utf8'))
  const files = (await readdir(path,{withFileTypes:true})).filter(f=>f.isFile() && /(license|copying|notice|notices)(\.|$)/i.test(f.name))
  const dir = pkg.name.replaceAll('/','-') + '-' + pkg.version
  if(files.length) await mkdir(join(notices,dir),{recursive:true})
  for (const f of files) await cp(join(path,f.name),join(notices,dir,f.name))
  records.push([pkg.name, pkg.version, pkg.license || 'See package', pkg.repository?.url || pkg.homepage || 'https://www.npmjs.com/package/'+pkg.name, ...files.map(f=>dir+'/'+f.name)].join('  '))
  if(pkg.name==='electron')return
  for(const dep of Object.keys(pkg.dependencies??{})) {
    const target=await realpath(join(path,'..',pkg.name.startsWith('@')?'..':'',dep)).catch(()=>null)
    if(target) await collect(target)
  }
}
const manifest = JSON.parse(await readFile('package.json','utf8'))
for (const dep of Object.keys(manifest.devDependencies)) {
  if(!/^(@types|@playwright|typescript$|vite$|vitest$|esbuild$|electron-builder$)/.test(dep)) await collect(await realpath('node_modules/'+dep))
}
await cp('docs/design/v0.6/工作区图册/Lucide-LICENSE.txt',join(notices,'Lucide-LICENSE.txt'))
await cp('licenses/Session-Connect.txt',join(notices,'Session-Connect.txt'))
await writeFile(join(notices,'index.txt'), ['Cool Note '+manifest.version,'Session Connect  5cc0460  MIT  Session-Connect.txt','Lucide  Lucide-LICENSE.txt',...records.sort()].join('\n'))
