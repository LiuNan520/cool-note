import {test,expect} from 'vitest'
import {blank,card,validGraph,connect} from '../../contracts/src/model'
import {arrange,wrap,membership,ungroup,translate} from './groups'
const box=(p:{x:number;y:number})=>({...p,width:180,height:60})
test('折叠多层组仅替换视图端点，解组还原子组和原连线',()=>{
  const [a,b,c]=[1,2,3].map(i=>card(String(i),{x:i*220,y:i*65}))
  const graph={...blank(),nodes:[a,b,c],edges:connect([],a.id,c.id)}
  const inner=wrap(graph,[a.id,b.id],box)
  const outer=wrap(inner.graph,[a.id,b.id,c.id],box)
  outer.group.collapsed=true
  const {members,collapsed}=membership(outer.graph)
  expect(members.get(outer.group.id)).toHaveLength(3)
  expect(collapsed.get(a.id)).toBe(outer.group.id)
  expect(collapsed.get(inner.group.id)).toBe(outer.group.id)
  const moved=translate(outer.graph,outer.group,{x:outer.group.x+80,y:outer.group.y})
  expect(moved.nodes[0].x).toBe(a.x+80)
  const result=ungroup(moved,outer.group)
  expect(validGraph(result)).toBe(true)
  expect(result.nodes[0].group).toBe(inner.group.id)
  expect(result.edges).toEqual(graph.edges)
  expect(result.groups?.[0].parent).toBeUndefined()
})
test('分区移动不移动节点，排布避开锁定项',()=>{
  const a=card('一',{x:3,y:7}),b=card('二',{x:203,y:100})
  const region=wrap({...blank(),nodes:[a,b]},[a.id,b.id],box,true)
  const next=translate(region.graph,region.group,{x:-30,y:-88})
  expect(next.nodes).toEqual([a,b])
  a.lock='position'
  expect(arrange([a,b],box,'左对齐')).toEqual({[b.id]:{x:3,y:100}})
})
