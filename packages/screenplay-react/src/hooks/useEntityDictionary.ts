import { useEffect, useReducer } from 'react'
import type { EntityDictionary } from '@dreamloom/screenplay-core'

/** 订阅外部字典变更并触发所在组件重渲染；返回传入的字典实例。 */
export function useEntityDictionary(dictionary: EntityDictionary): EntityDictionary {
  const [, bump] = useReducer((x: number) => x + 1, 0)
  useEffect(() => dictionary.subscribe(bump), [dictionary])
  return dictionary
}
