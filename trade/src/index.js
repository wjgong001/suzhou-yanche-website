// SuzhouTrade frontend Worker (SSR, zero framework dependencies)
// Theme (2026-12-12): used-car export from Suzhou, China, with independent
// pre-export inspection reports. Old sourcing-agent articles are filtered:
// only inspection / shipping / export guides stay visible.
// Article data is read live from the CMS public API; override with API_URL env
// (comma-separated, tried in order).

const SITE = {
  name: 'SuzhouTrade',
  origin: 'https://suzhoutrade.com', // canonical (bare domain, same as old site)
  wwwHost: 'www.suzhoutrade.com',
  whatsapp: '+853 6323 6249',
  whatsappLink: 'https://wa.me/85363236249?text=' + encodeURIComponent('Hi, I want to buy a used car from China. Model: / Year: / Budget: / Destination port:'),
  tagline: 'Buy Used Cars from China — We Find & Inspect It',
  description:
    'Tell us the model, year range and budget. We find the car in China, inspect it in person, and send a written condition report with photos and video before you pay. Export paperwork and shipping are arranged through licensed export partners.',
};

// Same-zone subrequests do not trigger the CMS worker route (learned on
// suzhouyanche.cn, 2026-12-12), so the workers.dev address must come first.
// NOTE: trade-cms workers.dev subdomain was returning 1042 when checked
// 2026-12-12 — enable it in the Cloudflare dashboard before cutover,
// and confirm the CMS worker's exact name there.
const DEFAULT_API_URLS = [
  'https://trade-cms.xiyinli001.workers.dev/api/public/articles',
  'https://cms.suzhoutrade.com/api/public/articles',
];

// Old sourcing-agent articles: keep only inspection/shipping/export guides
// (plus future used-car articles). Everything else is hidden site-wide.
const KEEP_RE = /inspect|pre-shipment|shipping|container|customs|freight|incoterms|logistics|landed cost|import duty|sea freight|air freight|\bcars?\b|vehicle|automobile/i;
// \btoys?\b 必须整词：2027-01-01 实测裸 toy 误伤 Toyota，新文被过滤成 404
const DROP_RE = /1688|dropship|to china\b|\btoys?\b|packaging industry|products to import|import business/i;
function isVisible(article) {
  return KEEP_RE.test(article.title) && !DROP_RE.test(article.title);
}

// Guide topics for internal linking
const TOPICS = [
  {
    slug: 'inspection',
    name: 'Inspection Guides',
    title: 'Car & Goods Inspection Guides',
    intro:
      'How pre-shipment inspection works, what inspectors actually check, and why an independent report matters before money changes hands.',
    keywords: /inspect|quality control|pre-shipment/i,
  },
  {
    slug: 'shipping-export',
    name: 'Shipping & Export Guides',
    title: 'Shipping and Export Guides from China',
    intro:
      'Containers, freight options, customs paperwork and Incoterms — the practical side of getting a car or goods out of China and into your port.',
    keywords: /shipping|container|customs|freight|incoterms|logistics|landed cost|import duty/i,
  },
];

const PAGE_SIZE = 20;
const CACHE_MS = 5 * 60 * 1000; // 文章数据进程内缓存 5 分钟
const FAIL_BACKOFF_MS = 60 * 1000; // 刷新失败后 60 秒内不再重试，避免打爆 CMS 额度
const FETCH_TIMEOUT_MS = 45 * 1000; // CMS 实测能慢到 20 秒以上，同步等待超时放宽到 45 秒
const EDGE_TTL_MS = 30 * 60 * 1000; // Cache API 缓存 30 分钟，过期刷新失败用过期缓存
// v2：2027-01-01 toy 误伤 Toyota 修复后换键，作废旧过滤结果的边缘缓存
const EDGE_KEY = 'https://cache.local/articles-trade-v2';
let cache = { at: 0, articles: null };
let inflight = null; // 并发请求合并为一次刷新
let lastFailAt = 0;
let lastErr = null;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripMd(s) {
  return String(s ?? '')
    .replace(/\*\*/g, '')
    .replace(/[#>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeDescription(article, max = 155) {
  const paras = String(article.content || '')
    .split(/\n\s*\n/)
    .map((p) => stripMd(p))
    .filter((p) => p.length >= 40 && !/^Q:/.test(p) && !/^\*\*/.test(p));
  let text = paras[0] || stripMd(article.content || '');
  if (text.length > max) text = text.slice(0, max).replace(/[\s,;:]+$/, '') + '…';
  return text;
}

function dateOf(a) {
  return (a.updatedAt || a.createdAt || '').slice(0, 10);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateEn(a) {
  const d = dateOf(a);
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${MONTHS[parseInt(m, 10) - 1]} ${parseInt(day, 10)}, ${y}`;
}


// Cache API 第二层缓存：跨 isolate 共享；本地测试无 caches 时降级跳过
async function edgeGet() {
  try {
    if (typeof caches === 'undefined' || !caches.default) return null;
    const res = await caches.default.match(EDGE_KEY);
    if (!res) return null;
    const d = await res.json();
    if (d && Array.isArray(d.articles) && d.articles.length) return d;
  } catch {}
  return null;
}
async function edgePut(articles) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return;
    await caches.default.put(
      EDGE_KEY,
      new Response(JSON.stringify({ at: Date.now(), articles }), {
        headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=604800' },
      })
    );
  } catch {}
}

async function refreshArticles(env) {
  const urls = (env.API_URL ? env.API_URL.split(',') : DEFAULT_API_URLS).map((u) => u.trim()).filter(Boolean);
  for (const url of urls) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: ctrl.signal,
        // 边缘缓存 5 分钟：跨 isolate/机房共享，CMS 实际被请求的次数大幅减少
        cf: { cacheTtl: 300, cacheEverything: true },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.articles || data.data || data.items || [];
      const articles = list
        .filter((a) => a && a.id && a.title && isVisible(a))
        .map((a) => ({
          id: String(a.id),
          title: String(a.title),
          content: String(a.content || ''),
          coverImage: a.coverImage || '',
          createdAt: a.createdAt || '',
          updatedAt: a.updatedAt || a.createdAt || '',
        }))
        .sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
      if (!articles.length) throw new Error('empty list');
      cache = { at: Date.now(), articles };
      await edgePut(articles);
      lastFailAt = 0;
      lastErr = null;
      return articles;
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  lastFailAt = Date.now();
  if (cache.articles) return cache.articles; // 刷新失败用旧缓存，绝不 503
  throw lastErr || new Error('no api'); // 从未取到数据才走兜底页
}

// 启动一次刷新（并发合并）；失败吞错返回 null，退避由 refreshArticles 记 lastFailAt
function startRefresh(env) {
  if (!inflight) {
    inflight = refreshArticles(env)
      .catch(() => null)
      .finally(() => { inflight = null; });
  }
  return inflight;
}

// 同步刷新（限时等待）：文章未命中时强制刷一次再判 404，
// 防新文被旧缓存挡住；超时/失败用旧缓存，绝不 503。
const SYNC_REFRESH_WAIT_MS = 12 * 1000;
async function refreshSync(env) {
  if (Date.now() - lastFailAt < FAIL_BACKOFF_MS) return cache.articles;
  await Promise.race([
    startRefresh(env),
    new Promise((r) => setTimeout(r, SYNC_REFRESH_WAIT_MS)),
  ]);
  return cache.articles;
}

// stale-while-revalidate：有任何缓存（进程内或 Cache API，哪怕过期）立即渲染，
// 过期则 ctx.waitUntil 后台刷新；只有完全没缓存才同步等 CMS。
// CMS 实测能慢到 20 秒以上，同步等会让首页在 200/503 间跳动。
async function loadArticles(env, ctx) {
  const now = Date.now();
  const backoff = now - lastFailAt < FAIL_BACKOFF_MS; // 刚失败过 60 秒内不重试，防雪崩打爆额度
  const bgRefresh = () => {
    if (backoff) return;
    const p = startRefresh(env);
    if (ctx && ctx.waitUntil) ctx.waitUntil(p); // 本地测试无 ctx 时跳过，不挂测试
  };
  if (cache.articles) {
    // 进程内缓存来自 CMS 按 5 分钟判新鲜，来自 Cache API 按 30 分钟判
    const ttl = cache.fromEdge ? EDGE_TTL_MS : CACHE_MS;
    if (now - cache.at >= ttl) bgRefresh();
    return cache.articles;
  }
  const edge = await edgeGet();
  if (edge) {
    cache = { at: edge.at || 0, articles: edge.articles, fromEdge: true };
    if (now - (edge.at || 0) >= EDGE_TTL_MS) bgRefresh();
    return edge.articles;
  }
  // 完全没缓存：同步等 CMS（45 秒超时），冷启动等一次换后面全缓存
  if (backoff && lastErr) throw lastErr;
  const articles = await startRefresh(env);
  if (articles) return articles;
  throw lastErr || new Error('no api');
}

function topicsOf(article) {
  return TOPICS.filter((t) => t.keywords.test(article.title));
}
function topicArticles(articles, topic) {
  return articles.filter((a) => topic.keywords.test(a.title));
}

function relatedArticles(articles, article, n = 6) {
  const myTopics = new Set(topicsOf(article).map((t) => t.slug));
  return articles
    .filter((a) => a.id !== article.id)
    .map((a) => ({ a, shared: topicsOf(a).filter((t) => myTopics.has(t.slug)).length }))
    .sort((x, y) => y.shared - x.shared || (y.a.createdAt || '').localeCompare(x.a.createdAt || ''))
    .slice(0, n)
    .map((s) => s.a);
}

// Body rendering: paragraphs + **bold** headings + Q:/A: blocks
function renderContent(content) {
  const paras = String(content || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return paras
    .map((p) => {
      const boldOnly = p.match(/^\*\*(.+)\*\*$/s);
      if (boldOnly) return `<h2>${esc(boldOnly[1].trim())}</h2>`;
      if (/(^|\n)(Q|A):/.test(p)) {
        return p.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
          const h = esc(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
          if (/^Q:/.test(line)) return `<p class="qa-q">${h}</p>`;
          if (/^A:/.test(line)) return `<p class="qa-a">${h}</p>`;
          return `<p>${h}</p>`;
        }).join('\n');
      }
      const html = esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
      return `<p>${html}</p>`;
    })
    .join('\n');
}

function faqSchemaFromPairs(pairs) {
  if (!pairs.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: pairs.map(([q, a]) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };
}

function faqSchema(article) {
  const paras = String(article.content || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const pairs = [];
  for (let i = 0; i < paras.length - 1; i++) {
    if (paras[i].startsWith('Q:') && paras[i + 1].startsWith('A:')) {
      pairs.push([stripMd(paras[i].slice(2)), stripMd(paras[i + 1].slice(2))]);
    }
  }
  return faqSchemaFromPairs(pairs);
}

function orgSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE.name,
    url: SITE.origin + '/',
    description: SITE.description,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'sales',
      telephone: SITE.whatsapp,
      url: SITE.whatsappLink,
    },
    areaServed: 'Worldwide',
    address: { '@type': 'PostalAddress', addressLocality: 'Suzhou', addressRegion: 'Jiangsu', addressCountry: 'CN' },
  };
}

function breadcrumbSchema(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      item: SITE.origin + it.path,
    })),
  };
}

const CSS = `
:root{
  --blue:#182c54; --blue-dark:#122140; --blue-soft:#eef2f8;
  --orange:#d96c00; --orange-dark:#b85a00;
  --ink:#1f2733; --gray:#5b6572; --faint:#8a94a3;
  --line:#e3e8ef; --bg:#f7f8fa; --white:#fff;
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:var(--ink);line-height:1.75;background:var(--bg);font-size:16px}
a{color:var(--blue);text-decoration:none}
a:hover{color:var(--orange-dark);text-decoration:underline}
.wrap{max-width:1020px;margin:0 auto;padding:0 20px}
header.site{background:var(--blue);color:#fff}
header.site .bar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0 14px}
.brand{font-size:24px;font-weight:700;letter-spacing:.5px;line-height:1.25}
.brand a{color:#fff}
.brand a:hover{text-decoration:none}
.brand .tag{display:block;font-size:13px;font-weight:400;color:#b9c6dc;margin-top:2px}
.head-wa{flex:none;text-align:right}
.head-wa .num{display:inline-block;background:var(--orange);color:#fff;font-size:17px;font-weight:700;padding:9px 18px;border-radius:6px}
.head-wa .num:hover{background:var(--orange-dark);text-decoration:none}
.head-wa .sub{display:block;font-size:12px;color:#b9c6dc;margin-top:5px}
nav.main{background:var(--white);border-bottom:1px solid var(--line)}
nav.main .wrap{display:flex;gap:4px;overflow-x:auto;white-space:nowrap;scrollbar-width:none}
nav.main .wrap::-webkit-scrollbar{display:none}
nav.main a{color:var(--ink);font-size:15px;padding:11px 13px;border-bottom:3px solid transparent}
nav.main a:hover{color:var(--orange-dark);text-decoration:none}
nav.main a.on{color:var(--blue);font-weight:700;border-bottom-color:var(--orange)}
main{padding:26px 0 8px}
main .sheet{background:var(--white);border:1px solid var(--line);border-radius:8px;padding:30px 36px 34px}
@media(max-width:640px){main .sheet{padding:22px 18px 26px;border-radius:0;border-left:0;border-right:0}main{padding-top:0}.wrap{padding:0 14px}header.site .bar{padding:14px 0 12px}.brand{font-size:20px}.brand .tag{font-size:12px}.head-wa .num{font-size:15px;padding:8px 13px}.head-wa .sub{display:none}}
h1{font-size:27px;line-height:1.4;margin:6px 0 12px;color:var(--blue-dark)}
h2{font-size:20px;line-height:1.5;margin:32px 0 12px;color:var(--blue-dark);padding-left:11px;border-left:4px solid var(--orange)}
p{margin:12px 0}
.lede{font-size:17px;color:#39434f}
.meta{color:var(--faint);font-size:14px;margin:0 0 18px;padding-bottom:16px;border-bottom:1px solid var(--line)}
.crumbs{font-size:14px;color:var(--faint);margin:0 0 10px}
.crumbs a{color:var(--gray)}
.hero{padding:8px 0 4px}
.hero h1{font-size:30px;margin-top:2px}
.hero .lede{max-width:680px}
.hero-btns{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0 6px}
.btn{display:inline-block;padding:12px 26px;border-radius:6px;font-size:17px;font-weight:700}
.btn-wa{background:var(--orange);color:#fff}
.btn-wa:hover{background:var(--orange-dark);color:#fff;text-decoration:none}
.btn-ghost{background:var(--white);color:var(--blue);border:1.5px solid var(--blue)}
.btn-ghost:hover{background:var(--blue-soft);text-decoration:none}
.hero-points{display:flex;flex-wrap:wrap;gap:8px 26px;margin:16px 0 2px;padding:14px 0 0;border-top:1px solid var(--line);font-size:15px;color:var(--gray)}
.hero-points b{color:var(--blue-dark)}
.svc{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:16px 0 4px}
.svc div{border:1px solid var(--line);border-top:3px solid var(--blue);border-radius:6px;padding:15px 16px 13px;background:var(--white)}
.svc b{display:block;font-size:17px;color:var(--blue-dark);margin-bottom:4px}
.svc span{font-size:14px;color:var(--gray);line-height:1.65}
@media(max-width:760px){.svc{grid-template-columns:1fr}}
.steps{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:16px 0 4px}
.steps div{padding:4px 2px 0}
.steps i{display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:var(--blue);color:#fff;font-style:normal;font-weight:700;font-size:15px;margin-bottom:9px}
.steps b{display:block;color:var(--blue-dark);margin-bottom:3px}
.steps span{font-size:14px;color:var(--gray);line-height:1.65}
@media(max-width:760px){.steps{grid-template-columns:repeat(2,1fr)}}
.topic-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:16px 0 4px}
.topic-grid a{display:block;border:1px solid var(--line);border-radius:6px;padding:15px 16px;background:var(--blue-soft);color:var(--blue-dark);font-weight:700;font-size:16px}
.topic-grid a small{display:block;font-weight:400;color:var(--gray);font-size:13px;margin-top:3px;line-height:1.6}
.topic-grid a:hover{border-color:var(--blue);text-decoration:none;color:var(--blue-dark)}
@media(max-width:640px){.topic-grid{grid-template-columns:1fr}}
ul.arts{list-style:none;padding:0;margin:6px 0 0}
ul.arts li{padding:15px 2px;border-bottom:1px solid var(--line)}
ul.arts li:last-child{border-bottom:0}
ul.arts .t{font-size:17px;font-weight:600;color:var(--ink);line-height:1.55}
ul.arts .t:hover{color:var(--orange-dark)}
ul.arts .d{color:var(--gray);font-size:14px;line-height:1.7;margin-top:5px}
ul.arts time{display:block;color:var(--faint);font-size:13px;margin-top:6px}
.more{margin:20px 0 2px;font-size:16px;font-weight:600}
.callbar{background:var(--blue-soft);border:1px solid #d3ddef;border-left:4px solid var(--orange);border-radius:6px;padding:17px 20px;margin:26px 0 6px}
.callbar .tel{font-size:22px;font-weight:700;color:var(--orange-dark)}
.callbar .tel:hover{text-decoration:underline}
.callbar p{margin:5px 0 0;font-size:15px;color:#39434f}
article p{font-size:17px;line-height:1.85;margin:14px 0}
article h2{font-size:19px}
article p.qa-q{background:var(--blue-soft);border-radius:6px;padding:13px 17px;font-weight:600;color:var(--blue-dark)}
article p.qa-a{padding-left:17px;border-left:3px solid var(--line)}
@media(max-width:640px){article p{font-size:16px}h1{font-size:23px}.hero h1{font-size:25px}h2{font-size:18px}}
.pager{display:flex;align-items:center;gap:14px;margin:26px 0 4px;font-size:15px}
.pager a{border:1px solid var(--line);border-radius:6px;padding:8px 18px;color:var(--blue);font-weight:600;background:var(--white)}
.pager a:hover{border-color:var(--blue);text-decoration:none}
.pager span{color:var(--gray)}
.other-topics{margin-top:24px;padding-top:18px;border-top:1px solid var(--line);color:var(--gray);font-size:15px}
footer.site{background:var(--blue-dark);color:#c3cfe2;margin-top:44px;padding:30px 0 36px;font-size:14px;line-height:1.8}
footer.site .fname{color:#fff;font-size:17px;font-weight:700;margin-bottom:6px}
footer.site a{color:#e8edf5}
footer.site .ftel{color:#ffb25e;font-weight:700;font-size:17px}
footer.site p{margin:5px 0}
footer.site .flinks{margin-top:14px;padding-top:14px;border-top:1px solid #2a3c5f}
footer.site .flinks a{margin-right:18px}
`;

const NAV = [
  ['/', 'Home'],
  ['/how-it-works', 'How It Works'],
  ['/inspection', 'Inspection'],
  ['/export-process', 'Export Process'],
  ['/import/nigeria', 'Import by Country'],
  ['/model/toyota-rav4', 'Models'],
  ['/articles', 'Guides'],
  ['/faq', 'FAQ'],
];

function layout({ title, description, canonicalPath, body, schemas = [], current = '' }) {
  const navLink = (href, label) => `<a href="${href}"${current === href ? ' class="on" aria-current="page"' : ''}>${label}</a>`;
  const canonical = SITE.origin + canonicalPath;
  const ld = schemas.filter(Boolean).map((s) => `<script type="application/ld+json">${JSON.stringify(s)}</script>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canonical)}">
<style>${CSS}</style>
${ld}
</head>
<body>
<header class="site"><div class="wrap bar">
<div class="brand"><a href="/">${SITE.name}</a><span class="tag">${SITE.tagline}</span></div>
<div class="head-wa"><a class="num" href="${SITE.whatsappLink}">WhatsApp ${SITE.whatsapp}</a><span class="sub">Message us with the car you are looking for</span></div>
</div></header>
<nav class="main" aria-label="Main navigation"><div class="wrap">
${NAV.map(([href, label]) => navLink(href, label)).join('')}
</div></nav>
<main><div class="wrap"><div class="sheet">
${body}
</div></div></main>
<footer class="site"><div class="wrap">
<p class="fname">${SITE.name}</p>
<p>Used cars sourced in China to order, inspected before export. Export paperwork and shipping arranged through licensed export partners.</p>
<p>WhatsApp: <a class="ftel" href="${SITE.whatsappLink}">${SITE.whatsapp}</a></p>
<p class="flinks"><a href="/">Home</a><a href="/how-it-works">How It Works</a><a href="/inspection">Inspection</a><a href="/export-process">Export Process</a><a href="/articles">Guides</a><a href="/faq">FAQ</a><a href="/privacy">Privacy</a><a href="/sitemap.xml">Sitemap</a></p>
</div></footer>
</body>
</html>`;
}

function callBar() {
  return `<div class="callbar">Looking for a specific car? Message us on WhatsApp: <a class="tel" href="${SITE.whatsappLink}">${SITE.whatsapp}</a><p>Tell us the model, year range and your destination port. We check what is available locally, inspect the car, and send you the report before you decide.</p></div>`;
}

function articleListItems(list) {
  return `<ul class="arts">${list
    .map(
      (a) => `<li><a class="t" href="/article/${a.id}">${esc(a.title)}</a><div class="d">${esc(makeDescription(a, 130))}</div><time datetime="${dateOf(a)}">${dateEn(a)}</time></li>`
    )
    .join('\n')}</ul>`;
}

function stepsHtml() {
  return `<div class="steps">
<div><i>1</i><b>Tell us what you want</b><span>Model, year range, budget and destination port, over WhatsApp.</span></div>
<div><i>2</i><b>We find and inspect</b><span>We check cars available in Suzhou and inspect the serious candidates in person.</span></div>
<div><i>3</i><b>You get the report</b><span>Written condition report with photos and video. You decide with the facts in hand.</span></div>
<div><i>4</i><b>Export and shipping</b><span>Paperwork and shipping arranged through licensed export partners to your port.</span></div>
</div>`;
}

function homePage(articles) {
  const latest = articles.slice(0, 8);
  const body = `
<section class="hero">
<h1>Buy Used Cars from China — Tell Us the Model, We Find &amp; Inspect It</h1>
<p class="lede">${SITE.description}</p>
<div class="hero-btns"><a class="btn btn-wa" href="${SITE.whatsappLink}">WhatsApp ${SITE.whatsapp}</a><a class="btn btn-ghost" href="/how-it-works">How it works</a></div>
<div class="hero-points"><span><b>Every car inspected</b> before export</span><span><b>Written report</b> with photos and video</span><span>Export via <b>licensed partners</b></span></div>
</section>
<h2>Why buy through us</h2>
<div class="svc">
<div><b>We know cars</b><span>Vehicle inspection is our daily work in Suzhou. We check the things that decide whether a used car is worth shipping: accident history signs, engine and gearbox condition, mileage consistency, rust and flood damage.</span></div>
<div><b>Report before payment</b><span>You see the inspection report, photos and video first. If the car is not right, we say so and keep looking.</span></div>
<div><b>Local, on the ground</b><span>We are in Suzhou, near Shanghai port. Cars are sourced, inspected and prepared locally, not bought blind from a listing.</span></div>
</div>
<h2>How it works</h2>
${stepsHtml()}
<p class="more"><a href="/how-it-works">Read the full process →</a></p>
<h2>Import to your country</h2>
<div class="topic-grid">${COUNTRIES.map((c) => `<a href="/import/${c.slug}">China to ${esc(c.name)}<small>Delivery to ${esc(c.port)}, inspected before export</small></a>`).join('')}</div>
<h2>Models buyers ask us to find</h2>
<div class="topic-grid">${MODELS.map((m) => `<a href="/model/${m.slug}">Used ${esc(m.name)} from China<small>Price on request, report before payment</small></a>`).join('')}</div>
<h2>Guides for buyers</h2>
<div class="topic-grid">${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}<small>${esc(t.intro)}</small></a>`).join('')}</div>
<h2>Latest guides</h2>
${articleListItems(latest)}
<p class="more"><a href="/articles">View all ${articles.length} guides →</a></p>
${callBar()}`;
  return layout({
    title: 'Buy Used Cars from China — We Find & Inspect It | SuzhouTrade',
    description: SITE.description,
    canonicalPath: '/',
    body,
    current: '/',
    schemas: [orgSchema()],
  });
}

function howItWorksPage() {
  const body = `
<nav class="crumbs"><a href="/">Home</a> / How It Works</nav>
<h1>How Buying a Used Car from Suzhou Works</h1>
<p class="lede">No fixed stock list and no pressure. Cars here move fast, so we work to order: you tell us what you need, we find it locally, inspect it, and only then talk money.</p>
${stepsHtml()}
<h2>1. Tell us what you are looking for</h2>
<p>Message us on <a href="${SITE.whatsappLink}">WhatsApp ${SITE.whatsapp}</a> with the model, year range, fuel type, budget and your destination port. The more specific you are, the faster we can tell you whether it is realistic from Suzhou.</p>
<h2>2. We source and inspect</h2>
<p>We check cars available through local dealers, auctions and private sellers in the Suzhou area. Promising cars get a hands-on inspection: body and paint, frame and underbody, engine and gearbox, electronics, tires, and the paperwork that has to match the car. See <a href="/inspection">what the inspection covers</a>.</p>
<h2>3. You review the report</h2>
<p>You receive a written condition report with photos and video, including the faults we found — not just the good angles. Price is quoted per car, based on the actual vehicle and shipping route. We do not publish fixed prices because no two used cars are the same.</p>
<h2>4. Export paperwork and shipping</h2>
<p>Once you confirm, export formalities and shipping are arranged through licensed export partners. We coordinate the car side: deregistration, preparation, delivery to port and loading photos. Details are on the <a href="/export-process">export process page</a>.</p>
<h2>What it costs</h2>
<p>The total depends on the car, its condition, and freight to your port. You get one clear quote for the specific car before committing, and the inspection findings are part of that conversation — if a car needs work, that is priced in or the car is rejected.</p>
${callBar()}`;
  return layout({
    title: 'How It Works — Buying a Used Car from Suzhou, China | SuzhouTrade',
    description:
      'Tell us the car you want, we source and inspect it in Suzhou, you review the written report, then export and shipping are arranged through licensed partners.',
    canonicalPath: '/how-it-works',
    body,
    current: '/how-it-works',
    schemas: [breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'How It Works', path: '/how-it-works' }])],
  });
}

function inspectionPage(articles) {
  const guides = topicArticles(articles, TOPICS[0]).slice(0, 6);
  const body = `
<nav class="crumbs"><a href="/">Home</a> / Inspection</nav>
<h1>Pre-Export Car Inspection in Suzhou</h1>
<p class="lede">We inspect every car ourselves before it is offered for export. Vehicle inspection is our daily work, and the report you get is written for a buyer who cannot see the car in person.</p>
<h2>What we check</h2>
<div class="svc">
<div><b>Body and structure</b><span>Paint thickness, panel gaps, welds and seams, frame rails and underbody — the signs of accident repair and rust.</span></div>
<div><b>Engine and gearbox</b><span>Cold start, idle, exhaust smoke and smell, leaks, gear shifts under load, fault codes where readable.</span></div>
<div><b>History consistency</b><span>Mileage against wear on pedals, seats and steering wheel; service records and registration documents against the VIN plate.</span></div>
<div><b>Flood and fire signs</b><span>Silt in hidden corners, corroded connectors, musty trim, replaced carpets — flood cars are rejected, not discounted.</span></div>
<div><b>Electronics and safety</b><span>Lights, airbags and warning lamps, air conditioning, windows, and a road test for brakes, steering and suspension noise.</span></div>
<div><b>Photos and video</b><span>Walk-around video, cold-start video, underbody and engine-bay photos, close-ups of every fault we find.</span></div>
</div>
<h2>What you receive</h2>
<p>A written condition report in plain English: overall verdict, fault list with severity, photo and video evidence, and our honest view on whether the car is worth shipping to your market. If it is not, we tell you before any money moves.</p>
<h2>Inspection guides</h2>
${articleListItems(guides)}
${callBar()}`;
  return layout({
    title: 'Pre-Export Car Inspection in Suzhou, China | SuzhouTrade',
    description:
      'Every car is inspected in person before export: body and structure, engine and gearbox, mileage consistency, flood signs, electronics. Written report with photos and video.',
    canonicalPath: '/inspection',
    body,
    current: '/inspection',
    schemas: [breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Inspection', path: '/inspection' }])],
  });
}

function exportProcessPage(articles) {
  const guides = topicArticles(articles, TOPICS[1]).slice(0, 6);
  const body = `
<nav class="crumbs"><a href="/">Home</a> / Export Process</nav>
<h1>Export Process: From Suzhou to Your Port</h1>
<p class="lede">Export paperwork and international shipping are handled through licensed export partners. Our job is the car: sourcing, inspection, preparation and getting it to the port in the condition the report promised.</p>
<h2>The steps</h2>
<div class="steps">
<div><i>1</i><b>Confirm the car</b><span>You approve the inspection report and the quoted total for that specific car.</span></div>
<div><i>2</i><b>Deregistration</b><span>The car is deregistered in China and export documents are prepared by the licensed partner.</span></div>
<div><i>3</i><b>Preparation and port delivery</b><span>Cleaning, fluids check, loading photos, delivery to Shanghai or the agreed port.</span></div>
<div><i>4</i><b>Shipping</b><span>Container or RoRo depending on route and your preference; bill of lading and documents sent to you.</span></div>
</div>
<h2>What you need to check on your side</h2>
<p>Import rules differ by country: maximum vehicle age, steering side, emissions standards, duties and taxes. Check your local rules before ordering — we will ask about them, but the final word is your customs authority. Tell us your destination port early so freight is quoted on the right route.</p>
<h2>Timelines and prices</h2>
<p>Both depend on the car, the paperwork queue and vessel schedules, so we quote them per order rather than promising fixed numbers here. What we can promise: you know the inspection result and the full quote before you commit.</p>
<h2>Shipping and export guides</h2>
${articleListItems(guides)}
${callBar()}`;
  return layout({
    title: 'Export Process — Shipping a Used Car from China | SuzhouTrade',
    description:
      'How export works: confirm the inspected car, deregistration, preparation and port delivery, container or RoRo shipping through licensed export partners.',
    canonicalPath: '/export-process',
    body,
    current: '/export-process',
    schemas: [breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Export Process', path: '/export-process' }])],
  });
}

const FAQ_PAIRS = [
  ['Do you have a stock list of cars?', 'No fixed list. Used cars in Suzhou sell quickly, so we source to order. Tell us the model, year range and budget on WhatsApp and we check what is actually available, then inspect the best candidates.'],
  ['How do I know the car is in good condition?', 'We inspect every car in person before export and send a written condition report with photos and video, including faults. Vehicle inspection is our daily work. You decide after seeing the report, not before.'],
  ['What does a car cost in total?', 'It depends on the specific car and freight to your port, so we quote per car. The quote covers the car as inspected; shipping and export handling are itemized so you can see where the money goes. Import duties and taxes in your country are yours to check locally.'],
  ['Which countries do you ship to?', 'We work with buyers in Central Asia, the Middle East and Africa, and can quote other routes through our licensed export partners. Tell us your destination port and we will confirm feasibility and freight.'],
  ['Who handles the export paperwork?', 'Export formalities are handled through licensed export partners in China. We handle sourcing, inspection, preparation and port delivery, and coordinate documents with the partner until the bill of lading is issued.'],
  ['Can you find a specific model or year?', 'Usually, if it was sold in China in reasonable numbers. Send the exact model, year range, fuel type and any must-have options. If it is unrealistic from Suzhou, we will tell you straight away.'],
  ['How do I start?', 'Message us on WhatsApp at +853 6323 6249 with the car you want and your destination port. We reply with availability, then inspection reports for real cars.'],
];

function faqPage() {
  const body = `
<nav class="crumbs"><a href="/">Home</a> / FAQ</nav>
<h1>Frequently Asked Questions</h1>
${FAQ_PAIRS.map(([q, a]) => `<h2>${esc(q)}</h2><p>${esc(a)}</p>`).join('\n')}
${callBar()}`;
  return layout({
    title: 'FAQ — Buying Used Cars from Suzhou, China | SuzhouTrade',
    description:
      'Stock, inspection reports, total cost, shipping countries, export paperwork and how to start buying a used car from Suzhou, China.',
    canonicalPath: '/faq',
    body,
    current: '/faq',
    schemas: [
      faqSchemaFromPairs(FAQ_PAIRS),
      breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'FAQ', path: '/faq' }]),
    ],
  });
}

function privacyPage() {
  const body = `
<nav class="crumbs"><a href="/">Home</a> / Privacy</nav>
<h1>Privacy</h1>
<p>This site does not run advertising trackers. If you message us on WhatsApp, we use your messages only to answer your inquiry and arrange the car you asked about. Inspection reports and documents are shared only with you and, where needed for export, with the licensed export partner handling your shipment.</p>
${callBar()}`;
  return layout({
    title: 'Privacy | SuzhouTrade',
    description: 'How SuzhouTrade handles your messages and documents.',
    canonicalPath: '/privacy',
    body,
    schemas: [breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Privacy', path: '/privacy' }])],
  });
}

function listPage(articles, page) {
  const totalPages = Math.max(1, Math.ceil(articles.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), totalPages);
  const slice = articles.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  const pager = [];
  if (p > 1) pager.push(`<a href="/articles${p - 1 > 1 ? '?page=' + (p - 1) : ''}">Previous</a>`);
  pager.push(`<span>Page ${p} / ${totalPages}</span>`);
  if (p < totalPages) pager.push(`<a href="/articles?page=${p + 1}">Next</a>`);
  const body = `
<nav class="crumbs"><a href="/">Home</a> / Guides</nav>
<h1>Guides: Inspection, Shipping and Export from China</h1>
<p class="lede">${articles.length} practical guides on inspecting cars and goods, containers, freight, customs and export paperwork.</p>
<div class="topic-grid">${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}<small>${esc(t.intro)}</small></a>`).join('')}</div>
${articleListItems(slice)}
<nav class="pager" aria-label="Pagination">${pager.join('')}</nav>`;
  return layout({
    title: `Inspection, Shipping & Export Guides${p > 1 ? ' (Page ' + p + ')' : ''} | SuzhouTrade`,
    description: `Practical guides on pre-export inspection, containers, freight, customs and shipping from China. ${articles.length} articles.`,
    canonicalPath: p > 1 ? `/articles?page=${p}` : '/articles',
    body,
    current: '/articles',
    schemas: [breadcrumbSchema([{ name: 'Home', path: '/' }, { name: 'Guides', path: '/articles' }])],
  });
}

function topicPage(articles, topic) {
  const list = topicArticles(articles, topic);
  const body = `
<nav class="crumbs"><a href="/">Home</a> / <a href="/articles">Guides</a> / ${topic.name}</nav>
<h1>${esc(topic.title)}</h1>
<p class="lede">${esc(topic.intro)}</p>
${callBar()}
<h2>${topic.name} (${list.length})</h2>
${articleListItems(list.slice(0, 50))}
<p class="other-topics">Other topics: ${TOPICS.filter((t) => t.slug !== topic.slug).map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join(' · ')}</p>`;
  return layout({
    title: `${topic.title} | SuzhouTrade`,
    description: topic.intro,
    canonicalPath: `/topic/${topic.slug}`,
    body,
    current: '/articles',
    schemas: [
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Guides', path: '/articles' },
        { name: topic.name, path: `/topic/${topic.slug}` },
      ]),
    ],
  });
}

function articlePage(articles, article) {
  const desc = makeDescription(article);
  const related = relatedArticles(articles, article);
  const myTopics = topicsOf(article);
  const body = `
<nav class="crumbs"><a href="/">Home</a> / <a href="/articles">Guides</a>${myTopics.length ? ` / <a href="/topic/${myTopics[0].slug}">${myTopics[0].name}</a>` : ''}</nav>
<article>
<h1>${esc(article.title)}</h1>
<p class="meta">${SITE.name} · <time datetime="${dateOf(article)}">${dateEn(article)}</time></p>
${renderContent(article.content)}
</article>
<h2>Looking for a car, not just a guide</h2>
<p>Start from your destination: ${COUNTRIES.map((c) => `<a href="/import/${c.slug}">import from China to ${esc(c.name)}</a>`).join(' · ')}. Or from the model: ${MODELS.map((m) => `<a href="/model/${m.slug}">used ${esc(m.name)}</a>`).join(' · ')}.</p>
${callBar()}
<h2>Related guides</h2>
${articleListItems(related)}
<p class="more"><a href="/articles">← All guides</a></p>`;
  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: desc,
    datePublished: article.createdAt,
    dateModified: article.updatedAt || article.createdAt,
    author: { '@type': 'Organization', name: SITE.name },
    publisher: { '@type': 'Organization', name: SITE.name },
    mainEntityOfPage: `${SITE.origin}/article/${article.id}`,
  };
  return layout({
    title: `${article.title} | SuzhouTrade`,
    description: desc,
    canonicalPath: `/article/${article.id}`,
    body,
    current: '/articles',
    schemas: [
      articleSchema,
      faqSchema(article),
      breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Guides', path: '/articles' },
        { name: article.title, path: `/article/${article.id}` },
      ]),
    ],
  });
}

function notFoundPage(articles) {
  const body = `
<h1>Page not found</h1>
<p>That address may have moved when we rebuilt the site. Try the latest guides, or message us on WhatsApp: <a href="${SITE.whatsappLink}">${SITE.whatsapp}</a>.</p>
<h2>Latest guides</h2>
${articleListItems(articles.slice(0, 5))}
<p class="more"><a href="/">← Back to home</a></p>`;
  return layout({ title: 'Page Not Found | SuzhouTrade', description: SITE.description, canonicalPath: '/', body });
}


// --- Inquiry landing pages (2026-12-25 repositioning: quote-first, source to order) ---
const COUNTRIES = [
  { slug:'nigeria', name:'Nigeria', port:'Lagos (Apapa / Tin Can)', intro:'Nigeria is one of the biggest markets for used cars from China. Most buyers want durable Japanese and Chinese SUVs and sedans that local mechanics know well, shipped to Lagos by RoRo or container.',
    notes:'Check the current Nigerian import rules before you order: vehicle age limits, duty and levies, and the documents your clearing agent needs all change from time to time, and the final word is Nigeria Customs. Left-hand drive is the norm. Tell us your clearing agent early so the paperwork names and details match what they expect at Apapa or Tin Can.' },
  { slug:'kenya', name:'Kenya', port:'Mombasa', intro:'Kenyan buyers import used cars through Mombasa in large numbers, and Chinese-market SUVs, pickups and hybrids are getting more common on Kenyan roads. We source to order in China and inspect before anything ships.',
    notes:'Kenya has age limits and pre-export inspection requirements for used vehicles, and right-hand drive is the standard. Cars sold new in China are left-hand drive, so be clear about what you can register before ordering. Confirm the current KEBS and KRA requirements with your clearing agent in Mombasa, then tell us the exact specification you need.' },
  { slug:'ghana', name:'Ghana', port:'Tema', intro:'Ghanaian buyers bring used cars in through Tema, and demand for affordable SUVs and sedans from China keeps growing. We find the car after you ask, inspect it in person, and quote the full route to Tema.',
    notes:'Check Ghana import rules before ordering: age limits, duty calculation and any restrictions on vehicle types are set by Ghana Customs and can change. Left-hand drive is standard in Ghana, which suits cars from the Chinese market. Share your clearing agent details early so documents are prepared the way they need them.' },
  { slug:'uae', name:'UAE (Dubai)', port:'Jebel Ali, Dubai', intro:'Dubai is both a market and a re-export hub for used cars from China. Buyers in the UAE and traders re-exporting through Jebel Ali ask us for SUVs, sedans and new-energy cars sourced to order and inspected before export.',
    notes:'If the car stays in the UAE, check local registration, age and specification requirements with the RTA or your emirate authority. If it is re-export, tell us the final destination country as well, because that affects which cars make sense and what documents the licensed export partner prepares. Jebel Ali handles both RoRo and container shipments.' },
  { slug:'central-asia', name:'Central Asia', port:'your nearest rail or road terminal', intro:'Buyers in Kazakhstan, Uzbekistan, Kyrgyzstan and neighbouring markets import Chinese-market cars in volume, by rail, road and sea routes. We source to order, inspect in person, and quote delivery to your terminal through licensed export partners.',
    notes:'Import rules, age limits, duties and registration requirements differ by country and change often, so confirm the current rules with your local broker before ordering. Tell us your city and preferred terminal, fuel type and budget, and we will check which models are realistic to source and ship on your route.' },
];
const MODELS = [
  { slug:'toyota-rav4', name:'Toyota RAV4', intro:'The RAV4 is one of the most requested used SUVs from China: simple mechanicals, parts everywhere, and good resale in Africa, the Middle East and Central Asia. Chinese-market RAV4s come in petrol and hybrid versions.',
    check:'On a RAV4 we pay special attention to accident repair on the front structure, hybrid battery health on hybrid versions, gearbox behaviour when hot, and mileage consistency against interior wear.' },
  { slug:'toyota-corolla', name:'Toyota Corolla', intro:'The Corolla is the default affordable sedan for many import markets. Chinese-market Corollas, including hybrid versions, are plentiful, which means we can be picky about condition instead of taking the first car offered.',
    check:'On a Corolla we check for taxi or ride-hailing use signs, engine oil consumption signs, CVT behaviour, and whether the mileage matches pedal, seat and steering-wheel wear.' },
  { slug:'haval-h6', name:'Haval H6', intro:'The Haval H6 is one of China best-selling SUVs and a frequent export request: big cabin, modern equipment, and prices below Japanese rivals of the same year. Petrol and hybrid versions both appear on the used market.',
    check:'On an H6 we check turbo and gearbox behaviour, electronics and screens, suspension noise over rough roads, and service history, because equipment-heavy cars need everything working before they ship.' },
  { slug:'byd-ev', name:'BYD Electric & Hybrid Cars', intro:'BYD is the most asked-about Chinese new-energy brand overseas. Used BYD electric and plug-in hybrid cars can be sourced to order, but battery condition decides whether a specific car is worth shipping.',
    check:'On a BYD we focus on battery health indicators, charging behaviour, fault codes, accident repair around the battery pack, and whether charging standards suit your country. If the battery story does not add up, we say so and keep looking.' },
  { slug:'toyota-land-cruiser-prado', name:'Toyota Land Cruiser & Prado', intro:'Land Cruiser and Prado requests are about durability: buyers want a frame SUV that survives bad roads and holds value. Good examples in China are not cheap and not plentiful, so honest inspection matters more than speed.',
    check:'On a Land Cruiser or Prado we check frame rust and repair, four-wheel-drive engagement, suspension, engine smoke and leaks, and any sign the odometer story does not match the wear.' },
  { slug:'honda-cr-v', name:'Honda CR-V', intro:'The CR-V is a steady export request alongside the RAV4: comfortable, economical, and easy to maintain in most import markets. Chinese-market CR-Vs include petrol and hybrid versions.',
    check:'On a CR-V we check CVT behaviour, engine condition and oil signs, accident repair, hybrid system health where fitted, and electronics including driver-assistance warnings.' },
];
function waLink(text){ return 'https://wa.me/85363236249?text=' + encodeURIComponent(text); }
function countryPage(c){
  const body = `
<nav class="crumbs"><a href="/">Home</a> / Import to ${esc(c.name)}</nav>
<h1>Import Used Cars from China to ${esc(c.name)}</h1>
<p class="lede">${esc(c.intro)}</p>
<div class="hero-btns"><a class="btn btn-wa" href="${waLink('Hi, I want to import a used car from China to '+c.name+'. Model: / Year: / Budget:')}">Ask on WhatsApp</a></div>
<h2>How it works for ${esc(c.name)} buyers</h2>
<p>You do not pick from a fixed stock list here, because used cars in China sell fast and a listing photo proves nothing. Instead you tell us the model, year range, fuel type and budget on WhatsApp. We check what is actually available through local dealers and sellers, shortlist the serious candidates, and inspect them in person. Inspection is our daily work: body and structure, engine and gearbox, mileage consistency, flood and accident signs, electronics and a road test.</p>
<p>You then receive a written condition report with photos and video, including the faults we found, plus one clear quote for that specific car and the route to ${esc(c.port)}. Freight is quoted per route and per shipment method, because RoRo and container prices move with vessel schedules. You decide after seeing the report. If the car is not right, we say so and keep looking.</p>
<h2>Shipping to ${esc(c.port)}</h2>
<p>Cars leave China by RoRo vessel or in a container, depending on the route, the car and your preference. RoRo is usually simpler for a single drivable car. A container protects the car better and can make sense when shipping more than one vehicle or adding parts. Export paperwork and shipping are arranged through licensed export partners; we handle sourcing, inspection, preparation and delivery to port, and coordinate documents until the bill of lading is issued.</p>
<h2>Before you order</h2>
<p>${esc(c.notes)}</p>
<p>Also budget beyond the car itself: freight, insurance if you want it, clearing agent fees, duty and taxes at destination, and local registration. We quote the China side clearly per car; destination charges are yours to confirm locally, and any seller who promises you an exact landed total without knowing your clearing situation is guessing.</p>
<h2>Popular models we are asked to find</h2>
<div class="topic-grid">${MODELS.map(m=>`<a href="/model/${m.slug}">${esc(m.name)}<small>Price on request, inspected before export</small></a>`).join('')}</div>
<h2>Start with a message</h2>
<p>Send the model, year range, budget and destination port. We reply with what is realistic, then inspection reports for real cars. No report, no payment pressure.</p>
${callBar()}`;
  return layout({ title:`Import Used Cars from China to ${c.name} — Inspected Before Export | SuzhouTrade`,
    description:`Buy a used car from China for delivery to ${c.port}. Tell us the model and budget, we find and inspect it, send a written report with photos and video, then quote the route.`,
    canonicalPath:`/import/${c.slug}`, body,
    schemas:[orgSchema(), breadcrumbSchema([{name:'Home',path:'/'},{name:`Import to ${c.name}`,path:`/import/${c.slug}`}])] });
}
function modelPage(m){
  const body = `
<nav class="crumbs"><a href="/">Home</a> / ${esc(m.name)}</nav>
<h1>Used ${esc(m.name)} from China — Price on Request, Inspected Before Export</h1>
<p class="lede">${esc(m.intro)}</p>
<div class="hero-btns"><a class="btn btn-wa" href="${waLink('Hi, I am looking for a used '+m.name+' from China. Year: / Budget: / Destination port:')}">Ask for a ${esc(m.name)} on WhatsApp</a></div>
<h2>No stock list, no invented price</h2>
<p>We do not publish a fixed price for the ${esc(m.name)}, because the honest price depends on year, mileage, condition and where the car has to go. A cheap headline price for a car that does not exist helps nobody. Tell us the year range, fuel type, budget and destination port, and we check what is actually available in China right now.</p>
<h2>We find it, then inspect it</h2>
<p>${esc(m.check)} Every candidate that looks serious gets inspected in person before it is offered to you. You receive a written condition report with photos and video, fault list included, and a quote for that specific car plus shipping to your port, quoted per route.</p>
<p>If the inspection says the car is not worth shipping, we tell you and keep looking. That is the whole point of working this way: you are buying the report first and the car second.</p>
<h2>Export and shipping</h2>
<p>Once you confirm a car, export paperwork and shipping are arranged through licensed export partners, by RoRo or container depending on route. We prepare the car, deliver it to port and send loading photos. Import rules, duties and taxes at destination differ by country, so check your local rules or ask your clearing agent before ordering.</p>
<h2>Where buyers ask us to ship</h2>
<div class="topic-grid">${COUNTRIES.map(c=>`<a href="/import/${c.slug}">China to ${esc(c.name)}<small>Delivery to ${esc(c.port)}</small></a>`).join('')}</div>
${callBar()}`;
  return layout({ title:`Used ${m.name} from China — Price on Request | SuzhouTrade`,
    description:`Looking for a used ${m.name} from China. Tell us year, budget and destination port; we find it, inspect it in person and send a written report with photos and video before you pay.`,
    canonicalPath:`/model/${m.slug}`, body,
    schemas:[orgSchema(), breadcrumbSchema([{name:'Home',path:'/'},{name:m.name,path:`/model/${m.slug}`}])] });
}

const STATIC_PAGES = [
  { path: '/', pri: '1.0', freq: 'weekly' },
  { path: '/how-it-works', pri: '0.9', freq: 'monthly' },
  { path: '/inspection', pri: '0.9', freq: 'monthly' },
  { path: '/export-process', pri: '0.9', freq: 'monthly' },
  { path: '/faq', pri: '0.8', freq: 'monthly' },
  { path: '/articles', pri: '0.8', freq: 'weekly' },
  { path: '/privacy', pri: '0.3', freq: 'yearly' },
  ...COUNTRIES.map((c) => ({ path: `/import/${c.slug}`, pri: '0.9', freq: 'monthly' })),
  ...MODELS.map((m) => ({ path: `/model/${m.slug}`, pri: '0.9', freq: 'monthly' })),
];

function sitemapXml(articles) {
  const latest = dateOf(articles[0] || {});
  const urls = [
    ...STATIC_PAGES.map((p) => ({ loc: p.path, lastmod: latest, freq: p.freq, pri: p.pri })),
    ...TOPICS.map((t) => ({ loc: `/topic/${t.slug}`, lastmod: dateOf(topicArticles(articles, t)[0] || articles[0] || {}), freq: 'weekly', pri: '0.7' })),
    ...articles.map((a) => ({ loc: `/article/${a.id}`, lastmod: dateOf(a), freq: 'monthly', pri: '0.6' })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${SITE.origin}${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join('\n')}
</urlset>`;
}

function robotsTxt() {
  return `User-agent: *
Allow: /

User-agent: Googlebot
Allow: /

User-agent: Bingbot
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

Sitemap: ${SITE.origin}/sitemap.xml
`;
}

function llmsTxt(articles) {
  return `# ${SITE.name}

> ${SITE.description}

## About
- Business: buy used cars from China to order; buyer asks first, we then source the car in China and inspect it before export
- Selling point: we inspect every car ourselves and send a written condition report with photos and video before payment
- Export paperwork and shipping: arranged through licensed export partners
- Markets: Nigeria, Kenya, Ghana, UAE (Dubai), Central Asia, other routes on request
- Contact: WhatsApp ${SITE.whatsapp} (${SITE.whatsappLink})
- No fixed stock list or published prices: cars are sourced to order and quoted per vehicle

## Key pages
- Home: ${SITE.origin}/
- How it works: ${SITE.origin}/how-it-works
- Inspection: ${SITE.origin}/inspection
- Export process: ${SITE.origin}/export-process
- FAQ: ${SITE.origin}/faq
- Guides: ${SITE.origin}/articles
${TOPICS.map((t) => `- ${t.name}: ${SITE.origin}/topic/${t.slug}`).join('\n')}
${COUNTRIES.map((c) => `- Import used cars from China to ${c.name}: ${SITE.origin}/import/${c.slug}`).join('\n')}
${MODELS.map((m) => `- Used ${m.name} from China, price on request: ${SITE.origin}/model/${m.slug}`).join('\n')}

## Latest guides
${articles.slice(0, 10).map((a) => `- [${a.title}](${SITE.origin}/article/${a.id})`).join('\n')}
`;
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // 错误页不进边缘缓存，避免新文 404 被缓存 10 分钟
      'cache-control': status >= 400 ? 'no-store' : 'public, max-age=300, s-maxage=600',
    },
  });
}
function text(body, type = 'text/plain; charset=utf-8', maxAge = 600) {
  return new Response(body, { headers: { 'content-type': type, 'cache-control': `public, max-age=${maxAge}` } });
}

// Old sourcing-agent pages -> closest new page (301). Old site had no real
// verification meta/files (checked 2026-12-12: fallback returned homepage).
const LEGACY_REDIRECTS = {
  '/index.html': '/',
  '/services.html': '/how-it-works',
  '/pricing.html': '/how-it-works',
  '/faq.html': '/faq',
  '/cases.html': '/inspection',
  '/coverage.html': '/export-process',
  '/contact.html': '/',
  '/privacy.html': '/privacy',
  '/how-to-verify-supplier-china.html': '/inspection',
  '/avoid-fake-suppliers-china.html': '/inspection',
  '/factory-visit-cost-china.html': '/inspection',
  '/can-someone-visit-factory-china.html': '/inspection',
  '/china-sample-receiving-service.html': '/articles',
  '/check-chinese-company-remotely.html': '/inspection',
  '/articles/index.html': '/articles',
};

export default {
  async fetch(request, env = {}, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    const legacy = LEGACY_REDIRECTS[path];
    if (legacy && !url.searchParams.get('id')) return Response.redirect(SITE.origin + legacy, 301);

    // www -> bare-domain canonical (301), same canonical as the old site
    if (url.hostname === SITE.wwwHost) {
      url.hostname = 'suzhoutrade.com';
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    // Old article links: /articles/?id=xxx and /articles/index.html?id=xxx
    if ((path === '/articles/' || path === '/articles' || path === '/articles/index.html') && url.searchParams.get('id')) {
      return Response.redirect(`${SITE.origin}/article/${url.searchParams.get('id')}`, 301);
    }
    if (path.length > 1 && path.endsWith('/')) {
      return Response.redirect(SITE.origin + path.slice(0, -1) + url.search, 301);
    }

    if (path === '/robots.txt') return text(robotsTxt());

    // Static theme pages do not need CMS data
    if (path === '/how-it-works') return html(howItWorksPage());
    if (path === '/faq') return html(faqPage());
    if (path === '/privacy') return html(privacyPage());
    const countryMatch = path.match(/^\/import\/([a-z-]+)$/);
    if (countryMatch) { const c = COUNTRIES.find((x) => x.slug === countryMatch[1]); if (c) return html(countryPage(c)); }
    const modelMatch = path.match(/^\/model\/([a-z0-9-]+)$/);
    if (modelMatch) { const m = MODELS.find((x) => x.slug === modelMatch[1]); if (m) return html(modelPage(m)); }

    let articles;
    try {
      articles = await loadArticles(env, ctx);
    } catch (e) {
      return html(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${SITE.name}</title></head><body><h1>${SITE.name}</h1><p>${esc(SITE.tagline)}</p><p>Site temporarily unavailable. Message us on WhatsApp: <a href="${SITE.whatsappLink}">${SITE.whatsapp}</a></p></body></html>`, 503);
    }

    if (path === '/') return html(homePage(articles));
    if (path === '/inspection') return html(inspectionPage(articles));
    if (path === '/export-process') return html(exportProcessPage(articles));
    if (path === '/articles') return html(listPage(articles, parseInt(url.searchParams.get('page') || '1', 10) || 1));
    if (path === '/sitemap.xml') return text(sitemapXml(articles), 'application/xml; charset=utf-8', 600);
    if (path === '/llms.txt') return text(llmsTxt(articles));

    const topicMatch = path.match(/^\/topic\/([a-z-]+)$/);
    if (topicMatch) {
      const topic = TOPICS.find((t) => t.slug === topicMatch[1]);
      if (topic) return html(topicPage(articles, topic));
      return html(notFoundPage(articles), 404);
    }
    const artMatch = path.match(/^\/article\/([A-Za-z0-9_-]+)$/);
    if (artMatch) {
      let article = articles.find((a) => a.id === artMatch[1]);
      if (!article && Date.now() - cache.at > 60 * 1000) {
        // 未命中且缓存不是刚刷的：强制同步刷新一次再判，避免新文被旧缓存判 404
        articles = (await refreshSync(env)) || articles;
        article = articles.find((a) => a.id === artMatch[1]);
      }
      if (article) return html(articlePage(articles, article));
      return html(notFoundPage(articles), 404);
    }
    return html(notFoundPage(articles), 404);
  },
};
