import { describe, expect, it } from 'vitest'
import { licenseIndex } from './license-index'

describe('离线许可清单',()=>{
  it('识别多个本地文件，排除仓库地址和目录外的路径',()=>{
    const source='Cool Note 1.0\nSession Connect  123  MIT  Session-Connect.txt\n@pkg/core  1.0  MIT  https://repo/LICENSE  @pkg-core-1.0/LICENSE  @pkg-core-1.0/NOTICE.md  ../LICENSE'
    const {title,items}=licenseIndex(source)
    expect(title).toBe('Cool Note 1.0')
    expect(items.map(i=>i.files)).toEqual([['Session-Connect.txt'],['@pkg-core-1.0/LICENSE','@pkg-core-1.0/NOTICE.md']])
  })
})
