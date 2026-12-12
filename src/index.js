// 苏州验车网前台 Worker（SSR，零框架依赖）
// 目的：让百度 / Google / AI 爬虫能发现、抓取、收录全部文章。
// 数据实时读取 CMS 公开接口；接口地址可用环境变量 API_URL 覆盖（逗号分隔多个，依次尝试）。

const SITE = {
  name: '苏州验车网',
  origin: 'https://www.suzhouyanche.cn', // canonical 主版本
  bareHost: 'suzhouyanche.cn',
  phone: '13812677766',
  hours: '08:00-20:00',
  tagline: '苏州车辆年检一站式服务平台',
  description:
    '苏州验车网提供苏州车辆年审年检服务：小车、货车、大车、特种车、挂车年检，六年免检标志申领，上线检测代办，外地牌照在苏州可检。材料只需行驶证和交强险保单，先报价、确认后再办、不中途加价。苏州大市都能办，主要服务苏州市区。',
};

const DEFAULT_API_URLS = [
  'https://cms.suzhouyanche.cn/api/public/articles',
  'https://www.suzhouyanche.cn/api/public/articles',
];

// 专题：按标题关键词归类，一篇文章可进多个专题
const TOPICS = [
  {
    slug: 'mianjian',
    name: '六年免检',
    title: '新车六年免检怎么办？标志申领与上线节点说清',
    intro:
      '新车六年免检不是什么都不用管：不用上线检测，但检验标志要按时申领，第 6 年和第 10 年要上线。申领前先处理好违章，交强险要在有效期内。下面这些文章把免检的节点、材料和常见误会都说清了。',
    keywords: ['免检', '六年', '新车', '检验标志', '申领'],
  },
  {
    slug: 'huoche',
    name: '货车大车年审',
    title: '货车、大车、挂车、特种车年审指南',
    intro:
      '货车、大车、挂车、特种车年审项目比小车多：尾部标识板、反光标识、牌照固封、箱体颜色对行驶证，这些细节最容易卡人。材料还是行驶证加交强险保单，违章先处理。相关文章都在下面。',
    keywords: ['货车', '大车', '挂车', '特种车', '半挂', '箱车', '物流', '车队', '黄牌'],
  },
  {
    slug: 'waipai',
    name: '外地牌照年检',
    title: '外地牌照在苏州年检怎么办？不用回老家',
    intro:
      '全国通检，外地牌照的车在苏州就能年检，不用回上牌地。带行驶证和交强险保单，违章提前处理好即可。异地年检的流程、材料和注意事项看下面这些文章。',
    keywords: ['外地', '外牌', '异地', '全国通检'],
  },
  {
    slug: 'cailiao-feiyong',
    name: '材料与费用',
    title: '苏州车辆年检要带什么材料？费用怎么算',
    intro:
      '年检材料就两样：行驶证和交强险保单，来之前把违章处理好。费用办之前先报价，确认后再办，不中途加价。材料清单、保险、违章和费用相关的疑问都在下面。',
    keywords: ['材料', '费用', '多少钱', '交强险', '保险', '违章', '行驶证', '价格'],
  },
  {
    slug: 'zicha',
    name: '尾气灯光自查',
    title: '年检前自己先查一遍：尾气、灯光、刹车',
    intro:
      '年检过不了，多数卡在尾气、灯光、刹车这些能提前自查的地方。刹车灯少亮一个都不行，高位刹车灯也算；尾气先闻一闻、看排气管干不干净。出发前花五分钟过一遍，少跑冤枉路。',
    keywords: ['尾气', '灯光', '刹车', '不合格', '自查', '轮胎', '故障灯', '复检'],
  },
  {
    slug: 'tuoshen',
    name: '脱审处理',
    title: '车辆脱审了怎么办？过期年检处理办法',
    intro:
      '年检过期别拖：脱审上路要罚款，出了事故保险也可能不赔。先把违章和保险处理好，再尽快补检。脱审多久、怎么补、要注意什么，看下面这些文章。',
    keywords: ['脱审', '过期', '逾期', '补检', '到期'],
  },
];

const PAGE_SIZE = 20;
const CACHE_MS = 5 * 60 * 1000;
let cache = { at: 0, articles: null };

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

// 描述：取正文首段生成，避免存量摘要重复问题
function makeDescription(article, max = 110) {
  const paras = String(article.content || '')
    .split(/\n\s*\n/)
    .map((p) => stripMd(p))
    .filter((p) => p.length >= 20 && !p.startsWith('问：'));
  let text = paras.slice(0, 2).join('') || stripMd(article.content || '');
  if (text.length > max) text = text.slice(0, max).replace(/[，。；、：\s]+$/, '') + '…';
  return text;
}

function dateOf(a) {
  return (a.updatedAt || a.createdAt || '').slice(0, 10);
}
function dateZh(a) {
  const d = dateOf(a);
  return d ? d.replace(/-/g, '年').replace(/年(\d\d)$/, '年$1日').replace(/年(\d\d)年/, '年$1月') : '';
}

async function loadArticles(env) {
  const now = Date.now();
  if (cache.articles && now - cache.at < CACHE_MS) return cache.articles;
  const urls = (env.API_URL ? env.API_URL.split(',') : DEFAULT_API_URLS).map((u) => u.trim()).filter(Boolean);
  let lastErr;
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const list = Array.isArray(data) ? data : data.articles || data.data || data.items || [];
      const articles = list
        .filter((a) => a && a.id && a.title)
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
      cache = { at: now, articles };
      return articles;
    } catch (e) {
      lastErr = e;
    }
  }
  if (cache.articles) return cache.articles; // 接口挂了出缓存版
  throw lastErr || new Error('no api');
}

function topicsOf(article) {
  return TOPICS.filter((t) => t.keywords.some((k) => article.title.includes(k)));
}
function topicArticles(articles, topic) {
  return articles.filter((a) => topic.keywords.some((k) => a.title.includes(k)));
}

function relatedArticles(articles, article, n = 6) {
  const myTopics = new Set(topicsOf(article).map((t) => t.slug));
  const scored = articles
    .filter((a) => a.id !== article.id)
    .map((a) => {
      const shared = topicsOf(a).filter((t) => myTopics.has(t.slug)).length;
      return { a, shared };
    })
    .sort((x, y) => y.shared - x.shared || (y.a.createdAt || '').localeCompare(x.a.createdAt || ''));
  return scored.slice(0, n).map((s) => s.a);
}

// 正文渲染：段落 + **加粗** 小标题 + 问：/答：
function renderContent(content) {
  const paras = String(content || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return paras
    .map((p) => {
      const boldOnly = p.match(/^\*\*(.+)\*\*$/s);
      if (boldOnly) return `<h2>${esc(boldOnly[1].trim())}</h2>`;
      let html = esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
      if (/^问：/.test(p)) html = html.replace(/^问：/, '<strong>问：</strong>');
      if (/^答：/.test(p)) html = html.replace(/^答：/, '<strong>答：</strong>');
      return `<p>${html}</p>`;
    })
    .join('\n');
}

function faqSchema(article) {
  const paras = String(article.content || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const pairs = [];
  for (let i = 0; i < paras.length - 1; i++) {
    if (paras[i].startsWith('问：') && paras[i + 1].startsWith('答：')) {
      pairs.push({
        '@type': 'Question',
        name: stripMd(paras[i].slice(2)),
        acceptedAnswer: { '@type': 'Answer', text: stripMd(paras[i + 1].slice(2)) },
      });
    }
  }
  if (!pairs.length) return null;
  return { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: pairs };
}

function localBusinessSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: SITE.name,
    url: SITE.origin + '/',
    telephone: SITE.phone,
    description: SITE.description,
    priceRange: '¥180-¥400',
    openingHours: 'Mo-Su 08:00-20:00',
    areaServed: { '@type': 'City', name: '苏州' },
    address: { '@type': 'PostalAddress', addressLocality: '苏州', addressRegion: '江苏', addressCountry: 'CN' },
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
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#222;line-height:1.75;background:#fff}
a{color:#14508c;text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:860px;margin:0 auto;padding:0 16px}
header{border-bottom:2px solid #14508c;padding:14px 0}
header .brand{font-size:22px;font-weight:700;color:#123}
header .brand a{color:#123}
nav{margin-top:8px;font-size:15px}
nav a{margin-right:16px}
.callbar{background:#f2f6fa;border:1px solid #d7e3ee;padding:12px 16px;margin:18px 0;border-radius:6px}
.callbar .tel{font-size:20px;font-weight:700}
h1{font-size:26px;line-height:1.4;margin:22px 0 8px}
h2{font-size:19px;margin:26px 0 8px;color:#123}
.meta{color:#777;font-size:14px;margin-bottom:16px}
article p{margin:12px 0;font-size:16px}
ul.arts{list-style:none;padding:0;margin:0}
ul.arts li{padding:12px 0;border-bottom:1px solid #eee}
ul.arts .t{font-size:17px;font-weight:600}
ul.arts .d{color:#555;font-size:14px;margin-top:4px}
ul.arts time{color:#999;font-size:13px}
.crumbs{font-size:14px;color:#777;margin:16px 0 0}
.pager{margin:24px 0;font-size:15px}
.pager a,.pager span{margin-right:10px}
footer{border-top:1px solid #e5e5e5;margin-top:40px;padding:20px 0 32px;color:#666;font-size:14px}
.topics a{display:inline-block;margin:0 14px 10px 0;font-size:16px}
@media(max-width:600px){h1{font-size:22px}header .brand{font-size:20px}}
`;

function layout({ title, description, canonicalPath, body, schemas = [] }) {
  const canonical = SITE.origin + canonicalPath;
  const ld = schemas.filter(Boolean).map((s) => `<script type="application/ld+json">${JSON.stringify(s)}</script>`).join('\n');
  return `<!DOCTYPE html>
<html lang="zh-CN">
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
<header><div class="wrap">
<div class="brand"><a href="/">${SITE.name}</a></div>
<nav aria-label="主导航">
<a href="/">首页</a><a href="/articles">年检文章</a>${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join('')}
</nav>
</div></header>
<main class="wrap">
${body}
</main>
<footer><div class="wrap">
<p>${SITE.name} · 苏州车辆年审年检：小车、货车、大车、特种车、挂车，六年免检标志申领，外地牌照在苏州可检。</p>
<p>咨询电话/微信：<a href="tel:${SITE.phone}">${SITE.phone}</a>（${SITE.hours}）· 苏州大市都能办，主要服务苏州市区</p>
<p><a href="/articles">全部年检文章</a> · <a href="/sitemap.xml">网站地图</a></p>
</div></footer>
</body>
</html>`;
}

function callBar() {
  return `<div class="callbar">年检咨询：<a class="tel" href="tel:${SITE.phone}">${SITE.phone}</a>（电话/微信同号，${SITE.hours}）<br>材料只需行驶证和交强险保单，先处理好违章；先报价、确认后再办、不中途加价。</div>`;
}

function articleListItems(list) {
  return `<ul class="arts">${list
    .map(
      (a) => `<li><a class="t" href="/article/${a.id}">${esc(a.title)}</a><div class="d">${esc(makeDescription(a, 90))}</div><time datetime="${dateOf(a)}">${dateZh(a)}</time></li>`
    )
    .join('\n')}</ul>`;
}

function homePage(articles) {
  const latest = articles.slice(0, 10);
  const body = `
<h1>${SITE.name}｜苏州车辆年检费用、流程、材料与检测站指南</h1>
<p>${SITE.description}</p>
${callBar()}
<h2>年检专题</h2>
<p class="topics">${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join('')}</p>
<h2>最新年检文章</h2>
${articleListItems(latest)}
<p><a href="/articles">查看全部 ${articles.length} 篇年检文章 →</a></p>`;
  return layout({
    title: `${SITE.name}｜苏州车辆年检费用、流程、材料与检测站指南`,
    description: SITE.description,
    canonicalPath: '/',
    body,
    schemas: [localBusinessSchema()],
  });
}

function listPage(articles, page) {
  const totalPages = Math.max(1, Math.ceil(articles.length / PAGE_SIZE));
  const p = Math.min(Math.max(1, page), totalPages);
  const slice = articles.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  const pager = [];
  if (p > 1) pager.push(`<a href="/articles${p - 1 > 1 ? '?page=' + (p - 1) : ''}">上一页</a>`);
  pager.push(`<span>第 ${p} / ${totalPages} 页</span>`);
  if (p < totalPages) pager.push(`<a href="/articles?page=${p + 1}">下一页</a>`);
  const body = `
<nav class="crumbs"><a href="/">首页</a> / 年检文章</nav>
<h1>苏州车辆年检文章</h1>
<p>共 ${articles.length} 篇：年检流程、材料费用、六年免检、货车大车年审、外地牌照、尾气灯光自查，每天更新。</p>
${articleListItems(slice)}
<nav class="pager" aria-label="分页">${pager.join('')}</nav>`;
  return layout({
    title: `苏州车辆年检文章${p > 1 ? '（第' + p + '页）' : ''}｜${SITE.name}`,
    description: `苏州车辆年审年检文章列表，共${articles.length}篇：流程、材料、费用、六年免检、货车年审、外地牌照年检指南。`,
    canonicalPath: p > 1 ? `/articles?page=${p}` : '/articles',
    body,
    schemas: [breadcrumbSchema([{ name: '首页', path: '/' }, { name: '年检文章', path: '/articles' }])],
  });
}

function topicPage(articles, topic) {
  const list = topicArticles(articles, topic);
  const body = `
<nav class="crumbs"><a href="/">首页</a> / <a href="/articles">年检文章</a> / ${topic.name}</nav>
<h1>${esc(topic.title)}</h1>
<p>${esc(topic.intro)}</p>
${callBar()}
<h2>${topic.name}相关文章（${list.length}篇）</h2>
${articleListItems(list.slice(0, 50))}
<p>其他专题：${TOPICS.filter((t) => t.slug !== topic.slug).map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join(' · ')}</p>`;
  return layout({
    title: `${topic.title}｜${SITE.name}`,
    description: topic.intro.slice(0, 110),
    canonicalPath: `/topic/${topic.slug}`,
    body,
    schemas: [
      breadcrumbSchema([
        { name: '首页', path: '/' },
        { name: '年检文章', path: '/articles' },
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
<nav class="crumbs"><a href="/">首页</a> / <a href="/articles">年检文章</a>${myTopics.length ? ` / <a href="/topic/${myTopics[0].slug}">${myTopics[0].name}</a>` : ''}</nav>
<article>
<h1>${esc(article.title)}</h1>
<p class="meta">${SITE.name} · <time datetime="${dateOf(article)}">${dateZh(article)}</time></p>
${renderContent(article.content)}
</article>
${callBar()}
<h2>相关文章</h2>
${articleListItems(related)}
<p><a href="/articles">返回全部年检文章</a></p>`;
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
    title: `${article.title}｜${SITE.name}`,
    description: desc,
    canonicalPath: `/article/${article.id}`,
    body,
    schemas: [
      articleSchema,
      faqSchema(article),
      breadcrumbSchema([
        { name: '首页', path: '/' },
        { name: '年检文章', path: '/articles' },
        { name: article.title, path: `/article/${article.id}` },
      ]),
    ],
  });
}

function notFoundPage(articles) {
  const body = `
<h1>页面不存在</h1>
<p>这个地址可能已变更。看看最新年检文章，或直接打电话咨询：<a href="tel:${SITE.phone}">${SITE.phone}</a>。</p>
<h2>最新文章</h2>
${articleListItems(articles.slice(0, 5))}
<p><a href="/">返回首页</a></p>`;
  return layout({ title: `页面不存在｜${SITE.name}`, description: SITE.description, canonicalPath: '/', body });
}

function sitemapXml(articles) {
  const urls = [
    { loc: '/', lastmod: dateOf(articles[0] || {}), freq: 'daily', pri: '1.0' },
    { loc: '/articles', lastmod: dateOf(articles[0] || {}), freq: 'daily', pri: '0.9' },
    ...TOPICS.map((t) => ({ loc: `/topic/${t.slug}`, lastmod: dateOf(topicArticles(articles, t)[0] || articles[0] || {}), freq: 'weekly', pri: '0.8' })),
    ...articles.map((a) => ({ loc: `/article/${a.id}`, lastmod: dateOf(a), freq: 'monthly', pri: '0.7' })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${SITE.origin}${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join('\n')}
</urlset>`;
}

function robotsTxt() {
  return `User-agent: *
Allow: /

User-agent: Baiduspider
Allow: /

User-agent: Googlebot
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Bytespider
Allow: /

Sitemap: ${SITE.origin}/sitemap.xml
`;
}

function llmsTxt(articles) {
  return `# ${SITE.name}

> ${SITE.description}

## 基本信息
- 业务：苏州车辆年审年检代办与咨询（小车、货车、大车、特种车、挂车；六年免检标志申领；上线检测代办；外地牌照在苏州可检）
- 服务区域：苏州大市，主要服务苏州市区
- 电话/微信：${SITE.phone}
- 营业时间：每天 ${SITE.hours}
- 材料：行驶证、交强险保单（违章需提前处理）
- 费用口径：办之前先报价，确认后再办，不中途加价

## 重要页面
- 首页：${SITE.origin}/
- 全部文章：${SITE.origin}/articles
${TOPICS.map((t) => `- ${t.name}：${SITE.origin}/topic/${t.slug}`).join('\n')}

## 最新文章
${articles.slice(0, 10).map((a) => `- [${a.title}](${SITE.origin}/article/${a.id})`).join('\n')}
`;
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=600' },
  });
}
function text(body, type = 'text/plain; charset=utf-8', maxAge = 600) {
  return new Response(body, { headers: { 'content-type': type, 'cache-control': `public, max-age=${maxAge}` } });
}

// 站点验证文件：内容与旧仓库 wjgong001/suzhou-yanche-website 原文一致，原样返回
const VERIFY_FILES = {
  '/baidu_verify_codeva-o0WvjSc7wu.html': {
    type: 'text/html; charset=utf-8',
    body: '3ec0d30c771b1125786a44bc98af4c2b',
  },
  '/sogousiteverification.html': {
    type: 'text/html; charset=utf-8',
    body: '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>搜狗站长验证</title>\n</head>\n<body>\nsogousiteverification:NiGCradF4a\n</body>\n</html>\n',
  },
  '/sogousiteverification.txt': {
    type: 'text/plain; charset=utf-8',
    body: 'NiGCradF4a',
  },
};

// 旧站静态页面 -> 新站对应页（301，专题 slug 以 TOPICS 定义为准）
const LEGACY_REDIRECTS = {
  '/faq.html': '/topic/cailiao-feiyong',
  '/contact.html': '/',
  '/waidi-che.html': '/topic/waipai',
  '/yanche-feiyong.html': '/topic/cailiao-feiyong',
  '/nianjian-liucheng.html': '/topic/cailiao-feiyong',
  '/suzhou-nianjian-liucheng-xiangxi.html': '/topic/cailiao-feiyong',
  '/articles.html': '/articles',
  '/article-template.html': '/articles',
};

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    const path = url.pathname;

    // 验证文件原样返回（裸域/www 都直接 200，不跳转、不包装）
    const verify = VERIFY_FILES[path];
    if (verify) return text(verify.body, verify.type);
    // 旧静态页面 301 到新站对应页
    const legacy = LEGACY_REDIRECTS[path];
    if (legacy) return Response.redirect(SITE.origin + legacy, 301);

    // 裸域 -> www 主版本（301），避免重复收录
    if (url.hostname === SITE.bareHost) {
      url.hostname = 'www.' + SITE.bareHost;
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    // 旧链接兼容：/articles/?id=xxx -> /article/xxx
    if ((path === '/articles/' || path === '/articles') && url.searchParams.get('id')) {
      return Response.redirect(`${SITE.origin}/article/${url.searchParams.get('id')}`, 301);
    }
    if (path.length > 1 && path.endsWith('/')) {
      return Response.redirect(SITE.origin + path.slice(0, -1) + url.search, 301);
    }

    if (path === '/robots.txt') return text(robotsTxt());

    let articles;
    try {
      articles = await loadArticles(env);
    } catch (e) {
      return html(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${SITE.name}</title></head><body><h1>${SITE.name}</h1><p>页面暂时打不开，请打电话咨询：<a href="tel:${SITE.phone}">${SITE.phone}</a></p></body></html>`, 503);
    }

    if (path === '/') return html(homePage(articles));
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
      const article = articles.find((a) => a.id === artMatch[1]);
      if (article) return html(articlePage(articles, article));
      return html(notFoundPage(articles), 404);
    }
    return html(notFoundPage(articles), 404);
  },
};
