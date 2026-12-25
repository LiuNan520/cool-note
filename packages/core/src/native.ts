import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from './files'

/** Darwin exclusive move or atomic exchange. False selects the portable test path.
 * A packaged Mac must never fall back to overwriting when exchange is unavailable. */
export function nativeRename(mode: 'x' | 'n', from: string, to: string) {
  if (process.platform !== 'darwin' || !process.versions.electron) return false
  const packaged = join(process.resourcesPath, 'cool-rename')
  const helper = existsSync(packaged) ? packaged : join(__dirname, 'cool-rename')
  const run = spawnSync(helper, [mode, from, to], { stdio: 'ignore', timeout: 15000 })
  if (run.error || run.signal) fail('IO_ERROR')
  switch (run.status) {
    case 0: return true
    case 1: case 13: fail('PERMISSION_DENIED')
    case 2: fail('CONFLICT')
    case 17: fail('NAME_EXISTS')
    case 28: case 69: fail('NO_SPACE')
    case 18: case 30: case 45: case 102: fail('READ_ONLY')
    default: fail('IO_ERROR')
  }
}
