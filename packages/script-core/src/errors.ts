/**
 * 剧目加载失败的分类错误。
 *
 * 界面要按原因给出不同提示(不存在 / 连不上 / 数据坏了),所以异常在库层
 * 就分好类,UI 只做 `instanceof` 判断,不再靠字符串猜。
 */

/** 服务端明确回答「这部剧目没注册」(/api/dramas 的 tenancy 404)。 */
export class DramaNotFoundError extends Error {
  readonly code = 'drama-not-found'

  constructor(readonly dramaId?: string) {
    super(dramaId ? `drama not found: ${dramaId}` : 'drama not found')
    this.name = 'DramaNotFoundError'
  }
}

/** 存档(快照)无法解析或校验失败:JSON 坏了、或字段不符合当前 schema。 */
export class DramaSnapshotInvalidError extends Error {
  readonly code = 'drama-snapshot-invalid'

  constructor(options?: { cause?: unknown }) {
    super('drama snapshot is invalid', options)
    this.name = 'DramaSnapshotInvalidError'
  }
}

/** 从 Fastify 错误体里取 `error.code`(非错误体返回 undefined)。 */
export function errorCodeFromBody(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const error = (body as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * 404 + `DRAMA_NOT_FOUND` 转成 `DramaNotFoundError`(剧目被删/从未注册);
 * 其它状态码原样返回,由调用方按既有方式报错。响应体用 clone 读取,不影响调用方。
 */
export async function throwIfDramaMissing(response: Response): Promise<void> {
  if (response.status !== 404) return
  const body = await response.clone().json().catch(() => undefined)
  if (errorCodeFromBody(body) === 'DRAMA_NOT_FOUND') throw new DramaNotFoundError()
}
