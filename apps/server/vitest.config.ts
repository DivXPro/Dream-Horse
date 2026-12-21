import { defineConfig } from 'vitest/config'

// CI 的共享 runner(尤其 3 核 macOS)上,PDF 渲染/OCR、图像链路与大资产准备
// 用例会超过 20s;这些用例本身有界,放宽到 60s 避免误杀。
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
