/**
 * 名称/标题等自由文本只接受用户输入:关闭浏览器自动填充、自动更正、
 * 首字母大写与拼写检查,避免旧值或词典猜测混入创作内容。
 */
export const NO_SUGGESTIONS = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
} as const
