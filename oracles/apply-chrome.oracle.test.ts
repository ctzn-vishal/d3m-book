/*
This oracle owns the promise that `applyChrome` leaves a bucket story at a
fixed point: one pass writes every block the registry row calls for, once,
in its place, saying what the row says, and a second pass changes nothing.
It owns `scripts/chrome-blocks.mjs#applyChrome` and the builders it calls.

```js
applyChrome(applyChrome(page, opts).html, opts).html // → the same bytes as applyChrome(page, opts).html
applyChrome(page, opts).html // → one home link; one of each social tag and one JSON-LD, inside <head>
                             // → og:description 'about $18,000' when meta.description is 'about $18,000'
applyChrome(applyChrome(page, opts).html, opts).did // → every flag false
applyChrome(page, opts) // → returns, for every row whose id is a valid public slug
```

Where does "$18,000" go? Spliced in with `html.replace(/(<head[^>]*>)/i,
`$1${block}`)`, the registry text is itself a replacement pattern: `$1`
becomes the matched `<head>`, `$'` the rest of the document, `$&` the old
block. And a `>` that `esc` wrote as `&gt;` comes back from the front-matter
pass's cheerio serialisation as a bare `>` inside the attribute, where a
pattern that finds tags with `[^>]*` stops short.

Three parts make the fixed point hard to keep. The upsert finds the previous
block by its marker and replaces it in place, or inserts it at its anchor on
the first pass. The anchor is the start of `<head>` for social tags and
JSON-LD, and the end of `<body>` for the related footer, with the series
strip above it. The reparse is the front-matter pass, which runs last on
readable pages whose `<h1>` sits in a container: it round-trips the whole
document through cheerio, which rewrites every attribute's quoting and
creates a `<head>` when the file had none.

The run-twice law is the module's own contract (chrome-blocks.mjs, opening
comment): applying it twice equals applying it once for unchanged registry
inputs, because inject-chrome uploads a file whenever its bytes change. The
every-block-once law takes "inject once" for the home link, "inserts at
head-start" for the social tags, and the tests "series strip present exactly
once", "series sits above related" and "json-ld survives the cheerio round
trip exactly once". The tags-say-the-registry law reads each injected value
back the way a crawler does, after HTML decoding: the canonical link and
og:url are the row's clean public URL (CLAUDE.md: injection publishes the
clean canonical URLs); the title, description and thumbnail are the row's,
in the og and twitter tags and in JSON-LD's headline and description; and a
related or series link shows the title of the row it points to. The
change-report law takes applyChrome's JSDoc ("which concerns changed it")
and the test "second pass reports no changes": a pass that returns the same
bytes reports no change, and a flag is set only when its block changed.

The model reads the plan alone: which blocks the section, the row and the
page's shape call for, and each value from the row. The driver runs three
passes and parses each output with cheerio (parse5, the parser a browser
uses), recording counts, placement, decoded values and each concern's
serialised block. Registry text is drawn from letters and the characters
HTML and `String.replace` treat specially.

Limits. Every pass sees the same registry rows: a story that leaves its
series keeps its old strip, and a removed row leaves its tags. Pages never
carry their own `og:` tags, which the injected block would sit beside. Ids
are already slugs with no gallery override, so the clean URL is the id
under its section on the default site origin. Registry text has no carriage
returns or other control characters, which the HTML parser rewrites. Which
stories the related footer picks and in what order, the series' order and wording, the
constant tags' values, and what the front-matter byline says are not
checked here.
*/
import fc from 'fast-check'
import { load } from 'cheerio'
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles'
import type { Observation, Verdict } from '@tanstack/oracles'
import { applyChrome } from '../scripts/chrome-blocks.mjs'

// ── Laws ──
const RUN_TWICE = 'run twice, same bytes'
const ONCE_IN_PLACE = 'every block once, in its place'
const SAYS_REGISTRY = 'the tags say what the registry says'
const TRUTHFUL_REPORT = 'the change report tells the truth'
const NO_THROW = 'no throw on valid input'
const DECISION = 'Decision by Vishal Singh (GitHub ctzn-vishal), 2026-12-08'

// ── Histories ──
// A page shape is the facts the model needs about a file: whether it has a
// <head>, a <header> element, and an <h1> inside a container (which is what
// makes the front-matter pass rewrite it).
const SHAPES = {
  header: {
    hasHead: true, hasHeaderTag: true, titleInContainer: true,
    html: '<!doctype html><html><head><meta charset="utf-8"><title>Story</title></head><body><header class="masthead"><p class="kicker">Kicker</p><h1>Story</h1><p class="dek">The dek.</p></header><main><p>Body.</p></main></body></html>',
  },
  wrapped: {
    hasHead: true, hasHeaderTag: true, titleInContainer: true,
    html: '<!doctype html><html><head><title>Story</title></head><body><header class="masthead"><p class="kicker">Kicker</p><div class="wrap"><h1>Story</h1><p class="dek">The dek.</p></div></header><main><p>Body.</p></main></body></html>',
  },
  'bare-body': {
    hasHead: true, hasHeaderTag: false, titleInContainer: false,
    html: '<!doctype html><html><head><title>Story</title></head><body><h1>Story</h1><p>Body.</p></body></html>',
  },
  'no-head-header': {
    hasHead: false, hasHeaderTag: true, titleInContainer: true,
    html: '<header><h1>Story</h1></header><p>Body.</p>',
  },
  'no-head-div': {
    hasHead: false, hasHeaderTag: false, titleInContainer: true,
    html: '<body><div class="wrap"><h1>Story</h1><p>Body.</p></div></body>',
  },
  'no-title': {
    hasHead: true, hasHeaderTag: false, titleInContainer: false,
    html: '<!doctype html><html><head><title>Story</title></head><body><main><p>Body.</p></main></body></html>',
  },
  // A generator's comment ahead of the doctype, and no <head>.
  'comment-doctype': {
    hasHead: false, hasHeaderTag: false, titleInContainer: true,
    html: '<!-- built by a generator -->\n<!doctype html><html lang="en"><body><div class="wrap"><h1>Story</h1><p>Body.</p></div></body></html>',
  },
  // A minifier's output: the optional <html>, <head> and <body> tags dropped.
  minified: {
    hasHead: false, hasHeaderTag: false, titleInContainer: true,
    html: '<!doctype html><meta charset=utf-8><title>Story</title><div class=wrap><h1>Story</h1><p>Body.</p></div>',
  },
  // No <body> tag, and a custom element whose name starts with "body".
  'custom-body': {
    hasHead: false, hasHeaderTag: false, titleInContainer: true,
    html: '<!doctype html><meta charset=utf-8><title>Story</title><body-copy><div class=wrap><h1>Story</h1><p>Body.</p></div></body-copy>',
  },
  // No document tags at all, so no </body> to anchor on.
  fragment: {
    hasHead: false, hasHeaderTag: false, titleInContainer: true,
    html: '<div class="wrap"><h1>Story</h1><p>Body.</p></div>',
  },
} as const
type ShapeName = keyof typeof SHAPES
type Section = 'articles' | 'studios' | 'apps'
type Status = 'published' | 'unlisted' | 'hidden' | 'draft'
// The series' definition in gallery.json: present, present with its own hub
// href, or missing.
type CollectionKind = 'plain' | 'href' | 'missing'

interface GenRow {
  section: Section
  title: string
  description: string | undefined
  thumbnail: string | undefined
  tags: ReadonlyArray<string> | undefined
  topic: string | undefined
  featured: boolean
  status: Status
  created: string | undefined
  updated: string | undefined
  inSeries: boolean
  part: number | undefined
}
interface History {
  shape: ShapeName
  hasRow: boolean
  self: GenRow
  others: ReadonlyArray<GenRow>
  seriesComplete: boolean
  collection: CollectionKind
}

// Letters, plus every character that HTML escaping, cheerio's serialiser or
// String.replace's patterns ($1, $&, $`, $', $$) give a meaning.
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('')
const SPECIAL = ['$', '&', '`', "'", '"', '<', '>', '0', '1', '8', ',', ' ', ' ', '\n', 'é', '–']
const text = fc.string({
  unit: fc.oneof(fc.constantFrom(...LETTERS), fc.constantFrom(...SPECIAL)),
  maxLength: 10,
})
const row = fc.record({
  section: fc.constantFrom<Section>('articles', 'studios', 'apps'),
  title: text,
  description: fc.option(text, { nil: undefined }),
  thumbnail: fc.option(text, { nil: undefined }),
  tags: fc.option(fc.array(fc.constantFrom('a', 'b'), { maxLength: 2 }), { nil: undefined }),
  topic: fc.constantFrom<string | undefined>(undefined, 'T1', 'T2'),
  featured: fc.boolean(),
  status: fc.constantFrom<Status>('published', 'unlisted', 'hidden', 'draft'),
  // The registry's 'YYYY-MM-DD HH:MM:SS' (UTC) timestamps.
  created: fc.constantFrom<string | undefined>(undefined, '2026-01-02 03:04:05', '2026-02-01 00:00:00'),
  updated: fc.constantFrom<string | undefined>(undefined, '2026-03-04 05:06:07'),
  inSeries: fc.boolean(),
  part: fc.option(fc.integer({ min: 1, max: 3 }), { nil: undefined }),
})
const arbitrary: fc.Arbitrary<History> = fc.record({
  shape: fc.constantFrom<ShapeName>('header', 'wrapped', 'bare-body', 'no-head-header', 'no-head-div', 'no-title', 'comment-doctype', 'minified', 'custom-body', 'fragment'),
  hasRow: fc.boolean(),
  self: row,
  others: fc.array(row, { maxLength: 5 }),
  seriesComplete: fc.boolean(),
  collection: fc.constantFrom<CollectionKind>('plain', 'href', 'missing'),
})

// ── Plan ──
const SITE = 'https://vishalsingh.org'
const CONTENT = 'https://content.vishalsingh.org'
const PUBLIC_SECTION: Record<Section, string> = { articles: 'read', studios: 'studios', apps: 'apps' }
const SELF_ID = 'story-self'
const keyOf = (section: Section, id: string) =>
  section === 'articles' ? `articles/${id}.html` : `${section}/${id}/index.html`

interface Item {
  id: string; type: string; title: string; description: string | undefined; thumbnail: string | undefined
  tags: Array<string> | undefined; topic: string | undefined; featured: boolean; status: Status; href: string
  createdAt: string | undefined; updatedAt: string | undefined
  collection: string | undefined; part: number | undefined; section: Section
}
const toItem = (r: GenRow, id: string): Item => ({
  id, type: 'Blog', title: r.title, description: r.description,
  thumbnail: r.thumbnail === undefined ? undefined : `${CONTENT}/${r.section}/${id}/_thumb.webp?v=${r.thumbnail}`,
  tags: r.tags && [...r.tags], topic: r.topic, featured: r.featured, status: r.status,
  href: `${CONTENT}/${keyOf(r.section, id)}`, createdAt: r.created, updatedAt: r.updated,
  collection: r.inSeries ? 'series' : undefined, part: r.part, section: r.section,
})

interface Collection { slug: string; title: string; status: string; href?: string }
const HUB_HREF = '/series-hub'
interface Plan {
  shape: ShapeName
  page: string
  key: string
  section: Section
  meta: Item | undefined
  rows: Array<Item>
  candidates: Array<Item>
  collections: Array<Collection>
}
// inject-chrome's inputs: the row for this key (none for an unregistered
// file), the published rows as related candidates, and every row as
// siblings for series resolution.
const resolve = (h: History): Plan => {
  const self = toItem(h.self, SELF_ID)
  const others = h.others.map((r, i) => toItem(r, `story-${i}`))
  const rows = h.hasRow ? [self, ...others] : others
  return {
    shape: h.shape,
    page: SHAPES[h.shape].html,
    key: keyOf(h.self.section, SELF_ID),
    section: h.self.section,
    meta: h.hasRow ? self : undefined,
    rows,
    candidates: rows.filter((r) => r.status === 'published'),
    collections: h.collection === 'missing' ? [] : [{
      slug: 'series', title: 'The series', status: h.seriesComplete ? 'complete' : 'building',
      ...(h.collection === 'href' ? { href: HUB_HREF } : {}),
    }],
  }
}

// ── Model ──
// Published and unlisted rows have a clean public URL; hidden and draft rows
// have no public route and keep their storage href (lib/content-urls.mjs, publicPath).
const cleanUrl = (r: Item) =>
  r.status === 'published' || r.status === 'unlisted' ? `${SITE}/${PUBLIC_SECTION[r.section]}/${r.id}` : r.href
type Field = 'url' | 'title' | 'description' | 'thumbnail' | 'fixed'
// Each injected social tag, how a crawler finds it, and the row field it carries.
const SOCIAL: ReadonlyArray<{ kind: string; select: string; attr: string; from: Field }> = [
  { kind: 'canonical', select: 'link[rel="canonical"]', attr: 'href', from: 'url' },
  { kind: 'og:type', select: 'meta[property="og:type"]', attr: 'content', from: 'fixed' },
  { kind: 'og:site_name', select: 'meta[property="og:site_name"]', attr: 'content', from: 'fixed' },
  { kind: 'og:title', select: 'meta[property="og:title"]', attr: 'content', from: 'title' },
  { kind: 'og:description', select: 'meta[property="og:description"]', attr: 'content', from: 'description' },
  { kind: 'og:url', select: 'meta[property="og:url"]', attr: 'content', from: 'url' },
  { kind: 'twitter:card', select: 'meta[name="twitter:card"]', attr: 'content', from: 'fixed' },
  { kind: 'twitter:title', select: 'meta[name="twitter:title"]', attr: 'content', from: 'title' },
  { kind: 'twitter:description', select: 'meta[name="twitter:description"]', attr: 'content', from: 'description' },
  { kind: 'og:image', select: 'meta[property="og:image"]', attr: 'content', from: 'thumbnail' },
  { kind: 'twitter:image', select: 'meta[name="twitter:image"]', attr: 'content', from: 'thumbnail' },
]

interface LdValues {
  headline: string; description: string | undefined; url: string
  datePublished: string | undefined; dateModified: string | undefined; keywords: string | undefined
}
interface Expected {
  social: Record<string, number>
  ld: number
  related: number
  relatedItems: number
  series: number
  frontMatter: number
  values: Record<Field, string | undefined>
  ldValues: LdValues | undefined
  linkTitles: Record<string, string>
  hub: string | undefined
}
// Readable pages (articles, studios) get front matter when the <h1> sits in
// a container; articles alone get JSON-LD, related stories and the series
// strip (chrome-blocks.mjs, the marker comments and READABLE).
const frontMatterRuns = (p: Plan) => p.section !== 'apps' && SHAPES[p.shape].titleInContainer
// 'YYYY-MM-DD HH:MM:SS' (UTC) → ISO 8601.
const isoOf = (ts: string | undefined) => ts && `${ts.slice(0, 10)}T${ts.slice(11, 19)}Z`
// The related footer lists the other published stories, up to four
// (relatedFor: "always fill to 4 with the newest published pieces").
const relatedCount = (p: Plan) => (p.meta ? Math.min(4, p.candidates.filter((c) => c.id !== p.meta?.id).length) : 0)
// The strip appears when the row's collection is defined and has at least two
// members that are neither hidden nor drafts, the row among them (seriesFor:
// "a strip announcing a series of one is worse than none").
const seriesShown = (p: Plan) => {
  const m = p.meta
  if (!m?.collection || !p.collections.some((c) => c.slug === m.collection)) return false
  const members = p.rows.filter((r) => r.collection === m.collection && r.status !== 'hidden' && r.status !== 'draft')
  return members.length >= 2 && members.some((r) => r.id === m.id)
}
const model = (p: Plan): Expected => {
  const m = p.meta
  const article = p.section === 'articles' && m !== undefined
  const values: Record<Field, string | undefined> = {
    url: m && cleanUrl(m), title: m?.title, description: m && (m.description ?? ''), thumbnail: m?.thumbnail, fixed: undefined,
  }
  const series = article && seriesShown(p)
  const hub = p.collections[0]?.href
  return {
    social: Object.fromEntries(SOCIAL.map((s) => [s.kind, m === undefined ? 0 : s.from === 'fixed' || values[s.from] !== undefined ? 1 : 0])),
    ld: article ? 1 : 0,
    related: article && relatedCount(p) > 0 ? 1 : 0,
    relatedItems: article ? relatedCount(p) : 0,
    series: series ? 1 : 0,
    frontMatter: frontMatterRuns(p) ? 1 : 0,
    values,
    ldValues: m && {
      headline: m.title, description: m.description, url: cleanUrl(m),
      datePublished: isoOf(m.createdAt), dateModified: isoOf(m.updatedAt),
      keywords: m.tags?.length ? m.tags.join(', ') : undefined,
    },
    linkTitles: Object.fromEntries(p.rows.map((r) => [cleanUrl(r), r.title])),
    hub: series ? (hub ? `${SITE}/${hub.replace(/^\//, '')}` : `${SITE}/c/series`) : undefined,
  }
}

// ── Reach ──
const S = {
  frontMatter: 'front matter rewrites the page',
  noHead: 'page without <head>',
  headerNoHead: 'page with a <header> but no <head>',
  related: 'related footer',
  series: 'series strip',
  thumbnail: 'thumbnail tags',
  dollar: 'a $ pattern in registry text',
  gt: 'a > in an injected attribute',
  noRow: 'no registry row',
  seriesAlone: 'series strip with no related footer',
  noBodyClose: 'series strip on a page with no </body>',
  overflow: 'more than four related candidates',
  undefinedSeries: 'a series with no definition',
  selfHidden: 'a hidden or draft story in its series',
  hubHref: 'a series hub at its own href',
  dates: 'registry dates in JSON-LD',
  noTags: 'a row with no tags',
  commentDoctype: 'a comment ahead of the doctype',
  omittedTags: 'a page whose optional <head> and <body> tags are omitted',
  customBody: 'a <body-…> custom element and no <body> tag',
} as const
const DOLLAR = /\$[0-9&`'$]/
const reached = (p: Plan): Array<string> => {
  const shape = SHAPES[p.shape]
  const article = p.section === 'articles' && p.meta !== undefined
  const inSeries = p.rows.filter((r) => r.collection === 'series')
  const texts = p.rows.flatMap((r) => [r.title, r.description ?? '', r.thumbnail ?? ''])
  const own = p.meta ? [p.meta.title, p.meta.description ?? '', p.meta.thumbnail ?? ''] : []
  const entered: Array<string | false> = [
    frontMatterRuns(p) && S.frontMatter,
    !shape.hasHead && S.noHead,
    !shape.hasHead && shape.hasHeaderTag && S.headerNoHead,
    article && p.candidates.some((c) => c.id !== SELF_ID) && S.related,
    article && p.meta?.collection === 'series' && inSeries.length >= 2 && S.series,
    article && seriesShown(p) && relatedCount(p) === 0 && S.seriesAlone,
    article && seriesShown(p) && p.shape === 'fragment' && S.noBodyClose,
    article && p.candidates.filter((c) => c.id !== SELF_ID).length > 4 && S.overflow,
    article && p.meta?.collection === 'series' && p.collections.length === 0 && S.undefinedSeries,
    article && p.meta?.collection === 'series' && (p.meta.status === 'hidden' || p.meta.status === 'draft') && inSeries.length >= 2 && S.selfHidden,
    article && seriesShown(p) && p.collections[0]?.href !== undefined && S.hubHref,
    article && (p.meta?.createdAt !== undefined || p.meta?.updatedAt !== undefined) && S.dates,
    article && p.meta?.tags === undefined && S.noTags,
    p.shape === 'comment-doctype' && S.commentDoctype,
    p.shape === 'minified' && S.omittedTags,
    p.shape === 'custom-body' && S.customBody,
    p.meta?.thumbnail !== undefined && S.thumbnail,
    texts.some((t) => DOLLAR.test(t)) && S.dollar,
    own.some((t) => t.includes('>')) && S.gt,
    p.meta === undefined && S.noRow,
  ]
  return entered.filter((s): s is string => s !== false)
}

// ── Driver ──
const CONCERNS = ['pill', 'og', 'ld', 'rel', 'series', 'fm'] as const
const CONCERN_SELECTOR: Record<(typeof CONCERNS)[number], string> = {
  pill: '[data-vs-chrome]', og: '[data-vs-og]', ld: 'script[data-vs-ld]',
  rel: 'aside[data-vs-related]', series: 'aside[data-vs-series]', fm: '[data-vs-fm]',
}
// What a crawler or browser sees in one pass's output.
const read = (html: string) => {
  const $ = load(html)
  const outer = (sel: string) => $(sel).toArray().map((e) => $.html(e)).join('\n')
  return {
    // parse5's document mode: a tag ahead of the doctype drops the page into quirks mode.
    mode: ($.root()[0] as unknown as { 'x-mode'?: string })['x-mode'],
    home: $('a[data-vs-chrome]').length,
    homeFirst: $('body').children().first().is('a[data-vs-chrome]'),
    social: Object.fromEntries(SOCIAL.map((s) => [s.kind, {
      total: $(`${s.select}[data-vs-og]`).length,
      inHead: $(`head ${s.select}[data-vs-og]`).length,
      values: $(`${s.select}[data-vs-og]`).toArray().map((e) => $(e).attr(s.attr) ?? ''),
    }])),
    ld: {
      total: $('script[data-vs-ld]').length,
      inHead: $('head script[data-vs-ld]').length,
      entries: $('script[data-vs-ld]').toArray().map((e) => {
        try {
          const d = JSON.parse($(e).text()) as Record<string, unknown>
          return {
            headline: d.headline, description: d.description, url: d.url,
            datePublished: d.datePublished, dateModified: d.dateModified, keywords: d.keywords,
          }
        } catch (error) {
          return { error: String(error) }
        }
      }),
    },
    asides: $('aside[data-vs-series], aside[data-vs-related]').toArray().map((e) => ($(e).is('[data-vs-series]') ? 'series' : 'related')),
    relatedItems: $('aside[data-vs-related] li').length,
    hubs: $('aside[data-vs-series] > p a').toArray().map((e) => $(e).attr('href') ?? ''),
    frontMatter: { byline: $('[data-vs-fm="byline"]').length, style: $('style[data-vs-fm]').length },
    links: [
      ...$('aside[data-vs-related] li > a').toArray().map((e) => ({ href: $(e).attr('href') ?? '', text: $(e).text() })),
      ...$('aside[data-vs-series] div > a').toArray().map((e) => ({ href: $(e).attr('href') ?? '', text: $(e).children('div').last().text() })),
    ],
    blocks: Object.fromEntries(CONCERNS.map((c) => [c, outer(CONCERN_SELECTOR[c])])),
  }
}
type Readout = ReturnType<typeof read>
type Did = Record<(typeof CONCERNS)[number], boolean>

// applyChrome is untyped JavaScript: TypeScript infers `never[]` from its
// `siblings = []` and `collections = []` defaults, so its options type is
// taken as the JSDoc describes it.
type ChromeOptions = Parameters<typeof applyChrome>[1]

// Three passes over the same registry inputs, as three hourly pipeline runs.
const driver = (p: Plan, observe: (checkpoint: string, value: unknown) => void) => {
  const options = { key: p.key, meta: p.meta, candidates: p.candidates, siblings: p.rows, collections: p.collections } as unknown as ChromeOptions
  let html = p.page
  observe('page 0', read(html))
  for (let n = 1; n <= 3; n++) {
    let result: { html: string; did: Did }
    try {
      // The report is read inside the guard: it is computed when read.
      const r = applyChrome(html, options)
      if (typeof r.html !== 'string') throw new TypeError(`returned html is ${typeof r.html}`)
      result = { html: r.html, did: { ...r.did } }
    } catch (error) {
      observe('error', `pass ${n}: ${String(error)}`)
      return
    }
    observe(`html ${n}`, result.html)
    observe(`did ${n}`, result.did)
    observe(`page ${n}`, read(result.html))
    html = result.html
  }
}

// ── Checks ──
const at = <T,>(trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value as T
const thrown = (trace: ReadonlyArray<Observation>): Verdict | undefined => {
  const error = trace.find((o) => o.checkpoint === 'error')
  return error && violation('error', `applyChrome threw: ${String(error.value)}`, NO_THROW)
}
const PASSES = [1, 2, 3]

const checkRunTwice = (_p: Plan, trace: ReadonlyArray<Observation>): Verdict =>
  thrown(trace)
  ?? differs('html 2', RUN_TWICE, at<string>(trace, 'html 2'), at<string>(trace, 'html 1'), 'the second pass changed the bytes')
  ?? differs('html 3', RUN_TWICE, at<string>(trace, 'html 3'), at<string>(trace, 'html 2'), 'the third pass changed the bytes')
  ?? pass

const checkOnceInPlace = (_p: Plan, trace: ReadonlyArray<Observation>, e: Expected): Verdict => {
  const error = thrown(trace)
  if (error) return error
  for (const n of PASSES) {
    const cp = `page ${n}`
    const r = at<Readout>(trace, cp)
    const verdict =
      differs(cp, ONCE_IN_PLACE, r.home, 1, 'home links')
      ?? differs(cp, ONCE_IN_PLACE, r.homeFirst, true, 'the home link is not the first element in <body>')
      ?? differs(cp, ONCE_IN_PLACE,
        Object.fromEntries(SOCIAL.map((s) => [s.kind, [r.social[s.kind].total, r.social[s.kind].inHead]])),
        Object.fromEntries(SOCIAL.map((s) => [s.kind, [e.social[s.kind], e.social[s.kind]]])),
        'social tags [in the document, inside <head>]')
      ?? differs(cp, ONCE_IN_PLACE, [r.ld.total, r.ld.inHead], [e.ld, e.ld], 'JSON-LD [in the document, inside <head>]')
      ?? differs(cp, ONCE_IN_PLACE, [r.frontMatter.byline, r.frontMatter.style], [e.frontMatter, e.frontMatter], 'front-matter [bylines, style blocks]')
      ?? differs(cp, ONCE_IN_PLACE,
        { series: r.asides.filter((a) => a === 'series').length, related: r.asides.filter((a) => a === 'related').length, relatedItems: r.relatedItems },
        { series: e.series, related: e.related, relatedItems: e.relatedItems },
        'series strips, related footers and related stories listed')
      ?? differs(cp, ONCE_IN_PLACE, r.mode, at<Readout>(trace, 'page 0').mode, 'the document mode changed: something was written ahead of the doctype')
    if (verdict) return verdict
    if (r.asides.indexOf('related') !== -1 && r.asides.lastIndexOf('series') > r.asides.indexOf('related'))
      return violation(cp, 'the series strip sits below the related footer', ONCE_IN_PLACE, { actual: r.asides, expected: ['series', 'related'] })
  }
  return pass
}

const checkSaysRegistry = (_p: Plan, trace: ReadonlyArray<Observation>, e: Expected): Verdict => {
  const error = thrown(trace)
  if (error) return error
  for (const n of PASSES) {
    const cp = `page ${n}`
    const r = at<Readout>(trace, cp)
    for (const s of SOCIAL) {
      if (s.from === 'fixed') continue
      for (const value of r.social[s.kind].values) {
        const verdict = differs(cp, SAYS_REGISTRY, value, e.values[s.from], `${s.kind} does not read back as the row's ${s.from}`)
        if (verdict) return verdict
      }
    }
    for (const entry of r.ld.entries) {
      const verdict = 'error' in entry
        ? violation(cp, `JSON-LD does not parse: ${entry.error}`, SAYS_REGISTRY)
        : differs(cp, SAYS_REGISTRY, entry, e.ldValues, "JSON-LD headline, description, url, dates or keywords are not the row's")
      if (verdict) return verdict
    }
    for (const href of r.hubs) {
      const verdict = differs(cp, SAYS_REGISTRY, href, e.hub, "a series hub link is not the collection's href (or /c/<slug> without one)")
      if (verdict) return verdict
    }
    for (const link of r.links) {
      const verdict = differs(cp, SAYS_REGISTRY, link, { href: link.href, text: e.linkTitles[link.href] }, "a related or series link does not show its target row's title")
      if (verdict) return verdict
    }
  }
  return pass
}

const checkTruthfulReport = (_p: Plan, trace: ReadonlyArray<Observation>): Verdict => {
  const error = thrown(trace)
  if (error) return error
  for (const n of PASSES) {
    const did = at<Did>(trace, `did ${n}`)
    const before = at<Readout>(trace, `page ${n - 1}`).blocks
    const after = at<Readout>(trace, `page ${n}`).blocks
    const prior = n === 1 ? undefined : at<string>(trace, `html ${n - 1}`)
    if (prior === at<string>(trace, `html ${n}`) && CONCERNS.some((c) => did[c]))
      return violation(`did ${n}`, 'a pass that returned the same bytes reported a change', TRUTHFUL_REPORT,
        { actual: did, expected: Object.fromEntries(CONCERNS.map((c) => [c, false])) })
    const stale = CONCERNS.filter((c) => did[c] && before[c] === after[c])
    if (stale.length)
      return violation(`did ${n}`, `reported ${stale.join(', ')} as changed, but those blocks are unchanged`, TRUTHFUL_REPORT,
        { actual: did, expected: { ...did, ...Object.fromEntries(stale.map((c) => [c, false])) } })
  }
  return pass
}

const checkNoThrow = (_p: Plan, trace: ReadonlyArray<Observation>): Verdict => thrown(trace) ?? pass

// ── Constructed histories: one per state a law depends on ──
const plainRow = (r: GenRow, over: Partial<GenRow> = {}): GenRow =>
  ({ ...r, title: 'plain', description: 'plain', thumbnail: 'a', status: 'published', ...over })
const constructed = [
  {
    name: 'a > in the title of a page that front matter rewrites',
    enters: [S.frontMatter, S.gt],
    build: (b: History): History => ({ ...b, shape: 'header', hasRow: true, self: { ...b.self, section: 'articles', title: `${b.self.title.slice(0, 9)}>` } }),
  },
  {
    name: 'a dollar amount starting with 1 in the description',
    enters: [S.dollar],
    build: (b: History): History => ({ ...b, hasRow: true, self: { ...b.self, description: 'a $18,000' } }),
  },
  {
    name: 'a related story whose title holds $&',
    enters: [S.related, S.dollar],
    build: (b: History): History => ({
      ...b, hasRow: true, self: { ...b.self, section: 'articles' },
      others: [{ ...b.self, section: 'articles', status: 'published', title: 'pay $&' }],
    }),
  },
  {
    name: 'a page with no <head> and its title in a div',
    enters: [S.noHead, S.frontMatter],
    build: (b: History): History => ({ ...b, shape: 'no-head-div', hasRow: true, self: { ...b.self, section: 'articles' } }),
  },
  {
    name: 'a page with a <header> but no <head>',
    enters: [S.noHead, S.headerNoHead],
    build: (b: History): History => ({ ...b, shape: 'no-head-header', hasRow: true }),
  },
  {
    name: 'a story with no registry row',
    enters: [S.noRow],
    build: (b: History): History => ({ ...b, hasRow: false }),
  },
  {
    name: 'a plain two-part series on a bare body',
    enters: [S.series, S.related, S.thumbnail],
    build: (b: History): History => ({
      ...b, shape: 'bare-body', hasRow: true, collection: 'plain',
      self: plainRow(b.self, { section: 'articles', inSeries: true, part: 1 }),
      others: [plainRow(b.self, { section: 'articles', inSeries: true, part: 2 })],
    }),
  },
  {
    name: 'a series strip with no related footer, on a page with no </body>',
    enters: [S.series, S.seriesAlone, S.noBodyClose, S.noHead],
    build: (b: History): History => ({
      ...b, shape: 'fragment', hasRow: true, collection: 'plain',
      self: plainRow(b.self, { section: 'articles', inSeries: true, part: 1 }),
      others: [plainRow(b.self, { section: 'articles', inSeries: true, part: 2, status: 'unlisted' })],
    }),
  },
  {
    name: 'a series strip with no related footer',
    enters: [S.series, S.seriesAlone],
    build: (b: History): History => ({
      ...b, shape: 'bare-body', hasRow: true, collection: 'plain',
      self: plainRow(b.self, { section: 'articles', inSeries: true, part: 2 }),
      others: [plainRow(b.self, { section: 'articles', inSeries: true, part: 1, status: 'unlisted' })],
    }),
  },
  {
    name: 'five other published stories',
    enters: [S.related, S.overflow],
    build: (b: History): History => ({
      ...b, hasRow: true, self: { ...b.self, section: 'articles' },
      others: [1, 2, 3, 4, 5].map(() => plainRow(b.self, { section: 'articles', inSeries: false })),
    }),
  },
  {
    name: 'a story in a series with no definition',
    enters: [S.undefinedSeries],
    build: (b: History): History => ({
      ...b, hasRow: true, collection: 'missing',
      self: plainRow(b.self, { section: 'articles', inSeries: true }),
      others: [plainRow(b.self, { section: 'articles', inSeries: true })],
    }),
  },
  {
    name: 'a draft story in its series',
    enters: [S.selfHidden],
    build: (b: History): History => ({
      ...b, hasRow: true, collection: 'plain',
      self: plainRow(b.self, { section: 'articles', inSeries: true, status: 'draft' }),
      others: [1, 2].map((part) => plainRow(b.self, { section: 'articles', inSeries: true, part })),
    }),
  },
  {
    name: 'a series hub at its own href',
    enters: [S.series, S.hubHref],
    build: (b: History): History => ({
      ...b, hasRow: true, collection: 'href',
      self: plainRow(b.self, { section: 'articles', inSeries: true }),
      others: [plainRow(b.self, { section: 'articles', inSeries: true })],
    }),
  },
  {
    name: 'registry dates and no tags',
    enters: [S.dates, S.noTags],
    build: (b: History): History => ({
      ...b, hasRow: true,
      self: { ...b.self, section: 'articles', tags: undefined, created: '2026-01-02 03:04:05', updated: '2026-03-04 05:06:07' },
    }),
  },
  {
    name: 'a comment ahead of the doctype and no <head>',
    enters: [S.commentDoctype, S.noHead, S.frontMatter],
    build: (b: History): History => ({ ...b, shape: 'comment-doctype', hasRow: true, self: { ...b.self, section: 'articles' } }),
  },
  {
    name: 'a minified page with its optional tags omitted',
    enters: [S.omittedTags, S.noHead],
    build: (b: History): History => ({ ...b, shape: 'minified', hasRow: true }),
  },
  {
    name: 'a <body-copy> element and no <body> tag',
    enters: [S.customBody, S.noHead],
    build: (b: History): History => ({ ...b, shape: 'custom-body' }),
  },
]
const CLEAN = { constructed: 'a plain two-part series on a bare body' }

const histories = {
  arbitrary,
  states: Object.values(S),
  runs: 40,
  fixedSeeds: [20261208],
  bases: 2,
  constructed,
}
const common = { histories, resolve, model, reached, driver }

oracleProperty({
  ...common,
  id: 'apply-chrome-run-twice',
  owns: ['scripts/chrome-blocks.mjs#applyChrome'],
  law: {
    statement: `${RUN_TWICE}: for every page and registry snapshot, a second and a third pass of applyChrome return the bytes the first pass returned.`,
    authority: 'scripts/chrome-blocks.mjs, opening comment: "applyChrome(applyChrome(html)) === applyChrome(html) for unchanged registry inputs"; front-matter.mjs, reset(): "a transform that churned on re-application would rewrite 156 files on every pipeline run".',
    limits: 'Every pass sees the same registry rows; pages carry no og: tags of their own.',
  },
  check: checkRunTwice,
  calibrations: [{
    name: 'a second pass that appends a byte',
    law: RUN_TWICE,
    history: CLEAN,
    corrupt: (trace) => trace.map((o) => (o.checkpoint === 'html 2' ? { ...o, value: `${String(o.value)} ` } : o)),
  }],
})

oracleProperty({
  ...common,
  id: 'apply-chrome-once-in-place',
  owns: ['scripts/chrome-blocks.mjs#applyChrome'],
  law: {
    statement: `${ONCE_IN_PLACE}: for every page, registry snapshot and number of passes, the page has exactly one home link, the first element in <body>; with a registry row, exactly one of each social tag and the canonical link, inside <head>; on articles, exactly one JSON-LD inside <head>, a related footer listing the other published stories up to four (none when there are none), and a series strip when the row's collection is defined and has at least two members that are neither hidden nor drafts, the row among them, the strip above the footer; on articles and studios whose <h1> sits in a container, exactly one front-matter block. Other pages have none of the article blocks or front matter. Nothing is written ahead of the doctype, so the page keeps its document mode.`,
    authority: 'scripts/chrome-blocks.mjs: MARKER "inject once", and applyChrome inserts the home link straight after <body>; upsertOg "only a first-time injection inserts at head-start"; the marker comments "articles only"; scripts/chrome-blocks.test.mjs: "series strip present exactly once", "series sits above related", "json-ld survives the cheerio round trip exactly once", "og block survives the round trip exactly once", "apps do not", "null for unknown slug", "null for collection of one"; relatedFor: "always fill to 4 with the newest published pieces"; seriesFor JSDoc: "a strip announcing a series of one is worse than none". HTML Standard, the initial insertion mode: a tag before the doctype is a parse error that sets the document to quirks mode.',
    limits: 'Which stories the related footer picks and in what order, and the order and wording of the series strip, are not checked. Pages carry no og: tags of their own.',
  },
  check: checkOnceInPlace,
  calibrations: [{
    name: 'a second og:title tag',
    law: ONCE_IN_PLACE,
    history: CLEAN,
    corrupt: (trace) => trace.map((o) => {
      if (o.checkpoint !== 'page 1') return o
      const r = o.value as Readout
      return { ...o, value: { ...r, social: { ...r.social, 'og:title': { ...r.social['og:title'], total: 2, inHead: 2 } } } }
    }),
  }],
})

oracleProperty({
  ...common,
  id: 'apply-chrome-says-registry',
  owns: ['scripts/chrome-blocks.mjs#applyChrome'],
  law: {
    statement: `${SAYS_REGISTRY}: for every page with a registry row, after HTML decoding, the canonical link and og:url are the row's clean public URL; og:title and twitter:title its title; og:description and twitter:description its description; og:image and twitter:image its thumbnail; JSON-LD's headline, description, url, datePublished and dateModified (the registry timestamps in ISO 8601) and keywords (the tags) match; each related or series link shows the title of the row it points to; and the series hub links go to the collection's href, or to /c/<slug> without one. Hidden and draft rows have no public route and keep their storage URL.`,
    authority: `CLAUDE.md, Public content URLs: "injection and sitemap generation now publish the clean canonical URLs"; lib/content-urls.mjs, publicPath: only published and unlisted rows get a public path. ${DECISION}: every injected value reads back as the registry row's text, whatever characters it holds.`,
    limits: 'Ids are already slugs with no gallery override, on the default site origin. Registry text has no carriage returns or control characters. The constant tags (og:type, og:site_name, twitter:card) and the pick and order of related and series links are not checked.',
  },
  check: checkSaysRegistry,
  calibrations: [{
    name: 'an og:title that is not the row title',
    law: SAYS_REGISTRY,
    history: CLEAN,
    corrupt: (trace) => trace.map((o) => {
      if (o.checkpoint !== 'page 1') return o
      const r = o.value as Readout
      return { ...o, value: { ...r, social: { ...r.social, 'og:title': { ...r.social['og:title'], values: ['<head>lain'] } } } }
    }),
  }],
})

oracleProperty({
  ...common,
  id: 'apply-chrome-truthful-report',
  owns: ['scripts/chrome-blocks.mjs#applyChrome'],
  law: {
    statement: `${TRUTHFUL_REPORT}: for every pass, when the bytes come back unchanged every did flag is false, and a flag is true only when its block (home link, social tags, JSON-LD, related footer, series strip, front matter) differs from the input's.`,
    authority: 'scripts/chrome-blocks.mjs, applyChrome JSDoc: "Returns the transformed HTML plus which concerns changed it"; scripts/chrome-blocks.test.mjs: "second pass reports no changes".',
    limits: 'A block is compared as cheerio serialises it, so a change only in attribute quoting counts as no change.',
  },
  check: checkTruthfulReport,
  calibrations: [{
    name: 'a second pass that reports the social tags as changed',
    law: TRUTHFUL_REPORT,
    history: CLEAN,
    corrupt: (trace) => trace.map((o) => (o.checkpoint === 'did 2' ? { ...o, value: { ...(o.value as Did), og: true } } : o)),
  }],
})

oracleProperty({
  ...common,
  id: 'apply-chrome-no-throw',
  owns: ['scripts/chrome-blocks.mjs#applyChrome'],
  law: {
    statement: `${NO_THROW}: for every HTML string and every registry row whose id is a valid public slug, applyChrome returns.`,
    authority: 'applyChrome JSDoc: it returns the transformed HTML and its report; scripts/inject-chrome.mjs counts a throw as an error and leaves the file unchanged.',
    limits: 'Ids that slugify to nothing throw "Invalid public slug" by design (lib/content-urls.mjs, publicPath) and are not generated.',
  },
  check: checkNoThrow,
  calibrations: [{
    name: 'a pass that throws',
    law: NO_THROW,
    history: CLEAN,
    corrupt: (trace) => [...trace, { checkpoint: 'error', value: 'pass 1: Error: boom' }],
  }],
})
