import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { fail, identity, readBytes, writeNew } from '../../../../packages/core/src/files'

export type Recent = { id: string; identity: string; name: string; vaultId: string; root: string }
const file = () => join(app.getPath('userData'), 'libraries.json')

export function recent(): Recent[] {
  try {
    const value = JSON.parse(readFileSync(file(), 'utf8'))
    return Array.isArray(value) ? value.filter(v => v && ['id', 'identity', 'name', 'vaultId', 'root']
      .every(k => typeof v[k] === 'string')) : []
  } catch { return [] }
}

function replace(items: Recent[]) {
  const staged = file() + '.' + randomUUID()
  writeNew(staged, JSON.stringify(items))
  renameSync(staged, file())
}

export function remember(record: Omit<Recent, 'id'>) {
  const items = recent()
  const same = items.find(v => v.root === record.root)
  replace([{ ...record, id: same?.id ?? randomUUID() }, ...items.filter(item => item !== same)].slice(0, 100))
}

export function forget(id: string) { replace(recent().filter(v => v.id !== id)) }

export function authorize(record: Recent | undefined) {
  if (!record) fail('NOT_FOUND')
  if (identity(record.root) !== record.identity) fail('OFFLINE')
  const data = readBytes(join(record.root, '.coolnote', 'manifest.json'), 16384)
  if (JSON.parse(data.bytes.toString()).vaultId !== record.vaultId) fail('OFFLINE')
  return record
}
