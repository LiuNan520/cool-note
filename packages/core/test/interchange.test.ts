import { randomUUID } from 'node:crypto'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { expect, test } from 'vitest'
import { blank, card } from '../../contracts/src/model'
import { hash } from '../src/files'
import { encodeMaps, parseMaps } from '../src/interchange'

function fixture() {
  const graph = blank('tree')
  const first = card('第一章', { x: 0, y: 0 })
  const a = card('小节甲', { x: 240, y: 50 }, first.id)
  const b = card('小节乙', { x: 240, y: 160 }, first.id)
  const detached = card('待分类', { x: -100, y: 200 })
  a.tags = ['学习']
  a.description = '段落正文'
  graph.nodes.push(first, a, b, detached)
  graph.edges.push({ id: randomUUID(), a: a.id, b: b.id, direction: 'backward', activity: 'follow', label: '先修' })
  return { graph, name: '学习记录' }
}

test('Cool Note JSON 重新导入保留画布内容和边，排除原件选文、路径和写权限', () => {
  const map = fixture()
  const node = map.graph.nodes[0]
  node.description = '临时地址 /Users/example/secret.md'
  node.links.push({ id: '引用'.length.toString(), docId: 'noteA', kind: 'selection', quote: '敏感文字', before: '定位标记' })
  node.source = { ordinal: 0, baseline: '私有草稿', level: 1 }
  map.graph.sync = { docId: 'noteA', rev: 3, mode: 'both' }
  for (const format of ['json', 'md', 'txt', 'xmind'] as const) {
    const bytes = encodeMaps([map], format)
    const text = format === 'xmind' ? Buffer.from(unzipSync(bytes)['content.json']).toString() : bytes.toString()
    expect(text).not.toMatch(/secret|敏感文字|定位标记|私有草稿|noteA|\/Users\//)
  }
  const file = encodeMaps([map], 'json')
  const result = parseMaps(file)
  expect(result.maps).toHaveLength(1)
  expect(result.maps[0].graph.edges).toHaveLength(1)
  expect(result.maps[0].graph.sync).toBeUndefined()
  expect(result.maps[0].graph.nodes[0].links).toEqual([])
  expect(map.graph.sync.mode).toBe('both')
  expect(node.links[0].quote).toBe('敏感文字')
  expect(() => parseMaps(Buffer.from(file.toString().replace('"formatVersion":1', '"formatVersion":2')))).toThrow('INVALID_FORMAT')
})

test('Session Connect v1 完整样本，按摘要合并重复图标，重分配 ID 并保持方向', () => {
  const icon = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8zwAAAgEBAScY42YAAAAASUVORK5CYII='
  const checksum = hash(Buffer.from(icon, 'base64'))
  const exportedAt = '2026-10-21T00:00:00Z'
  const icons = [0, 1].map(() => ({ id: randomUUID(), mime: 'image/png', hash: checksum, dataBase64: icon }))
  const cards = icons.map((image, i) => ({ id: 'card-' + i, x: i * 90, y: 17, iconId: image.id,
    name: '卡片' + i, note: '简介', status: 'doing' }))
  const line = { id: 'edge', a: cards[1].id, b: cards[0].id, direction: 'both', label: '连接', activity: 'off' }
  const canvas = { id: 'canvas-first', name: '原版画布', revision: 3, createdAt: exportedAt, lastSaveId: null,
    viewport: { x: 15, y: -50, zoom: 0.8 }, cards, edges: [line] }
  const read = () => parseMaps(Buffer.from(JSON.stringify({ format: 'session-connect-export',
    formatVersion: 1, exportedAt, icons, canvases: [canvas] })))
  const { graph } = read().maps[0]
  expect(graph.nodes[1]).toMatchObject({ x: 90, y: 17, status: 'doing', note: '简介', iconId: checksum })
  expect(graph.nodes[1].id).not.toBe(cards[1].id)
  expect(graph.edges[0]).toMatchObject({ a: graph.nodes[1].id, b: graph.nodes[0].id, direction: 'both', activity: 'off' })
  expect(graph.viewport).toEqual(canvas.viewport)
  expect(Object.keys(graph.icons!)).toEqual([checksum])
  line.a = 'missing'
  expect(read).toThrow('INVALID_FORMAT')
  line.a = cards[1].id
  icons[0].hash = '0'.repeat(64)
  expect(read).toThrow('INVALID_FORMAT')
})

test('XMind content.json 多工作表往返，子主题有序，自由主题不归并，备注和关联方向保留', () => {
  const sheets = [fixture(), { ...fixture(), name: '第二张' }]
  const result = parseMaps(encodeMaps(sheets, 'xmind'))
  expect(result.maps.map(m => m.name)).toEqual(['学习记录', '第二张'])
  const { nodes, edges } = result.maps[0].graph
  expect(nodes.map(n => n.name)).toEqual(['第一章', '小节甲', '小节乙', '待分类'])
  expect(nodes[1].parentId).toBe(nodes[0].id)
  expect(nodes[1].description).toBe('段落正文')
  expect(nodes[1].tags).toEqual(['学习'])
  expect(nodes[3].parentId).toBeNull()
  expect(edges[0]).toMatchObject({ a: nodes[1].id, b: nodes[2].id, direction: 'backward', label: '先修' })
  expect(result.warnings.join('')).toContain('自由主题')
  const invalid = Buffer.from(zipSync({ 'content.json': strToU8('[]'), '../不可用.txt': strToU8('无') }))
  expect(() => parseMaps(invalid)).toThrow('INVALID_FORMAT')
  expect(() => parseMaps(Buffer.from(zipSync({ 'content.xml': strToU8('<old/>') })))).toThrow('INVALID_FORMAT')
})

test('深层 Markdown 从第七层起使用列表，纯文本缩进，交叉关系另列', () => {
  const { graph, name } = fixture()
  for (let level = 3; level <= 8; level++) {
    graph.nodes.push(card('第' + level + '级', { x: level, y: level },
      level === 3 ? graph.nodes[1].id : graph.nodes.at(-1)!.id))
  }
  const md = encodeMaps([{ graph, name }], 'md').toString()
  const txt = encodeMaps([{ graph, name }], 'txt').toString()
  expect(md).toContain('###### 第6级\n- 第7级\n  - 第8级')
  expect(md).toContain('## 交叉关系\n- 小节甲 ← 小节乙 先修')
  expect(txt).toContain('待整理\n待分类')
  expect(txt).toContain('  小节甲')
})
