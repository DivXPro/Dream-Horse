import { defineConfig } from 'vitest/config'

// CI 的共享 runner(尤其 3 核 macOS)上,PDF 渲染/OCR 与图像链路测试会超过
// vitest 默认的 5s;这些用例本身有界,放宽到 20s 避免误杀。
export default defineConfig({
  test: {
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
})
