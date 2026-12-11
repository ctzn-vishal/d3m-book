import type { NextConfig } from 'next';
import createMDX from '@next/mdx';

// Public origin for Tigris-hosted content (studios + data stories + datasets).
const CONTENT = (process.env.NEXT_PUBLIC_CONTENT_URL || 'https://content.vishalsingh.org').replace(/\/$/, '');

// Book zones: mount path on vishalsingh.org → the book's own Vercel deployment.
// Each book is built with `basePath` equal to its mount path (zipcode-book and
// politics-book: content/book.json; weights-book: next.config.ts), so its pages
// and /_next assets resolve through the same two rules. Listed on the
// "Interactive books" shelf and /booklets via lib/books.ts. Gallery apps use the
// same mount (basePath, or Vite `base`, set in the app's own repo); their
// registry href is the mount path. Repos are ctzn-vishal/<name> unless noted.
const BOOK_ZONES: Record<string, string> = {
  '/zipcode': 'https://zipcode-book.vercel.app',
  '/politics': 'https://politics-book.vercel.app',
  '/weights': 'https://weights-book.vercel.app',
  '/decisionai': 'https://decisionai-book.vercel.app',
  '/south-asians': 'https://south-asians-in-america.vercel.app',
  '/religion': 'https://religion-book.vercel.app', // religion-book (basePath in content/book.json)
  '/chinese-korean': 'https://chinese-korean-americans.vercel.app', // chinese-korean-americans (basePath in content/book.json)
  '/duckdb': 'https://duckdb-casebook.vercel.app', // ctzn-pub/duckdb-casebook (basePath from NEXT_PUBLIC_BASE_PATH)
  // Gallery apps (registry id → repo).
  '/ai-frontier': 'https://v0-interactive-table-lac.vercel.app', // ai-models → ai_table
  '/fal': 'https://fal-case-studies.vercel.app', // fal-case-studies
  '/insight-digest': 'https://insight-digest-ten.vercel.app', // insight-digest
  '/scrc': 'https://scrc-data.vercel.app', // scrc-data (Vite, built into dist/scrc)
  '/trade': 'https://world-trade-atlas.vercel.app', // world-trade-atlas
  '/worldlines': 'https://wb-app-blush.vercel.app', // worldlines → ctzn-pub/wb-app
  '/llm-arena': 'https://llm-predict-alpha.vercel.app', // llm-predict
  // Gallery apps under /apps/<slug>. These win over app/apps/[...path] (bucket
  // HTML apps) because they are beforeFiles rewrites, so a slug here must not
  // also exist in the content bucket.
  '/apps/chatfred': 'https://chatfred7.vercel.app', // chat-fred
  '/apps/zip-health': 'https://health-of-americas-zip-codes.vercel.app', // zip-health (repo ctzn-pub/health-of-americas-zip-codes)
};

const nextConfig: NextConfig = {
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  pageExtensions: ['ts', 'tsx', 'js', 'jsx', 'md', 'mdx'],
  images: {
    // Gallery article thumbnails are served from the Tigris `vishal` bucket
    // (and content.vishalsingh.org once the domain is bound).
    remotePatterns: [
      { protocol: 'https', hostname: 'vishal.t3.tigrisfiles.io' },
      { protocol: 'https', hostname: 'content.vishalsingh.org' },
    ],
    // Every (image, width) pair is one billed transformation, and crawlers
    // fetch every srcset candidate. Six widths instead of the default fifteen,
    // each kept for 31 days instead of 4 hours. An image replaced at an
    // unchanged path can stay stale that long: clear it with
    // `vercel cache invalidate --srcimg <path>`.
    deviceSizes: [640, 828, 1200, 1920],
    imageSizes: [256, 384],
    minimumCacheTTL: 2678400,
  },
  // public/favicon.ico: clients that ignore <link rel="icon"> ask for this path
  // by default, and without the file it fell through to app/[slug] as a 404 page.
  async headers() {
    return [{ source: '/favicon.ico', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] }];
  },
  // Consolidation pass (Medium): every article moved to a gapless, suffix-free
  // chNN-keyword slug. Each old path 301s to its new home so inbound/indexed
  // links survive. The two pre-consolidation redirects are chained forward to
  // the new slugs of the chapters that absorbed them (ch46 -> ch14-embeddings;
  // ch50 -> ch16-llm-capabilities).
  async redirects() {
    return [
      // The Amazon-reviews project moved out of the book (/teaching/amazon) to
      // its own top-level surface at /amazon, where it can host per-analysis
      // sub-pages instead of being one long chapter-shaped page.
      { source: '/teaching/amazon', destination: '/amazon', permanent: true },
      // Retired topic slugs. 'Methods, AI & Data' was the only topic answering
      // *how* rather than *what*, so it was split: method became a tag facet and
      // the AI-subject items became their own topic. Keep the old shelf URL
      // alive — it is linked from teaching notes. Mirror of
      // lib/taxonomy.ts#RETIRED_TOPIC_SLUGS.
      { source: '/topic/methods-ai-data', destination: '/topic/ai-language-models', permanent: true },
      // The Political Almanac moved from the content bucket to ctzn.pub. The
      // /_content form is what the address bar showed after the app's
      // replaceState(#year=…), so that is the URL people copied.
      { source: '/apps/political-history', destination: 'https://www.ctzn.pub/atlas/political-almanac/index.html', permanent: true },
      { source: '/_content/apps/political-history', destination: 'https://www.ctzn.pub/atlas/political-almanac/index.html', permanent: true },
      { source: '/ch00-0-foreword', destination: '/ch00-foreword', permanent: true },
      // Part 0 §0.1–§0.4 (Where Data Comes From / How Data Is Stored / How Data Is
      // Used / The Data-to-Decision Loop) were merged into one chapter,
      // /ch00-data-system. Both the pre-consolidation slugs and the four
      // per-section slugs 301 forward to it so inbound/indexed links survive.
      { source: '/ch00-1-what-is-d3m', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-2-evidence-stack', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-3-how-data-is-used', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-4-data-to-decision-loop', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-data-origins', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-data-storage', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-data-uses', destination: '/ch00-data-system', permanent: true },
      { source: '/ch00-decision-loop', destination: '/ch00-data-system', permanent: true },
      // Chapter 1 sections (What Is a Dataset? / Data Structures / Variable Types
      // and Measurement) were merged into one chapter, /ch01-reading-data. The
      // pre-consolidation slugs and the three per-section slugs all 301 to it.
      { source: '/ch01-what-is-a-dataset', destination: '/ch01-reading-data', permanent: true },
      { source: '/ch02-data-structures', destination: '/ch01-reading-data', permanent: true },
      { source: '/ch03-variable-types', destination: '/ch01-reading-data', permanent: true },
      { source: '/ch01-dataset', destination: '/ch01-reading-data', permanent: true },
      { source: '/ch01-data-structures', destination: '/ch01-reading-data', permanent: true },
      { source: '/ch01-variable-types', destination: '/ch01-reading-data', permanent: true },
      { source: '/ch04-sql-like-excel', destination: '/ch02-sql', permanent: true },
      { source: '/ch05-joining-data', destination: '/ch02-joins', permanent: true },
      { source: '/ch06-reshaping-data', destination: '/ch02-reshaping', permanent: true },
      { source: '/ch07-transformations-and-metrics', destination: '/ch02-metrics', permanent: true },
      { source: '/ch08-data-quality', destination: '/ch02-data-quality', permanent: true },
      { source: '/data-language-studio', destination: '/ch02-studio-data-language', permanent: true },
      // Part II consolidation: Chapter 3 became the chart-grammar chapter
      // (question→chart, atlas, small multiples, uncertainty) and Chapter 4 the
      // decisions chapter (dashboards, concentration case, studio). Nine
      // sections became seven — dashboards were taught twice (ch03-exploratory-viz
      // and ch04-dashboards), and uncertainty/statistical-charts overlapped — so
      // every retired slug, and every pre-consolidation path that pointed at one,
      // 301s forward to the section that absorbed the material.
      { source: '/ch03-exploratory-viz', destination: '/ch04-dashboards', permanent: true },
      { source: '/ch09-exploratory-viz', destination: '/ch04-dashboards', permanent: true },
      { source: '/dashboard-decision-systems', destination: '/ch04-dashboards', permanent: true },
      { source: '/chart-atlas', destination: '/ch03-chart-atlas', permanent: true },
      { source: '/ch03-concentration-case', destination: '/ch04-concentration-case', permanent: true },
      { source: '/market-concentration-metrics-case', destination: '/ch04-concentration-case', permanent: true },
      { source: '/ch04-baselines', destination: '/ch03-question-to-chart', permanent: true },
      { source: '/visual-comparison-baselines', destination: '/ch03-question-to-chart', permanent: true },
      { source: '/ch04-small-multiples', destination: '/ch03-small-multiples', permanent: true },
      { source: '/small-multiples-for-heterogeneity', destination: '/ch03-small-multiples', permanent: true },
      { source: '/ch04-uncertainty', destination: '/ch03-uncertainty', permanent: true },
      { source: '/uncertainty-for-managers', destination: '/ch03-uncertainty', permanent: true },
      { source: '/ch04-statistical-charts', destination: '/ch03-uncertainty', permanent: true },
      { source: '/statistical-charts-before-statistics', destination: '/ch03-uncertainty', permanent: true },
      { source: '/ch10-capstone-growth-diagnostic', destination: '/ch04-studio-visual-brief', permanent: true },
      { source: '/ch11-from-metrics-to-decisions', destination: '/ch05-metrics-to-decisions', permanent: true },
      { source: '/ch12-causality-counterfactual', destination: '/ch05-counterfactual', permanent: true },
      { source: '/ch13-experiments-ab-testing', destination: '/ch05-experiments', permanent: true },
      { source: '/ch14-why-historical-data-is-hard', destination: '/ch05-historical-data', permanent: true },
      { source: '/ch15-regression-effect-isolation', destination: '/ch06-regression', permanent: true },
      { source: '/ch16-identification', destination: '/ch06-identification', permanent: true },
      { source: '/ch17-panel-fixed-effects', destination: '/ch06-fixed-effects', permanent: true },
      { source: '/ch18-difference-in-differences', destination: '/ch07-did', permanent: true },
      { source: '/ch19-synthetic-control', destination: '/ch07-synthetic-control', permanent: true },
      { source: '/ch20-heterogeneous-effects', destination: '/ch07-heterogeneous-effects', permanent: true },
      { source: '/ch21-price-elasticity', destination: '/ch08-price-elasticity', permanent: true },
      { source: '/ch22-cross-price-elasticity', destination: '/ch08-cross-price-elasticity', permanent: true },
      { source: '/ch23-elasticity-to-pricing', destination: '/ch08-pricing-decisions', permanent: true },
      { source: '/ch24-capstone-pricing-promotion', destination: '/ch08-studio-pricing', permanent: true },
      { source: '/ch25-rules-to-algorithms', destination: '/ch09-rules-to-algorithms', permanent: true },
      { source: '/ch26-supervised-setup', destination: '/ch09-supervised-setup', permanent: true },
      { source: '/ch27-train-test-generalization', destination: '/ch09-generalization', permanent: true },
      { source: '/ch28-feature-engineering', destination: '/ch09-feature-engineering', permanent: true },
      { source: '/ch29-logistic-churn', destination: '/ch10-logistic-churn', permanent: true },
      { source: '/ch30-classification-evaluation', destination: '/ch10-classification-eval', permanent: true },
      { source: '/ch31-numeric-prediction', destination: '/ch10-numeric-prediction', permanent: true },
      { source: '/ch32-trees-ensembles', destination: '/ch10-trees-ensembles', permanent: true },
      { source: '/ch33-automl-explainability', destination: '/ch10-automl-explainability', permanent: true },
      { source: '/renthop-hot-listings-case', destination: '/ch10-renthop-case', permanent: true },
      { source: '/ch36-unsupervised-segmentation', destination: '/ch11-clustering', permanent: true },
      { source: '/ch37-pca-perceptual-maps', destination: '/ch11-pca', permanent: true },
      { source: '/ch37b-tsne-umap', destination: '/ch11-tsne-umap', permanent: true },
      { source: '/lottery-zip-psychographics-case', destination: '/ch11-lottery-case', permanent: true },
      { source: '/ch38-targeting-lookalikes', destination: '/ch12-targeting', permanent: true },
      { source: '/ch39-recommenders-ranking', destination: '/ch12-recommenders', permanent: true },
      { source: '/ch40-deployment-monitoring', destination: '/ch12-deployment-monitoring', permanent: true },
      { source: '/ch41-capstone-customer-intelligence', destination: '/ch12-studio-customer-intel', permanent: true },
      { source: '/ch42a-structured-to-unstructured', destination: '/ch13-structured-to-unstructured', permanent: true },
      { source: '/ch42b-text-as-data', destination: '/ch13-text-as-data', permanent: true },
      { source: '/ch42-preprocessing-tfidf', destination: '/ch13-preprocessing-tfidf', permanent: true },
      { source: '/ch43-text-classification', destination: '/ch13-text-classification', permanent: true },
      { source: '/ch44-topic-models', destination: '/ch13-topic-models', permanent: true },
      { source: '/ch45-limits-of-classical-nlp', destination: '/ch13-classical-nlp-limits', permanent: true },
      { source: '/trump-tweet-device-case', destination: '/ch14-trump-case', permanent: true },
      { source: '/goose-island-acquisition-sentiment-case', destination: '/ch14-goose-island-case', permanent: true },
      { source: '/ch46-embeddings', destination: '/ch14-embeddings', permanent: true },
      { source: '/ch47b-gpt-measurement', destination: '/ch14-gpt-measurement', permanent: true },
      { source: '/ch48-rag', destination: '/ch15-rag', permanent: true },
      { source: '/ch49-vision-fundamentals', destination: '/ch15-vision', permanent: true },
      { source: '/ch49b-ocr-document-ai', destination: '/ch15-ocr-document-ai', permanent: true },
      { source: '/ch49c-multimodal-ai', destination: '/ch15-multimodal', permanent: true },
      { source: '/ch50-llms-capabilities', destination: '/ch16-llm-capabilities', permanent: true },
      { source: '/ch50c-structured-outputs', destination: '/ch16-structured-outputs', permanent: true },
      { source: '/ch51-agents-tools', destination: '/ch16-agents-tools', permanent: true },
      { source: '/ch52-ai-governance', destination: '/ch16-ai-governance', permanent: true },
      { source: '/ch53-capstone-customer-voice', destination: '/ch16-studio-customer-voice', permanent: true },
      // Part VI was rewritten as "D3M with AI Agents" (2026-06): the four former
      // ch17-* "operating the system" articles are retired and 301 to the closest
      // new survey article. Legacy marketing slugs chain straight to the new slugs.
      { source: '/ch54-data-product-view', destination: '/ch17-agentic-turn', permanent: true },
      { source: '/ch55-decision-memos', destination: '/ch17-text-to-sql', permanent: true },
      { source: '/ch56-monitoring-feedback', destination: '/ch17-predictive-workflows', permanent: true },
      { source: '/ch57-final-integrative-case', destination: '/ch17-horizon', permanent: true },
      { source: '/ch17-data-product', destination: '/ch17-agentic-turn', permanent: true },
      { source: '/ch17-decision-memos', destination: '/ch17-text-to-sql', permanent: true },
      { source: '/ch17-learning-loops', destination: '/ch17-predictive-workflows', permanent: true },
      { source: '/ch17-studio-final-case', destination: '/ch17-horizon', permanent: true },
      // legacy (pre-consolidation) merges, chained forward:
      { source: '/ch47-semantic-search', destination: '/ch14-embeddings', permanent: true },
      { source: '/ch50b-prompting', destination: '/ch16-llm-capabilities', permanent: true },

      // Studios MOVED to the Tigris bucket (content.vishalsingh.org/studios/*) and
      // are retired from public/. The gallery (/) lists them; legacy hub paths 301
      // to the content origin. Order matters: the bare gallery path and the pretty
      // single-segment slug resolve before the asset catch-all.
      { source: '/studios', destination: '/', permanent: true },

    ];
  },

  // ── Tier C proxy spokes (hub rewrites) ──────────────────────────────────
  // Each externally-deployed app/data-story is registered in lib/gallery.ts and
  // currently opens at its live *.vercel.app URL (new tab). To bring it UNDER
  // vishalsingh.org at the hub path below, uncomment its rule — but ONLY after
  // its origin is retrofitted, or /_next assets will 404 through the proxy:
  //   • Next origins → set `basePath` (+ `assetPrefix`) to the mount path in
  //                    THEIR OWN next.config (e.g. basePath: '/atlas/trade').
  //   • scrc-data    → Vite SPA: rebuild with `base: '/apps/scrc/'` (no basePath knob).
  // Keep the hub pinned to a current Next 16.3.x patch — this proxy path is the
  // surface the rewrite/middleware advisories touched.
  async rewrites() {
    return {
      beforeFiles: [
        // Must be beforeFiles: app/[slug] would otherwise match /zipcode etc.
        ...Object.entries(BOOK_ZONES).flatMap(([base, origin]) => [
          { source: base, destination: `${origin}${base}` },
          { source: `${base}/:path*`, destination: `${origin}${base}/:path*` },
        ]),
        // { source: '/atlas/well-being/:path*', destination: 'https://well-being-atlas.vercel.app/atlas/well-being/:path*' },
      ],
    };
  },
};

// remark-gfm enables GitHub-flavored markdown extensions: pipe tables,
// task lists, strikethrough, autolinks. Required for the comparison tables
// across Part 3.
//
// rehype-slug stamps a stable `id` on every heading so the in-page
// "On this page" rail (components/Book/OnThisPage.tsx) can scroll-spy and
// deep-link to sections. Passed in string form (not an imported function)
// so Turbopack can serialize the loader options — see Next 16 MDX + Turbopack.
//
// Note: remark-math/rehype-katex were evaluated but conflict with prose currency
// like "$3.50" across Part 3. Inline and display math are handled by the custom
// $...$ / $$...$$ parser in mdx-components.tsx plus the <Equation> and <M>
// components, all of which render with KaTeX. See mdx-components.tsx and
// components/Book/M.tsx.
const withMDX = createMDX({
  options: {
    remarkPlugins: [['remark-gfm', {}]],
    rehypePlugins: [['rehype-slug', {}]],
  },
});

export default withMDX(nextConfig);
