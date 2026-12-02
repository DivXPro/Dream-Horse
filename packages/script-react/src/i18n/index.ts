import { useSyncExternalStore } from 'react'
import type { CharacterGender, DramaPrimaryLanguage, TransitionKind } from '@dreamloom/script-core'
import { zhCN } from './locales/zh-CN.js'
import { en } from './locales/en.js'
import { es } from './locales/es.js'
import { fr } from './locales/fr.js'
import { ja } from './locales/ja.js'
import { ko } from './locales/ko.js'
import { pt } from './locales/pt.js'
import { ru } from './locales/ru.js'

/**
 * Label registry for the script editor package, mirroring the host-registration
 * style of `component-registry.ts`:
 *
 * - Editor chrome (placeholders, aria-labels, menu entries…) lives in the
 *   package's own dictionaries (`locales/zh-CN.ts` is the typed source,
 *   `locales/en.ts` the English mirror) and is read through `tEditor(key)`.
 * - Domain enum translations (character gender, transition descriptions) are
 *   injected by the host via `registerScriptLabels`; when the host registers
 *   nothing, or a key is missing, `tDomain` falls back to the package's static
 *   zh tables so the editor stays fully functional standalone.
 *
 * All reads are lazy: UI code resolves labels at render/handler time, and
 * `setScriptLanguage` notifies subscribers (see `useScriptLanguage`) so a
 * language switch re-renders React chrome without remounting the editor.
 * Non-React surfaces (ProseMirror plugin props, hover handlers) read the label
 * at their next invocation.
 */

export type ScriptLanguage = DramaPrimaryLanguage

/**
 * Host-injected domain enum translations, per language. The host typically
 * resolves these from its own i18n layer (keys like `gender.male` /
 * `transition.desc.cutTo` from script-core).
 */
export interface ScriptDomainLabels {
  gender: Record<CharacterGender, string>
  transitionDesc: Record<TransitionKind, string>
}

/** Package-static zh fallback for the domain tables (previous copy, verbatim). */
const ZH_DOMAIN_LABELS: ScriptDomainLabels = {
  gender: { male: '男', female: '女', other: '其他' },
  transitionDesc: {
    'cut-to': '直接切换镜头，最常规的转场',
    'dissolve-to': '前一画面渐隐，与后一画面渐显交叠',
    'fade-in': '画面从黑场中渐渐显现，多用于开场',
    'fade-out': '画面渐渐隐没至黑场，多用于结尾',
    'fade-to-black': '画面渐隐至全黑，再切入下一场',
    'jump-cut': '省略中间过程，同场景内时间跳跃',
    wipe: '新画面划过并取代旧画面',
    'match-cut': '以相似的形状或动作衔接镜头',
    'smash-cut': '毫无铺垫地突切到反差强烈的镜头',
  },
}

type Dictionary = typeof zhCN
type LabelLeaf = string | ((...args: never[]) => string)

/** Dot-path keys of the chrome dictionary, e.g. `'mention.category.all'`. */
export type EditorLabelKey = {
  [K in keyof Dictionary & string]: Dictionary[K] extends string
    ? K
    : Dictionary[K] extends (...args: never[]) => unknown
      ? K
      : `${K}.${EditorLabelKeyOf<Dictionary[K]>}`
}[keyof Dictionary & string]

type EditorLabelKeyOf<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends (...args: never[]) => unknown
      ? K
      : `${K}.${EditorLabelKeyOf<T[K]>}`
}[keyof T & string]

/** Value type at a dictionary dot-path. */
export type EditorLabelValue<K extends string> = K extends `${infer Head}.${infer Rest}`
  ? Head extends keyof Dictionary
    ? EditorLabelValueOf<Dictionary[Head], Rest>
    : never
  : K extends keyof Dictionary
    ? Dictionary[K]
    : never

type EditorLabelValueOf<T, P extends string> = P extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? EditorLabelValueOf<T[Head], Rest>
    : never
  : P extends keyof T
    ? T[P]
    : never

function flattenDictionary(
  dict: object,
  prefix: string,
  out: Record<string, LabelLeaf>,
): Record<string, LabelLeaf> {
  for (const [key, value] of Object.entries(dict)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (typeof value === 'string' || typeof value === 'function') {
      out[path] = value as LabelLeaf
    } else {
      flattenDictionary(value as object, path, out)
    }
  }
  return out
}

const ZH_FLAT = flattenDictionary(zhCN, '', {})
/** Per-language chrome tables; a missing key falls back to zh-CN. */
const FLAT: Record<ScriptLanguage, Record<string, LabelLeaf>> = {
  'zh-CN': ZH_FLAT,
  en: flattenDictionary(en, '', {}),
  ja: flattenDictionary(ja, '', {}),
  ru: flattenDictionary(ru, '', {}),
  fr: flattenDictionary(fr, '', {}),
  es: flattenDictionary(es, '', {}),
  pt: flattenDictionary(pt, '', {}),
  ko: flattenDictionary(ko, '', {}),
}

let currentLanguage: ScriptLanguage = 'zh-CN'
let hostLabels: Partial<Record<ScriptLanguage, ScriptDomainLabels>> = {}
// Bumped on every registration AND language change: useScriptLanguage uses it
// as the useSyncExternalStore snapshot so same-language re-registration (or
// label replacement) re-renders mounted consumers too, not just real switches.
let revision = 0
const listeners = new Set<() => void>()

const notify = () => {
  revision += 1
  for (const listener of listeners) listener()
}

/**
 * Register the host's domain enum translations by language.
 * Omitted tables/keys keep falling back to the package's static zh tables.
 * Later registrations replace earlier ones.
 */
export function registerScriptLabels(
  labels: Partial<Record<ScriptLanguage, ScriptDomainLabels>>,
): void {
  hostLabels = { ...labels }
  notify()
}

/** Switch the editor chrome language; notifies subscribers (React re-render). */
export function setScriptLanguage(lang: ScriptLanguage): void {
  if (lang === currentLanguage) return
  currentLanguage = lang
  notify()
}

/** Current language. The default is 'zh-CN' until the host switches. */
export function getScriptLanguage(): ScriptLanguage {
  return currentLanguage
}

/** Subscribe to language and domain-label changes. */
export function subscribeScriptLabels(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Registry revision: bumps on language switches and label registrations. */
export function getScriptLabelsRevision(): number {
  return revision
}

const getRevision = (): number => revision

/**
 * React binding: re-renders the caller whenever the language OR the registered
 * domain labels change (the snapshot is a revision counter, so same-language
 * re-registration re-renders too — labels resolve fresh on the next render).
 */
export function useScriptLanguage(): ScriptLanguage {
  useSyncExternalStore(subscribeScriptLabels, getRevision)
  return getScriptLanguage()
}

/**
 * Resolve a label in the requested language, defaulting to the editor chrome.
 */
export function tEditor<K extends EditorLabelKey>(key: K, language = currentLanguage): EditorLabelValue<K> {
  const fallback = key.startsWith('interaction.') && language !== 'zh-CN' ? FLAT.en : ZH_FLAT
  const value = FLAT[language][key as string] ?? fallback[key as string]
  return value as EditorLabelValue<K>
}

/**
 * Domain enum labels, resolved against the host's registration first and the
 * package's static zh tables otherwise.
 */
export const tDomain = {
  gender(value: CharacterGender): string {
    return hostLabels[currentLanguage]?.gender[value] ?? ZH_DOMAIN_LABELS.gender[value] ?? value
  },
  transitionDesc(kind: TransitionKind, language = currentLanguage): string {
    return (
      hostLabels[language]?.transitionDesc[kind] ??
      ZH_DOMAIN_LABELS.transitionDesc[kind] ??
      kind
    )
  },
}
