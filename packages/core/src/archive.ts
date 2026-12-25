import { crc32, inflateRawSync } from 'node:zlib'
import { fail, key } from './files'

/** Read only bounded, ordinary ZIP members. Never materialize paths from an unchecked archive. */
export function readArchive(bytes: Buffer, maximum: number, maxEntry: number, maxCount: number) {
  try {
    const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
    if (end < 0 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length || bytes.readUInt32LE(end + 4)) fail('INVALID_FORMAT')
    const count = bytes.readUInt16LE(end + 10)
    let pos = bytes.readUInt32LE(end + 16)
    const start = pos
    if (!count || count > maxCount || end !== pos + bytes.readUInt32LE(end + 12)) fail('INVALID_FORMAT')
    const files = new Map<string, Buffer>()
    const keys = new Set<string>()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let total = 0
    for (let i = 0; i < count; i++) {
      if (bytes.readUInt32LE(pos) !== 0x02014b50) fail('INVALID_FORMAT')
      const flags = bytes.readUInt16LE(pos + 8)
      const method = bytes.readUInt16LE(pos + 10)
      const checksum = bytes.readUInt32LE(pos + 16)
      const packed = bytes.readUInt32LE(pos + 20)
      const length = bytes.readUInt32LE(pos + 24)
      const nameLength = bytes.readUInt16LE(pos + 28)
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength))
      const type = bytes.readUInt16LE(pos + 40) & 0xf000
      const offset = bytes.readUInt32LE(pos + 42)
      pos += 46 + nameLength + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32)
      total += length
      if (flags & 1 || ![0, 8].includes(method) || ![0, 0x8000, 0x4000].includes(type)
        || total > maximum || length > maxEntry || name.length > 2048) fail('INVALID_FORMAT')
      const trimmed = name.replace(/\/$/, '')
      const parts = trimmed.split('/')
      if (/[:\\\x00-\x1f\x7f]/.test(name) || parts.length > 100 || parts.some(n => !n || n === '.' || n === '..')
        || keys.has(key(trimmed))) fail('UNSAFE_PATH')
      keys.add(key(trimmed))
      if (bytes.readUInt32LE(offset) !== 0x04034b50 || bytes.readUInt16LE(offset + 8) !== method
        || bytes.readUInt16LE(offset + 6) !== flags || bytes.readUInt16LE(offset + 26) !== nameLength
        || name !== decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength))) fail('INVALID_FORMAT')
      const data = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28)
      if (data + packed > start) fail('INVALID_FORMAT')
      const compressed = bytes.subarray(data, data + packed)
      const value = method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: Math.max(1, length) })
      if (value.length !== length || crc32(value) !== checksum) fail('INVALID_FORMAT')
      if (!name.endsWith('/')) files.set(name, value)
    }
    if (pos !== end) fail('INVALID_FORMAT')
    return files
  } catch (e) {
    if ((e as Error).message === 'UNSAFE_PATH') fail('UNSAFE_PATH')
    fail('INVALID_FORMAT')
  }
}
