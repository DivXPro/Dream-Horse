import { describe, expect, test } from 'vitest'
import { markdownToOutlineDoc, outlineDocToMarkdown } from './outline-markdown.js'

describe('outline markdown', () => {
  test('旧纯文本大纲保留段落', () => {
    const text = '林萧发现旧怀表。\n\n他必须在天亮前找到失主。'
    expect(outlineDocToMarkdown(markdownToOutlineDoc(text))).toBe(text)
  })

  test('标题、加粗和列表往返保存为 Markdown', () => {
    const text = '## 雨夜码头\n\n林萧发现**停在十一点的怀表**。\n\n- 追查失主\n- 躲避跟踪'
    expect(outlineDocToMarkdown(markdownToOutlineDoc(text))).toBe(text)
  })

  test('一级至三级标题、引用与分割线往返保存', () => {
    const text = '# 第一集\n\n## 雨夜码头\n\n### 回忆\n\n> 不要回头。\n\n---\n\n1. 登船\n2. 离岸'
    expect(outlineDocToMarkdown(markdownToOutlineDoc(text))).toBe(text)
  })
})
