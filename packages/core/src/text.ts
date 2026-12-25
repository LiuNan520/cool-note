import { fail } from './files'

export function decode(bytes: Buffer) {
  const bom = bytes.subarray(0,3).equals(Buffer.from([239,187,191]))
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (content.includes('\0')) fail('INVALID_FORMAT')
    const newline = content.includes('\r\n') ? 'CRLF' : content.includes('\r') ? 'CR' : 'LF'
    return { content, newline, encoding: bom ? 'UTF-8 BOM' : 'UTF-8' }
  } catch { fail('INVALID_FORMAT') }
}

export function encode(content: string, encoding = 'UTF-8') {
  const value = Buffer.from(content)
  if (value.toString() !== content || content.includes('\0') || value.length > 64 * 1024 * 1024 - 3) fail('INVALID_FORMAT')
  return encoding === 'UTF-8 BOM' ? Buffer.concat([Buffer.from([239,187,191]), value]) : value
}
