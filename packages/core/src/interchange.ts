import { randomUUID } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import { z } from 'zod'
import { graphSchema, type Graph, type GraphEdge, type GraphNode } from '@cool-note/contracts'
import { blank, card, pair, validGraph } from '../../contracts/src/model'
import { readArchive } from './archive'
import { fail, hash } from './files'

type Sheet = { name: string; graph: Graph }
type Warnings = Set<string>
const max = 32 * 1024 * 1024
const id = z.string().trim().min(1).max(256)
const label = z.string().max(512)
const text = z.string().max(256000)
const timestamp = z.string().refine(t => Number.isFinite(Date.parse(t)))
const format = 'cool-note-export'
const sessionFile = z.object({
  format: z.literal('session-connect-export'), formatVersion: z.literal(1), exportedAt: timestamp,
  icons: z.array(z.object({ id: z.string().uuid(), mime: z.enum(['image/png','image/jpeg','image/webp','image/svg+xml']),
    hash: z.string().regex(/^[a-f0-9]{64}$/), dataBase64: z.string().max(1_400_000) })).max(5000),
  canvases: z.array(z.object({
    id, name: label, createdAt: timestamp, revision: z.number().int().nonnegative(), lastSaveId: id.nullable(),
    viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().min(0.1).max(2) }),
    cards: z.array(z.object({ id, x: z.number(), y: z.number(), name: label.min(1), note: label,
      status: z.enum(['todo','doing','blocked','done']), iconId: id })).max(10000),
    edges: z.array(z.object({ id, a:id, b:id, label: z.string().max(20), direction: z.enum(['forward','backward','both']),
      activity: z.enum(['follow','off']).default('follow') })).max(50000),
  })).min(1).max(100),
})
const nativeFile = z.object({
  format: z.literal(format), formatVersion: z.literal(1),
  maps: z.array(z.object({ name: label, graph: graphSchema })).min(1).max(100)
})
const builtin = new Set(['claude-code','codex','antigravity','deepseek','workbuddy'])
function unique(ids: string[]) {
  if (new Set(ids).size !== ids.length) fail('INVALID_FORMAT')
}
function graphCheck(input: unknown) {
  const result = graphSchema.safeParse(input)
  if (!result.success || !validGraph(result.data)) fail('INVALID_FORMAT')
  return result.data
}
function json(bytes: Buffer) {
  if (bytes.length > max) fail('INVALID_FORMAT')
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
}

function icon(url: string, warnings: Warnings, expected?: string) {
  const match = /^data:image\/(png|jpeg|webp|svg\+xml);base64,([a-zA-Z0-9+/]+=*)$/.exec(url)
  if (!match) fail('INVALID_FORMAT')
  const bytes = Buffer.from(match[2], 'base64')
  const digest = hash(bytes)
  if (bytes.length > 1024 * 1024 || bytes.toString('base64') !== match[2] || (expected && expected !== digest)) fail('INVALID_FORMAT')
  if (match[1] === 'svg+xml') {
    warnings.add('已跳过未经清理的 SVG 图标。')
    return undefined
  }
  const head = bytes.subarray(0, 12).toString('hex')
  if ((match[1] === 'png' && !head.startsWith('89504e470d0a1a0a')) ||
      (match[1] === 'jpeg' && !head.startsWith('ffd8ff')) ||
      (match[1] === 'webp' && !(head.startsWith('52494646') && head.endsWith('57454250')))) fail('INVALID_FORMAT')
  return digest
}

function safeTitle(title: string, warnings: Warnings) {
  let name = title.trim().replace(/[\x00-\x1f\x7f\\/:]/g, '·').replace(/^\.+/, '') || '未命名脑图'
  while (Buffer.byteLength(name) > 250) name = Array.from(name).slice(0,-1).join('')
  if (name !== title) warnings.add('部分工作表名称已按本机文件名规则调整。')
  return name
}
function sessionMaps(input: unknown, warnings: Warnings): Sheet[] {
  const file = sessionFile.parse(input)
  unique(file.canvases.map(c => c.id))
  unique(file.icons.map(c => c.id))
  const icons = new Map<string, string>()
  for (const item of file.icons) {
    const url = 'data:' + item.mime + ';base64,' + item.dataBase64
    if (icon(url, warnings, item.hash)) icons.set(item.id, url)
  }
  return file.canvases.map(canvas => {
    unique([...canvas.cards, ...canvas.edges].map(c => c.id))
    const graph = blank()
    const ids = new Map<string,string>()
    graph.viewport = canvas.viewport
    for (const c of canvas.cards) {
      const node = card(c.name, { x:c.x, y:c.y })
      ids.set(c.id, node.id)
      node.note = c.note
      node.status = c.status
      if (icons.has(c.iconId)) {
        node.iconId = c.iconId
        ;(graph.icons ??= {})[c.iconId] = icons.get(c.iconId)!
      } else if (builtin.has(c.iconId)) node.iconId = c.iconId
      else warnings.add('找不到部分卡片的自定义图标，保留卡片内容。')
      graph.nodes.push(node)
    }
    graph.edges = canvas.edges.map(edge => ({ ...edge, id: randomUUID(), a: ids.get(edge.a)!, b: ids.get(edge.b)! }))
    return { name: canvas.name, graph: graphCheck(graph) }
  })
}

const relationship = z.object({ id, end1Id: id, end2Id: id, title: label.optional(),
  style: z.object({ properties: z.record(z.unknown()).optional() }).optional() })
const sheetSchema = z.object({ id, title: label.optional(), rootTopic: z.unknown(), relationships: z.array(relationship).max(50000).optional() })
const topicSchema = z.object({
  id, title: label.optional(), labels: z.array(label).max(100).optional(),
  notes: z.object({ plain: z.object({ content: text }).optional(), realHTML: z.object({ content: text }).optional() }).optional(),
  children: z.object({ attached: z.array(z.unknown()).optional(), detached: z.array(z.unknown()).optional() }).optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(), image: z.unknown(),
  markers: z.unknown(), href: z.unknown(), boundaries: z.unknown(), structureClass: z.string().optional()
})

function xmind(data: Buffer, warnings: Warnings): Sheet[] {
  const files = readArchive(data, 128 * 1024 * 1024, max, 5000)
  const content = files.get('content.json')
  if (!content) fail('INVALID_FORMAT')
  const sheets = z.array(sheetSchema).min(1).max(100).parse(json(content))
  unique(sheets.map(s => s.id))
  return sheets.map(sheet => {
    const graph = blank('tree')
    const ids = new Map<string,string>()
    function visit(input:unknown, parentId:string|null, depth:number) {
      if (depth > 200 || graph.nodes.length >= 10000) fail('INVALID_FORMAT')
      const topic = topicSchema.parse(input)
      if (ids.has(topic.id)) fail('INVALID_FORMAT')
      if (!topic.title?.trim()) warnings.add('空标题已标为“待补名称”。')
      const node = card(topic.title?.trim() || '待补名称', topic.position ?? { x: depth * 245, y: graph.nodes.length * 115 }, parentId)
      ids.set(topic.id, node.id)
      node.tags = topic.labels ?? []
      node.description = topic.notes?.plain?.content ?? topic.notes?.realHTML?.content.replace(/<[^>]+>/g, '') ?? ''
      if (topic.notes?.realHTML) warnings.add('富文本备注已转为纯文字。')
      if (topic.image || topic.href || topic.markers || topic.boundaries) warnings.add('XMind 的图片、超链接、图标或外框未导入，未访问外部资源。')
      graph.nodes.push(node)
      for (const child of topic.children?.attached ?? []) visit(child, node.id, depth + 1)
      for (const child of topic.children?.detached ?? []) {
        warnings.add('自由主题保留为独立节点，未推断父级。')
        visit(child, null, 0)
      }
    }
    visit(sheet.rootTopic, null, 0)
    const peers = new Set<string>()
    for (const line of sheet.relationships ?? []) {
      const a = ids.get(line.end1Id), b = ids.get(line.end2Id)
      if (!a || !b || a === b) fail('INVALID_FORMAT')
      if (peers.has(pair(a,b))) { warnings.add('相同端点的多重关系仅保留第一条。'); continue }
      peers.add(pair(a,b))
      const style = line.style?.properties
      const arrow = (s: unknown, fallback: boolean) => typeof s === 'string' ? !s.endsWith('.none') : fallback
      const start = arrow(style?.['line-start-class'],false), end = arrow(style?.['line-end-class'],true)
      const title = line.title ?? ''
      if (title.length > 20) warnings.add('超过 20 个字符的关系标签已缩短。')
      graph.edges.push({ id: randomUUID(), a, b, label: title.slice(0,20), activity: 'follow',
        direction: start ? (end ? 'both' : 'backward') : (end ? 'forward' : 'none') })
    }
    return { name: sheet.title || graph.nodes[0].name, graph: graphCheck(graph) }
  })
}

function prepare(maps: Sheet[], warnings: Warnings) {
  return maps.map(({ name, graph }) => {
    const copy = graphCheck(graph)
    if (copy.sync) warnings.add('已移除原图的笔记回写权限。')
    delete copy.sync
    const icons: Record<string,string> = Object.create(null)
    for (const node of copy.nodes) {
      delete node.source
      if (node.links.length) warnings.add('已省略原库引用和笔记定位上下文，请在当前库中重新关联。')
      node.links = []
      const url = node.iconId && Object.hasOwn(copy.icons ?? {}, node.iconId) ? copy.icons![node.iconId] : undefined
      if (url) {
        node.iconId = icon(url, warnings)
        if (node.iconId) icons[node.iconId] = url
      } else if (node.iconId && !builtin.has(node.iconId)) delete node.iconId
    }
    if (Object.keys(icons).length) copy.icons = icons
    else delete copy.icons
    return { name: safeTitle(name, warnings), graph: copy }
  })
}

export function parseMaps(data: Buffer): { maps: Sheet[]; warnings: string[] } {
  if (!data.length || data.length > max) fail('INVALID_FORMAT')
  try {
    const warnings: Warnings = new Set()
    let maps: Sheet[]
    if (data.subarray(0, 4).toString('hex') === '504b0304') maps = xmind(data, warnings)
    else {
      const input = json(data) as { format?: string }
      maps = input.format === 'session-connect-export' ? sessionMaps(input, warnings) : nativeFile.parse(input).maps
    }
    const result = prepare(maps, warnings)
    if (Buffer.byteLength(JSON.stringify(result)) > max) fail('INVALID_FORMAT')
    return { maps: result, warnings: [...warnings] }
  } catch { fail('INVALID_FORMAT') }
}

function families(graph: Graph) {
  const children = new Map<string | null, GraphNode[]>()
  for (const node of graph.nodes) {
    const siblings = children.get(node.parentId) ?? []
    siblings.push(node)
    children.set(node.parentId, siblings)
  }
  return (id: string|null) => children.get(id) ?? []
}
function textSheet({ name, graph }: Sheet, md: boolean) {
  const lines = [md ? '**' + name + '**' : name, '']
  const children = families(graph)
  function visit(node: GraphNode, depth: number) {
    const indent = '  '.repeat(md ? Math.max(0, depth - 6) : depth)
    const prefix = !md ? '' : depth < 6 ? '#'.repeat(depth + 1) + ' ' : '- '
    lines.push(indent + prefix + node.name)
    for (const detail of [node.note, node.description]) if (detail) lines.push(...detail.split('\n').map(l => indent + '  ' + l))
    for (const child of children(node.id)) visit(child, depth + 1)
  }
  const roots = children(null)
  for (const [index, node] of roots.entries()) {
    if ((index === 0 && graph.mode === 'free') || (index === 1 && graph.mode === 'tree')) lines.push(md ? '## 待整理' : '待整理')
    visit(node, 0)
  }
  const labels = new Map(graph.nodes.map(n => [n.id, n.name]))
  if (graph.edges.length) lines.push('', md ? '## 交叉关系' : '交叉关系')
  for (const edge of graph.edges) {
    const arrow = { forward: '→', backward: '←', both: '↔', none: '—' }[edge.direction]
    lines.push((md ? '- ' : '') + [labels.get(edge.a), arrow, labels.get(edge.b), edge.label].filter(Boolean).join(' '))
  }
  return lines.join('\n')
}
function xmindSheet({ name, graph }: Sheet) {
  const children = families(graph)
  const ids = new Map(graph.nodes.map(node => [node.id, randomUUID()]))
  const roots = children(null)
  if (!roots.length) fail('INVALID_FORMAT')
  function topic(node: GraphNode, depth = 0): object {
    if (depth > 200) fail('INVALID_FORMAT')
    const attached = children(node.id).map(n => topic(n, depth + 1))
    const detached = node === roots[0] ? roots.slice(1).map(n => topic(n)) : []
    const notes = [node.note,node.description].filter(Boolean).join('\n')
    return { id: ids.get(node.id), class: 'topic', title: node.name, labels: node.tags,
      ...(notes ? { notes: { plain: { content: notes } } } : {}),
      ...(attached.length || detached.length ? { children: { attached, detached } } : {}),
      ...(!node.parentId ? { position: { x: node.x, y: node.y } } : {}) }
  }
  function line(edge: GraphEdge) {
    const marker = (side: string) => 'org.xmind.arrowShape.' + ([side, 'both'].includes(edge.direction) ? 'triangle' : 'none')
    return { id: randomUUID(), class: 'relationship', end1Id: ids.get(edge.a), end2Id: ids.get(edge.b), title: edge.label,
      style: { id: randomUUID(), properties: { 'line-start-class': marker('backward'), 'line-end-class': marker('forward') } } }
  }
  return { id: randomUUID(), class: 'sheet', title: name, rootTopic: topic(roots[0]), relationships: graph.edges.map(line) }
}
function shareable(value: string) {
  return value.replace(/(?:file:\/\/|\/(?:Users|Volumes|private|home|tmp|var|Library|Applications)\/|[A-Za-z]:\\)[^\s)\]"']+/gi, '〔本机路径已省略〕')
}
export function encodeMaps(input: Sheet[], kind: 'json'|'xmind'|'md'|'txt'): Buffer {
  if (!input.length || input.length > 100) fail('INVALID_REQUEST')
  const maps = prepare(input, new Set())
  const stringify = (value: unknown) => JSON.stringify(value, (_key, val) =>
    typeof val === 'string' && !val.startsWith('data:image/') ? shareable(val) : val)
  let result: Buffer
  if (kind === 'json') result = Buffer.from(stringify({ format, formatVersion: 1, maps }))
  else if (kind === 'xmind') {
    const content = stringify(maps.map(xmindSheet))
    result = Buffer.from(zipSync({
      'content.json': strToU8(content),
      'metadata.json': strToU8(JSON.stringify({ creator: { name: 'Cool Note', version: '1' } })),
      'manifest.json': strToU8(JSON.stringify({ 'file-entries': { 'content.json': {}, 'metadata.json': {} } }))
    }))
  } else result = Buffer.from(shareable(maps.map(m => textSheet(m, kind === 'md')).join('\n\n') + '\n'))
  if (result.length > max) fail('INVALID_FORMAT')
  return result
}
