import { DOMParser } from '@xmldom/xmldom'
import { strToU8, zipSync } from 'fflate'
import { readArchive } from './archive'
import { fail, hash } from './files'

const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const pkg = 'http://schemas.openxmlformats.org/package/2006'
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

export function blankDocx() {
  const xml = (body: string) => strToU8(header + body)
  return Buffer.from(zipSync({
    '[Content_Types].xml': xml(`<Types xmlns="${pkg}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
      </Types>`),
    '_rels/.rels': xml(`<Relationships xmlns="${pkg}/relationships">
      <Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/_rels/document.xml.rels': xml(`<Relationships xmlns="${pkg}/relationships">
      <Relationship Id="rId1" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    'word/styles.xml': xml(`<w:styles xmlns:w="${w}">
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>
      <w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Songti SC"/><w:sz w:val="21"/></w:rPr></w:style></w:styles>`),
    'word/document.xml': xml(`<w:document xmlns:w="${w}" xmlns:r="${rel}"><w:body><w:p/>
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
      </w:sectPr></w:body></w:document>`),
  }))
}

function parse(bytes?: Buffer) {
  if (!bytes || bytes.length > 20 * 1024 * 1024) fail('INVALID_FORMAT')
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) fail('INVALID_FORMAT')
    return new DOMParser({ onError: () => fail('INVALID_FORMAT') }).parseFromString(source, 'application/xml')
  } catch { fail('INVALID_FORMAT') }
}

function inspect(bytes: Buffer) {
  const files = readArchive(bytes, 128 * 1024 * 1024, 32 * 1024 * 1024, 4096)
  const main = parse(files.get('word/document.xml'))
  const types = parse(files.get('[Content_Types].xml'))
  const root = parse(files.get('_rels/.rels'))
  if (main.documentElement?.localName !== 'document' || !main.getElementsByTagNameNS(w, 'body').length
    || !Array.from(types.getElementsByTagNameNS('*', 'Override')).some(o =>
      o.getAttribute('PartName') === '/word/document.xml' && o.getAttribute('ContentType')?.endsWith('wordprocessingml.document.main+xml'))
    || !Array.from(root.getElementsByTagNameNS('*', 'Relationship')).some(r =>
      r.getAttribute('Type') === rel + '/officeDocument' && r.getAttribute('Target')?.replace(/^\//, '') === 'word/document.xml')) {
    fail('INVALID_FORMAT')
  }
  const protectedParts = new Set<string>()
  const media = new Set<string>()
  let readOnly = false
  for (const [name, data] of files) {
    if (/^(?:_xmlsignatures\/|word\/(?:embeddings\/|charts\/|diagrams\/|activeX\/|vbaProject|printerSettings\/))|\.bin$/i.test(name)) readOnly = true
    if (/^word\/(?:header|footer|comments|footnotes|endnotes|numbering)/i.test(name)) protectedParts.add(name)
    if (name.startsWith('word/media/')) media.add(hash(data))
    if (name.endsWith('.rels')) {
      const relationships = parse(data)
      for (const r of Array.from(relationships.getElementsByTagNameNS('*', 'Relationship'))) {
        if (r.getAttribute('TargetMode') === 'External' && !r.getAttribute('Type')?.endsWith('/hyperlink')) readOnly = true
      }
    }
    if (name === 'word/settings.xml') {
      const settings = parse(data)
      if (settings.getElementsByTagNameNS(w, 'documentProtection').length || settings.getElementsByTagNameNS(w, 'writeProtection').length) readOnly = true
    }
  }
  if (main.getElementsByTagNameNS(w, 'altChunk').length || main.getElementsByTagNameNS(w, 'object').length) readOnly = true
  const counts = ['tbl', 'sectPr', 'drawing', 'pict', 'bookmarkStart', 'fldChar', 'footnoteReference', 'endnoteReference',
    'commentReference', 'ins', 'del', 'vMerge', 'gridSpan', 'headerReference', 'footerReference']
    .map(tag => main.getElementsByTagNameNS(w, tag).length)
  return { main, protectedParts, media, counts, readOnly }
}

export function docxText(bytes: Buffer) {
  const { main } = inspect(bytes)
  return Array.from(main.getElementsByTagNameNS(w, 'p'), p =>
    Array.from(p.getElementsByTagNameNS(w, 't'), t => t.textContent ?? '').join('')).join('\n')
}

export function openWord(bytes: Buffer) {
  if (bytes.length > 48 * 1024 * 1024) fail('INVALID_FORMAT')
  return { content: bytes.toString('base64'), encoding: 'DOCX', newline: '', protected: inspect(bytes).readOnly }
}

export function encodeWord(content: string, previous?: Buffer) {
  const bytes = Buffer.from(content, 'base64')
  if (bytes.toString('base64') !== content) fail('INVALID_FORMAT')
  const next = inspect(bytes)
  if (previous) {
    const old = inspect(previous)
    if (old.readOnly || next.readOnly || [...old.protectedParts].some(name => !next.protectedParts.has(name))
      || [...old.media].some(key => !next.media.has(key)) || old.counts.some((count, index) => count > next.counts[index])) {
      fail('READ_ONLY')
    }
  }
  return bytes
}
