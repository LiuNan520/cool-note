import iconv from 'iconv-lite'
import { fail } from './files'

const utf8 = Buffer.from([239, 187, 191])
const le = Buffer.from([255, 254])
const be = Buffer.from([254, 255])

export function decode(bytes: Buffer, requested?: string) {
  const marker = bytes.subarray(0, 2)
  let encoding: string
  let content: string
  if (marker.equals(le) || marker.equals(be)) {
    encoding = marker.equals(le) ? 'UTF-16LE' : 'UTF-16BE'
    try { content = new TextDecoder(encoding, { fatal: true }).decode(bytes) }
    catch { fail('INVALID_FORMAT') }
  } else {
    try {
      if (requested === 'GB18030') throw new Error()
      encoding = bytes.subarray(0, 3).equals(utf8) ? 'UTF-8 BOM' : 'UTF-8'
      content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      if (requested === 'UTF-8') fail('INVALID_FORMAT')
      encoding = 'GB18030'
      content = iconv.decode(bytes, encoding)
    }
  }
  if (!encode(content, encoding).equals(bytes)) fail('INVALID_FORMAT')
  const newline = content.includes('\r\n') ? 'CRLF' : content.includes('\r') ? 'CR' : 'LF'
  return { content, newline, encoding }
}

export function encode(content: string, encoding = 'UTF-8') {
  const value = Buffer.from(content)
  if (value.toString() !== content || content.includes('\0')) fail('INVALID_FORMAT')
  let bytes: Buffer = value
  if (encoding === 'UTF-8 BOM') bytes = Buffer.concat([utf8, value])
  if (encoding === 'UTF-16LE' || encoding === 'UTF-16BE') {
    bytes = Buffer.concat([encoding === 'UTF-16LE' ? le : be, iconv.encode(content, encoding)])
  }
  if (encoding === 'GB18030') {
    bytes = iconv.encode(content, encoding)
    if (iconv.decode(bytes, encoding) !== content) fail('INVALID_FORMAT')
  }
  if (bytes.length > 64 * 1024 * 1024) fail('INVALID_FORMAT')
  return bytes
}
