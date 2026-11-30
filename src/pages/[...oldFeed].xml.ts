import type { APIRoute } from 'astro'
import type { Language } from '@/i18n/config'
import { getCollection } from 'astro:content'
import { Feed } from 'feed'
import { allLocales, defaultLocale, themeConfig } from '@/config'
import { blogLabels } from '@/i18n/blog'
import { langMap } from '@/i18n/config'
import { getLocalizedPath, getPostPath } from '@/i18n/path'
import { ui } from '@/i18n/ui'
import { getPosts } from '@/utils/content'
import { getLegacyPath, getLegacyPostGuidPath, legacyLocales } from '@/utils/legacy'
import { taxonomySlug, termSlug } from '@/utils/taxonomy'

interface FeedEntry {
  title: string
  url: string
  old?: string
  date: Date
  description?: string
}

interface Props {
  entries: FeedEntry[]
  title: string
  lang: Language
}

export async function getStaticPaths() {
  const feeds = new Map<string, Props>()
  const defaultPublished = await getPosts(defaultLocale)
  const allAboutEntries = await getCollection('about')

  for (const lang of legacyLocales) {
    const targetLang: Language = allLocales.includes(lang) ? lang : defaultLocale
    const published = targetLang === defaultLocale ? defaultPublished : await getPosts(targetLang)
    const canonical = new Map(published.map(post => [post.data.abbrlink || post.id, post]))
    const about = allAboutEntries.find(entry => entry.data.lang === targetLang)
      ?? allAboutEntries.find(entry => entry.data.lang === '')

    const posts = await getPosts(lang)
    const toEntries = (items: typeof posts): FeedEntry[] => items.flatMap((post) => {
      const slug = post.data.abbrlink || post.id
      const entry = canonical.get(slug)
      return entry
        ? [{
            title: entry.data.title,
            url: getPostPath(slug, targetLang),
            old: getLegacyPostGuidPath(post, lang),
            date: entry.data.published,
            description: entry.data.description,
          }]
        : []
    })

    const add = (path: string, entries: FeedEntry[], title = themeConfig.site.title) =>
      feeds.set(path.slice(1, -4), { entries, title, lang: targetLang })
    const news = toEntries(posts)
    const postEntries = [...news]
    if (about) {
      news.push({
        title: about.data.title,
        url: getLocalizedPath('/about/', targetLang),
        old: getLegacyPath(lang, '/about/'),
        date: about.data.date,
      })
      news.sort((a, b) => b.date.getTime() - a.date.getTime())
    }

    add(getLegacyPath(lang, '/index.xml'), news)
    add(getLegacyPath(lang, '/posts/index.xml'), postEntries)
    if (lang === 'ja')
      add('/ja/index.xml', news)

    for (const field of ['categories', 'tags'] as const) {
      const canonicalTerms = new Map(published.flatMap(post => post.data[field].map(term => [taxonomySlug(term), term] as const)))
      const terms = new Set(posts.flatMap(post => post.data[field]))
      const index: FeedEntry[] = []
      for (const term of terms) {
        const selected = posts.filter(post => post.data[field].includes(term))
        const slug = taxonomySlug(term)
        const label = canonicalTerms.get(slug)
        const section = field === 'categories' ? blogLabels(targetLang).categories : ui[targetLang].tags
        const old = getLegacyPath(lang, `/${field}/${termSlug(term)}/`)
        const url = getLocalizedPath(label ? `/${field}/${slug}/` : `/${field}/`, targetLang)
        index.push({ title: label || section, url, old, date: selected[0].data.published })
        add(`${old}index.xml`, toEntries(selected), label || section)
      }
      add(getLegacyPath(lang, `/${field}/index.xml`), index)
    }
  }
  return [...feeds].map(([oldFeed, props]) => ({ params: { oldFeed }, props }))
}

export const GET: APIRoute<Props> = ({ props, url, site }) => {
  const { entries, title, lang } = props
  const absolute = (route: string) => new URL(route, site ?? url).href
  const home = absolute(getLocalizedPath('/', lang))
  const feed = new Feed({
    title,
    id: home,
    link: home,
    language: langMap[lang][0],
    copyright: 'Aspi-Rin',
    feedLinks: { rss: absolute(url.pathname) },
  })
  for (const entry of entries) {
    feed.addItem({
      title: entry.title,
      link: absolute(entry.url),
      id: absolute(entry.old || entry.url),
      date: entry.date,
      description: entry.description,
    })
  }
  return new Response(feed.rss2(), { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } })
}
