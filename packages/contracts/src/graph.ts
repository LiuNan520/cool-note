import { z } from 'zod'

const uuid=z.string().min(1).max(160).regex(/^[a-zA-Z0-9_-]+$/)
const coordinate=z.number().finite().min(-1e7).max(1e7)
const point=z.object({x:coordinate,y:coordinate})
const color=z.string().regex(/^#[0-9a-f]{6}$/i)
const title=z.string().max(512)
const ref=z.object({
  id:uuid, docId:uuid, kind:z.enum(['file','selection','heading','paragraph','map','node']),
  nodeId:uuid.optional(), start:z.number().int().nonnegative().optional(), quote:z.string().max(64000).optional(),
  before:title.optional(), after:title.optional(), baseRev:z.number().int().nonnegative().optional()
}).strict()
export const graphNode = point.extend({
  id:uuid, name:title, note:z.string().max(4096), description:z.string().max(256000),
  parentId:uuid.nullable(), status:z.enum(['todo','doing','done','blocked']),
  tags:z.array(title).max(100), links:z.array(ref).max(2000),
  iconId:z.string().max(128).optional(), width:z.number().min(120).max(600).optional(),
  color:color.optional(), titleColor:color.optional(), borderColor:color.optional(), shape:z.enum(['rounded','rect','oval','circle','diamond','pill','text']).optional(),
  density:z.enum(['compact','normal','expanded']).optional(),
  lock:z.enum(['position','all']).optional(), folded:z.boolean().optional(), group:uuid.optional(),
  source:z.object({ ordinal:z.number().int().nonnegative(),baseline:title,level:z.number().int().min(1).max(9), pending:z.boolean().optional() }).optional()
}).strict()
export const graphEdge=z.object({
  id:uuid,a:uuid,b:uuid,label:z.string().max(20),direction:z.enum(['forward','backward','both','none']),
  activity:z.enum(['follow','off','always']),path:z.enum(['curve','line','step','smoothstep']).optional(),
  color:color.optional(),weight:z.number().min(1).max(8).optional(), dashed:z.boolean().optional()
}).strict()
const viewport=point.extend({zoom:z.number().min(0.1).max(2)})
const layout=z.enum(['左右发散','向右逻辑图','向左逻辑图','向下组织结构图','向上组织结构图','时间轴','鱼骨图'])
export const layouts=layout.options
export const graphSchema=z.object({
  mode:z.enum(['free','tree']), layout, nodes:z.array(graphNode).max(10000), edges:z.array(graphEdge).max(50000),
  viewport:viewport.optional(), treeViewport:viewport.optional(), minimap:z.boolean().optional(),
  treePositions:z.record(uuid,point).optional(),
  saved:z.array(z.object({name:title,mode:z.enum(['free','tree']),positions:z.record(uuid,point),layout,viewport:viewport.optional()})).max(50).optional(),
  groups:z.array(point.extend({id:uuid,name:title,width:coordinate,height:coordinate,color:color.optional(),collapsed:z.boolean().optional(),locked:z.boolean().optional(),region:z.boolean().optional(),parent:uuid.optional()})).max(1000).optional(),
  sync:z.object({docId:uuid,mode:z.enum(['independent','follow','both']),rev:z.number().int().nonnegative(),ignored:z.array(title).optional()}).optional(),
  icons:z.record(uuid,z.string().max(1450000).regex(/^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-zA-Z0-9+/]+=*$/)).optional()
}).strict()
export type Graph = z.infer<typeof graphSchema>
export type GraphNode = z.infer<typeof graphNode>
export type GraphEdge = z.infer<typeof graphEdge>
export type Link = z.infer<typeof ref>
export type Point = z.infer<typeof point>
