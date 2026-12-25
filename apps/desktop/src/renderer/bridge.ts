import type { ApiError, ErrorCode } from '@cool-note/contracts'

const messages: Partial<Record<ErrorCode, string>> = {
  CONFLICT: '检测到外部修改', LEASE_EXPIRED: '当前编辑权限已过期', OFFLINE: '笔记库目录已离线',
  NO_SPACE: '磁盘空间不足', READ_ONLY: '文件只读', PERMISSION_DENIED: '没有访问权限，请重新授权',
  NAME_EXISTS: '名称已存在，请换个名称', UNSAFE_PATH: '名称或目录不可用', INVALID_FORMAT: '文件格式不支持或已损坏',
  SERVICE_DOWN: '本地服务暂不可用', NOT_FOUND: '找不到文件或目录', IO_ERROR: '读写文件时出错',
  INVALID_REQUEST: '请求无效，请检查输入', OP_MISMATCH: '操作信息不匹配', BUSY: '操作正在进行，请稍后重试',
}
export const code = (e: unknown) => (e as Partial<ApiError> | null)?.code
export const reason = (e: unknown) => messages[code(e)!] || '操作未完成，请重试'
export const id = () => crypto.randomUUID()
export const envelope = () => ({ protocol: 1 as const, requestId: id() })
type Envelope = ReturnType<typeof envelope>
type Result<T> = { protocol: number; requestId: string } & ({ ok: true; data: T } | { ok: false; error: ApiError })

export async function call<R extends { protocol: 1; requestId: string }, T>(
  fn: (request: R) => Promise<Result<T>>, params: Omit<R, keyof Envelope>,
): Promise<T> {
  const head = envelope()
  const result = await fn({ ...head, ...params } as R)
  if (result.protocol !== 1 || result.requestId !== head.requestId) throw { code: 'OP_MISMATCH' }
  if (!result.ok) throw result.error
  return result.data
}
