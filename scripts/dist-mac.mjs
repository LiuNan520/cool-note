import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('正式构建需使用 Apple Silicon Mac 及原生 Node。Linux 构建验证见 docs/engineering。')
}
function run(...args) {
  const result = spawnSync(args.shift(),args,{stdio:'inherit'})
  if(result.status !== 0)process.exit(result.status ?? 1)
}
run('pnpm','build')
run('pnpm','exec','electron-builder','--mac','pkg','--arm64','--publish','never')
const pkg = 'release/Cool Note.pkg'
run('pkgutil','--payload-files',pkg)
const sum = createHash('sha256').update(readFileSync(pkg)).digest('hex')
writeFileSync(pkg+'.sha256',sum+'  Cool Note.pkg\n')
