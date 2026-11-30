import type { Language } from '@/i18n/config'
import { allLocales, base } from '@/config'
import { getLangFromPath, getLangRouteParam, getNextGlobalLang, getPathWithinLocale } from '@/i18n/lang'
import { taxonomySlug } from '@/utils/taxonomy'

/**
 * Get path to a specific tag page with language support
 *
 * @param tagName Tag name
 * @param lang Current language code
 * @returns Path to tag page
 */
export function getTagPath(tagName: string, lang: Language): string {
  return getLocalizedPath(`/tags/${taxonomySlug(tagName)}/`, lang)
}

/**
 * Get path to a specific post page with language support
 *
 * @param slug Post slug
 * @param lang Current language code
 * @returns Path to post page
 */
export function getPostPath(slug: string, lang: Language): string {
  return getLocalizedPath(`/posts/${slug}/`, lang)
}

/**
 * Generate localized path based on current language
 *
 * @param path Path to localize
 * @param currentLang Current language code
 * @returns Localized path with language prefix
 */
export function getLocalizedPath(path: string, currentLang?: Language) {
  const normalizedPath = path.replace(/^\/|\/$/g, '')
  const lang = currentLang ?? getLangFromPath(path)

  const prefix = getLangRouteParam(lang)
  const segments = [prefix, normalizedPath].filter(Boolean)
  return segments.length ? `${base}/${segments.join('/')}/` : `${base}/`
}

/**
 * Build path for next language
 *
 * @param currentPath Current page path
 * @param nextLang Next language code to switch to
 * @returns Path for next language
 */
export function getNextLangPath(currentPath: string, nextLang: Language): string {
  const pagePath = getPathWithinLocale(currentPath)
  return getLocalizedPath(pagePath, nextLang)
}

/**
 * Get next language path from global language list
 *
 * @param currentPath Current page path
 * @returns Path for next language
 */
export function getNextGlobalLangPath(currentPath: string): string {
  const currentLang = getLangFromPath(currentPath)
  const nextLang = getNextGlobalLang(currentLang)
  return getNextLangPath(currentPath, nextLang)
}

/**
 * Get next language path from supported language list
 *
 * @param currentPath Current page path
 * @param supportedLangs List of supported language codes
 * @returns Path for next supported language
 */
export function getNextSupportedLangPath(currentPath: string, supportedLangs: Language[]): string {
  const availableLangs = supportedLangs.filter(lang => allLocales.includes(lang))
  if (availableLangs.length === 0) {
    return getNextGlobalLangPath(currentPath)
  }

  const langPriority = new Map<Language, number>(
    allLocales.map((lang, index) => [lang, index]),
  )
  const sortedLangs = [...availableLangs].sort(
    (a, b) => (langPriority.get(a) ?? 0) - (langPriority.get(b) ?? 0),
  )

  const currentLang = getLangFromPath(currentPath)
  const currentIndex = sortedLangs.indexOf(currentLang)
  const nextLang = sortedLangs[(currentIndex + 1) % sortedLangs.length]

  return getNextLangPath(currentPath, nextLang)
}
