// 苏州验车网前台 Worker（SSR，零框架依赖）
// 目的：让百度 / Google / AI 爬虫能发现、抓取、收录全部文章。
// 数据实时读取 CMS 公开接口；接口地址可用环境变量 API_URL 覆盖（逗号分隔多个，依次尝试）。

const SITE = {
  name: '苏州验车网',
  origin: 'https://www.suzhouyanche.cn', // canonical 主版本
  bareHost: 'suzhouyanche.cn',
  phone: '13812677766',
  consultHours: '08:00-20:00', // 电话/微信咨询时间，每天
  handleHours: '周一到周六 8:30–16:45', // 办理时间；大车周一到周五，周六只验小车
  tagline: '苏州车辆年检一站式服务平台',
  description:
    '苏州验车网提供苏州车辆年审年检服务：小车、货车、大车、特种车、挂车年检，六年免检标志申领，上线检测代办，外地牌照在苏州可检。材料行驶证必带，交强险基本电子化、网上能查到即可。费用：小车检测费200–350元、复检免费，大车约400–1000元，代办费另算100–200元，先报价、确认后再办、不中途加价。办理时间周一到周六8:30–16:45，大车周一到周五、周六只验小车；电话咨询每天8:00–20:00。苏州大市都能办，主要服务苏州市区。',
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
    faqs: [
      { q: '六年免检是不是什么都不用办？', a: '不用上线检测，但检验标志要按时申领；第6年和第10年要上线检测。申领前先把违章处理好，交强险要在有效期内。' },
      { q: '免检申领要带什么？', a: '行驶证必带，交强险基本电子化、网上能查到即可；有违章先处理完再申领。' },
      { q: '免检期间车出过事故，还能免检吗？', a: '出过造成人员伤亡事故等情况，免检资格会受影响，要按上线检测办。具体以交管12123上显示的检验有效期和提示为准，不确定先电话问清再出发。' },
    ],
  },
  {
    slug: 'huoche',
    name: '货车大车年审',
    title: '货车、大车、挂车、特种车年审指南',
    intro:
      '货车、大车、挂车、特种车年审项目比小车多：尾部标识板、反光标识、牌照固封、箱体颜色对行驶证，这些细节最容易卡人。材料还是行驶证必带，交强险基本电子化、网上能查到即可，违章先处理。大车办理是周一到周五，周六只验小车。相关文章都在下面。',
    keywords: ['货车', '大车', '挂车', '特种车', '半挂', '箱车', '物流', '车队', '黄牌'],
    faqs: [
      { q: '大车年审什么时间办？', a: '大车办理是周一到周五8:30–16:45，周六只验小车，别周六开大车白跑一趟。' },
      { q: '货车年审最容易卡在哪？', a: '尾部标识板、反光标识、牌照固封、箱体颜色和行驶证对不上，这些细节最容易卡。出发前对着行驶证把外观过一遍。' },
      { q: '大车年检多少钱？', a: '大车检测费约400–1000元，看车型、吨位和所在区域；代办费另算100–200元，办之前先报价、确认后再办。' },
    ],
  },
  {
    slug: 'waipai',
    name: '外地牌照年检',
    title: '外地牌照在苏州年检怎么办？不用回老家',
    intro:
      '全国通检，外地牌照的车在苏州就能年检，不用回上牌地。行驶证必带，交强险基本电子化、网上能查到即可，违章提前处理好。异地年检的流程、材料和注意事项看下面这些文章。',
    keywords: ['外地', '外牌', '异地', '全国通检'],
    faqs: [
      { q: '外地牌照在苏州能年检吗？', a: '能。全国通检，外地牌照的车在苏州就能办，不用回上牌地。' },
      { q: '外地牌照年检要带什么？', a: '行驶证必带，交强险基本电子化、网上能查到即可；违章提前处理好，免得到现场卡住。' },
      { q: '外地牌照年检时间怎么安排？', a: '办理时间周一到周六8:30–16:45，大车周一到周五、周六只验小车。电话咨询每天8:00–20:00。' },
    ],
  },
  {
    slug: 'cailiao-feiyong',
    name: '材料与费用',
    title: '苏州车辆年检要带什么材料？费用怎么算',
    intro:
      '年检材料行驶证必带，交强险基本电子化、网上能查到即可，来之前把违章处理好。费用：小车检测费200–350元、复检免费，大车约400–1000元，代办费另算100–200元；办之前先报价，确认后再办，不中途加价。办理时间周一到周六8:30–16:45，大车周一到周五、周六只验小车。材料清单、保险、违章和费用相关的疑问都在下面。',
    keywords: ['材料', '费用', '多少钱', '交强险', '保险', '违章', '行驶证', '价格'],
    faqs: [
      { q: '年检要带什么材料？', a: '行驶证必带，交强险基本电子化、网上能查到即可；来之前先把违章处理好。' },
      { q: '苏州年检多少钱？', a: '小车检测费200–350元、复检免费，大车约400–1000元；代办费另算100–200元。区域和车型不同收费有差别，办之前先报价、确认后再办、不中途加价。' },
      { q: '有违章没处理，能先年检吗？', a: '不能。违章没处理完，年检手续走不下去，先处理违章再来办，免得白跑一趟。' },
    ],
  },
  {
    slug: 'zicha',
    name: '尾气灯光自查',
    title: '年检前自己先查一遍：尾气、灯光、刹车',
    intro:
      '年检过不了，多数卡在尾气、灯光、刹车这些能提前自查的地方。刹车灯少亮一个都不行，高位刹车灯也算；尾气先闻一闻、看排气管干不干净。出发前花五分钟过一遍，少跑冤枉路。',
    keywords: ['尾气', '灯光', '刹车', '不合格', '自查', '轮胎', '故障灯', '复检'],
    faqs: [
      { q: '年检前自己先查哪几样？', a: '先查灯光（刹车灯、高位刹车灯少亮一个都不行）、轮胎规格和磨损、故障灯有没有亮，再闻一闻尾气、看排气管干不干净。' },
      { q: '刹车灯不亮能过年检吗？', a: '不能，刹车灯少亮一个都不合格，高位刹车灯也算。出发前踩一脚刹车，让人站在车后帮你看一眼。' },
      { q: '第一次没过，复检还要交钱吗？', a: '复检免费。修好不合格的项目再回来复检，带好行驶证即可。' },
    ],
  },
  {
    slug: 'tuoshen',
    name: '脱审处理',
    title: '车辆脱审了怎么办？过期年检处理办法',
    intro:
      '年检过期别拖：脱审上路要罚款，出了事故保险也可能不赔。先把违章和保险处理好，再尽快补检。脱审多久、怎么补、要注意什么，看下面这些文章。',
    keywords: ['脱审', '过期', '逾期', '补检', '到期'],
    faqs: [
      { q: '年检过期了还能开吗？', a: '别开。脱审上路要罚款，出了事故保险也可能不赔。先把违章和保险处理好，尽快补检。' },
      { q: '脱审了怎么补检？', a: '先处理违章、确认交强险在有效期内，再带行驶证来补检。办理时间周一到周六8:30–16:45，大车周一到周五。' },
      { q: '脱审多久会被注销？', a: '连续3个检验周期未取得检验合格标志，车辆会被强制注销。过期别拖，越早补越省事。' },
    ],
  },
];

const PAGE_SIZE = 20;
const CACHE_MS = 5 * 60 * 1000; // 文章数据进程内缓存 5 分钟
const FAIL_BACKOFF_MS = 60 * 1000; // 刷新失败后 60 秒内不再重试，避免打爆 CMS 额度
const FETCH_TIMEOUT_MS = 45 * 1000; // CMS 实测能慢到 20 秒以上，同步等待超时放宽到 45 秒
const EDGE_TTL_MS = 30 * 60 * 1000; // Cache API 缓存 30 分钟，过期刷新失败用过期缓存
const EDGE_KEY = 'https://cache.local/articles-yanche';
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

function normalizeArticles(list) {
  return list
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
}

// 直读 KV（绕开慢 CMS，2026-12-13）：CMS 的 _c 整表缓存 TTL 只有 60 秒，
// 过期后逐篇顺序全量读，接口慢到 20-38 秒还吃 KV 读取额度；CMS 代码又无法
// 安全在编辑器改。前台绑同一命名空间：读 _c 并续命到 1 天；无 _c 时并行
// 全量读一遍重建 _c。任何异常抛给调用方回退 API fetch。
async function refreshFromKV(env) {
  const kv = env.YANCHE_ARTICLES;
  const cached = await kv.get('_c');
  if (cached) {
    const articles = normalizeArticles(JSON.parse(cached));
    if (!articles.length) throw new Error('empty _c');
    // 续命：把 _c 的过期时间推到 1 天后，避免 CMS 的 60 秒 TTL 反复触发全量读
    try { await kv.put('_c', cached, { expirationTtl: 86400 }); } catch {}
    return articles;
  }
  const keys = [];
  let cursor;
  do {
    const page = await kv.list(cursor ? { cursor } : {});
    for (const k of page.keys) if (!k.name.startsWith('_')) keys.push(k.name);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const raws = await Promise.all(keys.map((name) => kv.get(name)));
  const list = [];
  for (const raw of raws) {
    if (!raw) continue;
    try { list.push(JSON.parse(raw)); } catch {}
  }
  const articles = normalizeArticles(list);
  if (!articles.length) throw new Error('empty kv');
  try { await kv.put('_c', JSON.stringify(articles), { expirationTtl: 86400 }); } catch {}
  return articles;
}

async function refreshArticles(env) {
  // 优先直读 KV；无绑定（本地测试）或 KV 异常时回退 API fetch
  if (env.YANCHE_ARTICLES) {
    try {
      const articles = await refreshFromKV(env);
      cache = { at: Date.now(), articles };
      await edgePut(articles);
      lastFailAt = 0;
      lastErr = null;
      return articles;
    } catch (e) {
      lastErr = e; // 落到下面 API 路径再试
    }
  }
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
      const articles = normalizeArticles(list);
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
      if (/^问：/.test(p)) return `<p class="qa-q">${html}</p>`;
      if (/^答：/.test(p)) return `<p class="qa-a">${html}</p>`;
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
    priceRange: '¥200-¥1000',
    openingHours: 'Mo-Sa 08:30-16:45',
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
:root{
  --blue:#182c54; --blue-dark:#122140; --blue-soft:#eef2f8;
  --orange:#d96c00; --orange-dark:#b85a00;
  --ink:#1f2733; --gray:#5b6572; --faint:#8a94a3;
  --line:#e3e8ef; --bg:#f7f8fa; --white:#fff;
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;color:var(--ink);line-height:1.75;background:var(--bg);font-size:16px}
a{color:var(--blue);text-decoration:none}
a:hover{color:var(--orange-dark);text-decoration:underline}
.wrap{max-width:1020px;margin:0 auto;padding:0 20px}
.narrow{max-width:780px}

/* 顶部栏 */
header.site{background:var(--blue);color:#fff}
header.site .bar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0 14px}
.brand{font-size:24px;font-weight:700;letter-spacing:1px;line-height:1.25}
.brand a{color:#fff}
.brand a:hover{text-decoration:none}
.brand .tag{display:block;font-size:13px;font-weight:400;color:#b9c6dc;letter-spacing:2px;margin-top:2px}
.head-tel{flex:none;text-align:right}
.head-tel .num{display:inline-block;background:var(--orange);color:#fff;font-size:19px;font-weight:700;padding:8px 18px;border-radius:6px;letter-spacing:.5px}
.head-tel .num:hover{background:var(--orange-dark);text-decoration:none}
.head-tel .sub{display:block;font-size:12px;color:#b9c6dc;margin-top:5px}
nav.main{background:var(--white);border-bottom:1px solid var(--line)}
nav.main .wrap{display:flex;gap:4px;overflow-x:auto;white-space:nowrap;scrollbar-width:none}
nav.main .wrap::-webkit-scrollbar{display:none}
nav.main a{color:var(--ink);font-size:15px;padding:11px 13px;border-bottom:3px solid transparent}
nav.main a:hover{color:var(--orange-dark);text-decoration:none}
nav.main a.on{color:var(--blue);font-weight:700;border-bottom-color:var(--orange)}

main{padding:26px 0 8px}
main .sheet{background:var(--white);border:1px solid var(--line);border-radius:8px;padding:30px 36px 34px}
@media(max-width:640px){main .sheet{padding:22px 18px 26px;border-radius:0;border-left:0;border-right:0}main{padding-top:0}.wrap{padding:0 14px}header.site .bar{padding:14px 0 12px}.brand{font-size:21px}.head-tel .num{font-size:16px;padding:7px 13px}.head-tel .sub{display:none}}

h1{font-size:27px;line-height:1.45;margin:6px 0 12px;color:var(--blue-dark)}
h2{font-size:20px;line-height:1.5;margin:32px 0 12px;color:var(--blue-dark);padding-left:11px;border-left:4px solid var(--orange)}
h2.plain{border-left:0;padding-left:0}
p{margin:12px 0}
.lede{font-size:17px;color:#39434f}
.meta{color:var(--faint);font-size:14px;margin:0 0 18px;padding-bottom:16px;border-bottom:1px solid var(--line)}
.crumbs{font-size:14px;color:var(--faint);margin:0 0 10px}
.crumbs a{color:var(--gray)}

/* 首屏 */
.hero{padding:8px 0 4px}
.hero h1{font-size:30px;margin-top:2px}
.hero .lede{max-width:640px}
.hero-btns{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0 6px}
.btn{display:inline-block;padding:12px 26px;border-radius:6px;font-size:17px;font-weight:700}
.btn-call{background:var(--orange);color:#fff}
.btn-call:hover{background:var(--orange-dark);color:#fff;text-decoration:none}
.btn-ghost{background:var(--white);color:var(--blue);border:1.5px solid var(--blue)}
.btn-ghost:hover{background:var(--blue-soft);text-decoration:none}
.hero-points{display:flex;flex-wrap:wrap;gap:8px 26px;margin:16px 0 2px;padding:14px 0 0;border-top:1px solid var(--line);font-size:15px;color:var(--gray)}
.hero-points b{color:var(--blue-dark)}

/* 服务项目 / 流程 */
.svc{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:16px 0 4px}
.svc div{border:1px solid var(--line);border-top:3px solid var(--blue);border-radius:6px;padding:15px 16px 13px;background:var(--white)}
.svc b{display:block;font-size:17px;color:var(--blue-dark);margin-bottom:4px}
.svc span{font-size:14px;color:var(--gray);line-height:1.65}
@media(max-width:760px){.svc{grid-template-columns:repeat(2,1fr)}}
@media(max-width:460px){.svc{grid-template-columns:1fr 1fr;gap:10px}.svc div{padding:12px}.svc b{font-size:15px}.svc span{font-size:13px}}
.steps{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:16px 0 4px;counter-reset:step}
.steps div{padding:4px 2px 0}
.steps i{display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:var(--blue);color:#fff;font-style:normal;font-weight:700;font-size:15px;margin-bottom:9px}
.steps b{display:block;color:var(--blue-dark);margin-bottom:3px}
.steps span{font-size:14px;color:var(--gray);line-height:1.65}
@media(max-width:760px){.steps{grid-template-columns:repeat(2,1fr)}}

/* 专题入口 */
.topic-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:16px 0 4px}
.topic-grid a{display:block;border:1px solid var(--line);border-radius:6px;padding:15px 16px;background:var(--blue-soft);color:var(--blue-dark);font-weight:700;font-size:16px}
.topic-grid a small{display:block;font-weight:400;color:var(--gray);font-size:13px;margin-top:3px;line-height:1.6}
.topic-grid a:hover{border-color:var(--blue);text-decoration:none;color:var(--blue-dark)}
@media(max-width:760px){.topic-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:460px){.topic-grid{grid-template-columns:1fr}}

/* 文章列表 */
ul.arts{list-style:none;padding:0;margin:6px 0 0}
ul.arts li{padding:15px 2px;border-bottom:1px solid var(--line)}
ul.arts li:last-child{border-bottom:0}
ul.arts .t{font-size:17px;font-weight:600;color:var(--ink);line-height:1.55}
ul.arts .t:hover{color:var(--orange-dark)}
ul.arts .d{color:var(--gray);font-size:14px;line-height:1.7;margin-top:5px}
ul.arts time{display:block;color:var(--faint);font-size:13px;margin-top:6px}
.more{margin:20px 0 2px;font-size:16px;font-weight:600}

/* 咨询条 */
.callbar{background:var(--blue-soft);border:1px solid #d3ddef;border-left:4px solid var(--orange);border-radius:6px;padding:17px 20px;margin:26px 0 6px}
.callbar .tel{font-size:23px;font-weight:700;color:var(--orange-dark);letter-spacing:.5px}
.callbar .tel:hover{text-decoration:underline}
.callbar p{margin:5px 0 0;font-size:15px;color:#39434f}

/* 文章正文 */
article p{font-size:17px;line-height:1.85;margin:14px 0}
article h2{font-size:19px}
article p.qa-q{background:var(--blue-soft);border-radius:6px;padding:13px 17px;font-weight:600;color:var(--blue-dark)}
article p.qa-a{padding-left:17px;border-left:3px solid var(--line)}
@media(max-width:640px){article p{font-size:16px}h1{font-size:23px}.hero h1{font-size:25px}h2{font-size:18px}}

/* 分页 */
.pager{display:flex;align-items:center;gap:14px;margin:26px 0 4px;font-size:15px}
.pager a{border:1px solid var(--line);border-radius:6px;padding:8px 18px;color:var(--blue);font-weight:600;background:var(--white)}
.pager a:hover{border-color:var(--blue);text-decoration:none}
.pager span{color:var(--gray)}
.other-topics{margin-top:24px;padding-top:18px;border-top:1px solid var(--line);color:var(--gray);font-size:15px}
.other-topics a{margin-right:4px}

/* 页脚 */
.related-svc{background:#182c54;border:3px solid #f07d00;box-shadow:0 4px 18px rgba(24,44,84,.28);margin-top:38px;padding:22px 20px;border-radius:10px;box-sizing:border-box}.related-svc h2{margin:0 0 14px;border:0;padding:0;color:#fff;font-size:24px;font-weight:800;letter-spacing:1px}.related-svc h2::before{content:"";display:inline-block;width:7px;height:23px;background:#ff8a00;margin-right:11px;vertical-align:-3px;border-radius:2px}.related-svc .row{display:flex;flex-wrap:wrap;gap:14px}.related-svc a{flex:1 1 260px;position:relative;display:block;background:#e86f00;border:2px solid #ffb25e;border-radius:8px;padding:18px 46px 16px 18px;color:#fff;text-decoration:none;min-height:86px;box-sizing:border-box}.related-svc a:hover{background:#f57f0a;border-color:#ffd08a;text-decoration:none}.related-svc a::after{content:"→";position:absolute;right:16px;top:16px;font-size:26px;line-height:1;font-weight:800;color:#fff}.related-svc a b{display:block;color:#fff;font-size:19px;font-weight:800;line-height:1.35;margin-bottom:5px}.related-svc a span{color:#fff;opacity:.94;font-size:14px;line-height:1.55}@media(max-width:640px){.related-svc{padding:18px 14px}.related-svc h2{font-size:22px}.related-svc .row{flex-direction:column}.related-svc a{flex:none;width:100%}}
footer.site{background:var(--blue-dark);color:#c3cfe2;margin-top:44px;padding:30px 0 36px;font-size:14px;line-height:1.8}
footer.site .fname{color:#fff;font-size:17px;font-weight:700;margin-bottom:6px}
footer.site a{color:#e8edf5}
footer.site .ftel{color:#ffb25e;font-weight:700;font-size:17px}
footer.site p{margin:5px 0}
footer.site .flinks{margin-top:14px;padding-top:14px;border-top:1px solid #2a3c5f}
footer.site .flinks a{margin-right:18px}
`;

function layout({ title, description, canonicalPath, body, schemas = [], current = '' }) {
  const navLink = (href, label) => `<a href="${href}"${current === href ? ' class="on" aria-current="page"' : ''}>${label}</a>`;
  const canonical = SITE.origin + canonicalPath;
  const ld = schemas.filter(Boolean).map((s) => `<script type="application/ld+json">${JSON.stringify(s)}</script>`).join('\n');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="google-site-verification" content="uOVDj9vjKiHgebz5Ch7uLWa27R543r0v1I24lT1Wf1k">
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
<div class="head-tel"><a class="num" href="tel:${SITE.phone}">${SITE.phone}</a><span class="sub">电话/微信同号 · 咨询每天 ${SITE.consultHours}</span></div>
</div></header>
<nav class="main" aria-label="主导航"><div class="wrap">
${navLink('/', '首页')}${navLink('/articles', '年检文章')}${navLink('/tool/nianjian-jisuan', '年检计算器')}${TOPICS.map((t) => navLink('/topic/' + t.slug, t.name)).join('')}
</div></nav>
<main><div class="wrap"><div class="sheet">
${body}
<section class="related-svc related-svc--bright"><h2>相关服务</h2><div class="row"><a href="https://suzhouhuishou.com.cn/"><b>旧车回收、报废车处理</b><span>车不打算开了，先估个价，报废注销手续去苏州回收网看。</span></a><a href="https://suzhouershouche.com/guohu/"><b>买卖二手车过户、提档</b><span>买车卖车要改名字、迁档案，材料和流程去苏州二手车站看。</span></a></div></section>
</div></div></main>
<footer class="site"><div class="wrap">
<p class="fname">${SITE.name}</p>
<p>苏州车辆年审年检：小车、货车、大车、特种车、挂车，六年免检标志申领，上线检测代办，外地牌照在苏州可检。</p>
<p>咨询电话/微信：<a class="ftel" href="tel:${SITE.phone}">${SITE.phone}</a>（咨询每天 ${SITE.consultHours}）</p>
<p>办理时间：${SITE.handleHours}，大车周一到周五、周六只验小车。</p>
<p>服务区域：苏州大市都能办，主要服务苏州市区 · 材料行驶证必带，交强险基本电子化、网上能查到即可，先处理好违章；小车检测费200–350元、复检免费，大车约400–1000元，代办费另算100–200元，先报价、确认后再办、不中途加价。</p>
<p class="flinks"><a href="/">首页</a><a href="/articles">全部年检文章</a>${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join('')}<a href="/about">苏州验车网介绍</a><a href="https://daquan.suzhouyanche.cn/">苏州检测站大全</a><a href="/sitemap.xml">网站地图</a></p>
</div></footer>
</body>
</html>`;
}

function callBar() {
  return `<div class="callbar">年检咨询：<a class="tel" href="tel:${SITE.phone}">${SITE.phone}</a>（电话/微信同号，咨询每天 ${SITE.consultHours}）<p>办理时间${SITE.handleHours}，大车周一到周五、周六只验小车。材料行驶证必带，交强险基本电子化、网上能查到即可，来之前先处理好违章。小车检测费200–350元、复检免费，大车约400–1000元，代办费另算100–200元；先报价、确认后再办、不中途加价。</p></div>`;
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
  const topicDesc = {
    mianjian: '标志申领与上线节点',
    huoche: '标识板、反光标识、固封',
    waipai: '全国通检，不用回老家',
    'cailiao-feiyong': '材料与费用口径',
    zicha: '出发前五分钟过一遍',
    tuoshen: '过期补检，别拖',
  };
  const body = `
<section class="hero">
<h1>${SITE.name}｜苏州车辆年检费用、流程、材料与检测站指南</h1>
<p class="lede">${SITE.description}</p>
<div class="hero-btns"><a class="btn btn-call" href="tel:${SITE.phone}">电话咨询 ${SITE.phone}</a><a class="btn btn-ghost" href="/tool/nianjian-jisuan">年检到期计算器</a><a class="btn btn-ghost" href="/articles">看年检文章</a></div>
<div class="hero-points"><span>材料：<b>行驶证必带</b>，交强险网上能查到即可</span><span>小车检测费<b>200–350元</b>，复检免费</span><span>苏州大市都能办，<b>主要服务苏州市区</b></span></div>
</section>
<h2>能办的业务</h2>
<div class="svc">
<div><b>小车年检</b><span>家用小车年审年检，材料齐一般当天办结。</span></div>
<div><b>货车年审</b><span>尾部标识板、反光标识、牌照固封提前帮你对一遍。</span></div>
<div><b>大车 · 特种车 · 挂车</b><span>大车、特种车、挂车都能办，车型先私信确认。</span></div>
<div><b>六年免检申领</b><span>不用上线，检验标志按时申领，违章先处理。</span></div>
<div><b>上线检测代办</b><span>没空排队把车交过来，办结交付。</span></div>
<div><b>外地牌照年检</b><span>全国通检，外牌车在苏州就能检，不用回老家。</span></div>
</div>
<h2>办理流程</h2>
<div class="steps">
<div><i>1</i><b>确认车型和到期时间</b><span>电话或微信说一声车型、哪天到期。</span></div>
<div><i>2</i><b>准备材料</b><span>行驶证必带，交强险基本电子化、网上能查到即可，违章先处理好。</span></div>
<div><i>3</i><b>预约代办</b><span>先报价，确认后再办，不中途加价。</span></div>
<div><i>4</i><b>办结交付</b><span>检完交付，材料齐一般当天办结。</span></div>
</div>
<h2>费用和时间</h2>
<p>小车检测费200–350元，复检免费；大车约400–1000元，看车型和地区。代办费另算，一般100–200元。办之前先报价，你确认后再办，不中途加价。</p>
<p>办理时间：周一到周六8:30–16:45；大车周一到周五办理，周六只验小车。电话/微信咨询每天8:00–20:00，咨询时间和办理时间不是一回事，别周六开着大车跑过来。</p>
<h2>年检专题</h2>
<div class="topic-grid">${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}<small>${topicDesc[t.slug] || ''}</small></a>`).join('')}</div>
<h2>最新年检文章</h2>
${articleListItems(latest)}
<p class="more"><a href="/articles">查看全部 ${articles.length} 篇年检文章 →</a></p>`;
  return layout({
    title: `${SITE.name}｜苏州车辆年检费用、流程、材料与检测站指南`,
    description: SITE.description,
    canonicalPath: '/',
    body,
    current: '/',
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
<p class="lede">共 ${articles.length} 篇：年检流程、材料费用、六年免检、货车大车年审、外地牌照、尾气灯光自查，每天更新。</p>
${articleListItems(slice)}
<nav class="pager" aria-label="分页">${pager.join('')}</nav>`;
  return layout({
    title: `苏州车辆年检文章${p > 1 ? '（第' + p + '页）' : ''}｜${SITE.name}`,
    description: `苏州车辆年审年检文章列表，共${articles.length}篇：流程、材料、费用、六年免检、货车年审、外地牌照年检指南。`,
    canonicalPath: p > 1 ? `/articles?page=${p}` : '/articles',
    body,
    current: '/articles',
    schemas: [breadcrumbSchema([{ name: '首页', path: '/' }, { name: '年检文章', path: '/articles' }])],
  });
}

function topicPage(articles, topic) {
  const list = topicArticles(articles, topic);
  const body = `
<nav class="crumbs"><a href="/">首页</a> / <a href="/articles">年检文章</a> / ${topic.name}</nav>
<h1>${esc(topic.title)}</h1>
<p class="lede">${esc(topic.intro)}</p>
${callBar()}
${topic.faqs ? `<h2>${topic.name}常见问题</h2><div class="faq">${topic.faqs.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}</div>` : ''}
<h2>${topic.name}相关文章（${list.length}篇）</h2>
${articleListItems(list.slice(0, 50))}
<p class="other-topics">其他专题：${TOPICS.filter((t) => t.slug !== topic.slug).map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join(' · ')}</p>`;
  return layout({
    title: `${topic.title}｜${SITE.name}`,
    description: topic.intro.slice(0, 110),
    canonicalPath: `/topic/${topic.slug}`,
    body,
    current: `/topic/${topic.slug}`,
    schemas: [
      breadcrumbSchema([
        { name: '首页', path: '/' },
        { name: '年检文章', path: '/articles' },
        { name: topic.name, path: `/topic/${topic.slug}` },
      ]),
      ...(topic.faqs
        ? [
            {
              '@context': 'https://schema.org',
              '@type': 'FAQPage',
              mainEntity: topic.faqs.map((f) => ({
                '@type': 'Question',
                name: f.q,
                acceptedAnswer: { '@type': 'Answer', text: f.a },
              })),
            },
          ]
        : []),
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
<p class="meta">作者 <a href="/about">苏州王久功</a> · 发布 <time datetime="${(article.createdAt||'').slice(0,10)}">${dateZh({createdAt:article.createdAt})}</time>${article.updatedAt && article.updatedAt.slice(0,10)!==(article.createdAt||'').slice(0,10) ? ` · 更新 <time datetime="${article.updatedAt.slice(0,10)}">${dateZh({createdAt:article.updatedAt})}</time>` : ''}</p>
${renderContent(article.content)}
</article>
${callBar()}
<h2>相关文章</h2>
${articleListItems(related)}
<p class="more"><a href="/articles">← 返回全部年检文章</a></p>`;
  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: desc,
    datePublished: article.createdAt,
    dateModified: article.updatedAt || article.createdAt,
    author: { '@type': 'Person', name: '苏州王久功' },
    publisher: { '@type': 'Organization', name: SITE.name },
    mainEntityOfPage: `${SITE.origin}/article/${article.id}`,
  };
  return layout({
    title: `${article.title}｜${SITE.name}`,
    description: desc,
    canonicalPath: `/article/${article.id}`,
    body,
    current: '/articles',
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
<p class="more"><a href="/">← 返回首页</a></p>`;
  return layout({ title: `页面不存在｜${SITE.name}`, description: SITE.description, canonicalPath: '/', body });
}

function aboutPage(articles) {
  const body = `
<nav class="crumbs"><a href="/">首页</a> / 苏州验车网介绍</nav>
<h1>苏州验车网怎么样？苏州车辆年审代办介绍</h1>
<p class="lede">苏州验车网是苏州本地的车辆年审年检代办，负责人苏州王久功。苏州大市都能办，主要服务苏州市区，电话/微信 <a href="tel:${SITE.phone}">${SITE.phone}</a>（咨询每天 ${SITE.consultHours}）。</p>
<h2>能办哪些车</h2>
<p>小车、货车、大车、特种车、挂车年检都能办；六年免检的车可以代办检验标志申领，不用上线；需要上线的车可以代办上线检测，没空排队把车交过来，办结交付。外地牌照不用回老家，全国通检，在苏州就能检。</p>
<h2>材料要什么</h2>
<p>材料行驶证必带；交强险基本电子化，网上能查到即可，一般不用带纸质保单。来之前先把违章处理好，违章没处理年检过不去。货车、大车出发前多看一眼：刹车灯少亮一个都不行，高位刹车灯也算；反光标识边角要白色对白色，危险品车是橙色，箱车用反光块；牌照固封少了也可能被判不合格。这些提前对一遍，少跑冤枉路。</p>
<h2>怎么收费</h2>
<p>小车检测费200–350元，复检免费；大车约400–1000元，看车型和地区。代办费另算，一般100–200元。不搞一口价噱头：先电话或微信确认车型和到期时间，先报价，你确认后再办，不中途加价。车型不同、要不要上线，费用不一样，所以先问清楚再决定，不合适就不办。</p>
<h2>办理和咨询时间</h2>
<p>办理时间周一到周六8:30–16:45；大车周一到周五办理，周六只验小车。电话/微信咨询每天8:00–20:00。咨询时间比办理时间长，晚上打电话问没问题，但车要按办理时间来。</p>
<h2>办理流程</h2>
<p>确认车型和到期时间 → 按清单准备材料（行驶证必带，交强险网上能查到即可，先处理违章）→ 预约代办办理 → 办结交付。材料齐一般当天办结。年检可以提前办，别卡到期最后一天，万一有小问题还有时间处理复检。</p>
${callBar()}
<h2>最新年检文章</h2>
${articleListItems(articles.slice(0, 5))}
<p class="more"><a href="/articles">查看全部年检文章 →</a></p>`;
  return layout({
    title: '苏州验车网怎么样_苏州车辆年审代办介绍',
    description: '苏州验车网怎么样：苏州本地车辆年审代办，负责人苏州王久功。小车、货车、大车、特种车、挂车年检，六年免检标志申领，外地牌照可检。材料行驶证必带、交强险网上能查到即可；小车检测费200–350元、复检免费，大车约400–1000元，代办费另算100–200元，先报价确认再办。电话 ' + SITE.phone + '。',
    canonicalPath: '/about',
    body,
    current: '/about',
    schemas: [
      localBusinessSchema(),
      breadcrumbSchema([
        { name: '首页', path: '/' },
        { name: '苏州验车网介绍', path: '/about' },
      ]),
    ],
  });
}

function calculatorPage() {
  const faqs = [
    ['小车几年上线检测一次？', '非营运小车6年内免上线检测，第2年、第4年在交管12123申领检验合格标志；第6年、第10年上线检测，第8年在交管12123申领检验合格标志；超过10年后每年上线检测一次。具体以交管12123显示为准。'],
    ['货车年检多久一次？', '货车一般每年上线检测一次，按注册登记月份推算到期年月，具体以交管12123显示为准。'],
    ['年检要带什么材料？', '行驶证必带，交强险基本电子化、网上能查到即可。办理前先把违章处理好，违章未处理会影响年检办理。'],
  ];
  const body = `
<nav class="crumbs"><a href="/">首页</a> / 年检到期计算器</nav>
<h1>苏州车辆年检到期计算器</h1>
<p class="lede">输入上牌年月和车辆类型，估算下一次年检到期年月、要不要上线检测。结果按注册登记月份和现行年检周期推算，只是估算，最终以交管12123显示为准。</p>
<div style="border:1px solid var(--line);border-radius:8px;padding:20px;background:var(--blue-soft)">
<p style="margin-top:0"><label for="regMonth"><b>上牌年月</b></label><br>
<input id="regMonth" type="month" style="font-size:17px;padding:10px 12px;border:1px solid var(--line);border-radius:6px;width:100%;max-width:320px;background:#fff"></p>
<p><label for="vehType"><b>车辆类型</b></label><br>
<select id="vehType" style="font-size:17px;padding:10px 12px;border:1px solid var(--line);border-radius:6px;width:100%;max-width:320px;background:#fff">
<option value="car">小车（非营运）</option>
<option value="truck">货车</option>
</select></p>
<p style="margin-bottom:0"><button id="calcBtn" type="button" class="btn btn-call" style="border:0;cursor:pointer">计算下次年检时间</button></p>
<div id="calcResult" aria-live="polite" style="margin-top:16px"></div>
</div>
<h2>车辆年检到期计算规则</h2>
<p>非营运小车：6年内免上线检测，第2年、第4年在交管12123申领检验合格标志，不用把车开去上线；第6年、第10年上线检测，第8年在交管12123申领检验合格标志不用上线；超过10年后每年上线检测一次。</p>
<p>货车：一般每年上线检测一次。营运车、特种车等车辆的检验周期可能不同，本工具只按上面两种常见情况估算，具体以交管12123显示为准。</p>
<p>计算方法：以行驶证上的注册登记月份作为年检月，按车龄对应的节点往后推，找出还没到的下一个节点。已经办过当期年检的，下一个节点就是再往后一期，拿不准可以打电话确认。</p>
<h2>年检材料和注意事项</h2>
<p>材料：行驶证必带；交强险基本电子化，网上能查到即可。办理前先把违章处理好，违章未处理会影响年检办理。别卡到期最后一天，万一有小问题还有时间处理。</p>
<h2>常见问题</h2>
${faqs.map((f) => `<p><b>问：${f[0]}</b></p><p>答：${f[1]}</p>`).join('\n')}
${callBar()}
<script>
(function () {
  var btn = document.getElementById('calcBtn');
  var out = document.getElementById('calcResult');
  function fmt(y, m) { return y + '年' + m + '月'; }
  btn.addEventListener('click', function () {
    var v = document.getElementById('regMonth').value;
    var type = document.getElementById('vehType').value;
    if (!v) { out.innerHTML = '<p><b>先选一下上牌年月</b>（行驶证上的注册登记年月）。</p>'; return; }
    var parts = v.split('-');
    var regY = parseInt(parts[0], 10);
    var regM = parseInt(parts[1], 10);
    var now = new Date();
    var nowIdx = now.getFullYear() * 12 + (now.getMonth() + 1);
    var regIdx = regY * 12 + regM;
    if (!regY || !regM || regIdx > nowIdx) { out.innerHTML = '<p><b>上牌年月不对</b>，请按行驶证上的注册登记年月重新选。</p>'; return; }
    var nodes = [];
    var i;
    if (type === 'truck') {
      for (i = 1; i <= 60; i++) nodes.push({ n: i, online: true });
    } else {
      nodes.push({ n: 2, online: false });
      nodes.push({ n: 4, online: false });
      nodes.push({ n: 6, online: true });
      nodes.push({ n: 8, online: false });
      nodes.push({ n: 10, online: true });
      for (i = 11; i <= 60; i++) nodes.push({ n: i, online: true });
    }
    var upcoming = [];
    for (i = 0; i < nodes.length && upcoming.length < 3; i++) {
      var dueY = regY + nodes[i].n;
      if (dueY * 12 + regM >= nowIdx) upcoming.push({ y: dueY, m: regM, n: nodes[i].n, online: nodes[i].online });
    }
    var next = upcoming[0];
    var ageMonths = nowIdx - regIdx;
    var ageText = Math.floor(ageMonths / 12) + '年' + (ageMonths % 12) + '个月';
    var way = next.online ? '需要上线检测' : '免上线检测，在交管12123申领检验合格标志';
    var list = upcoming.map(function (u) {
      return '<li>' + fmt(u.y, u.m) + '（车龄' + u.n + '年）：' + (u.online ? '上线检测' : '免上线，交管12123申领检验合格标志') + '</li>';
    }).join('');
    out.innerHTML =
      '<p style="font-size:19px;margin:0 0 8px">下次办理：<b>' + fmt(next.y, next.m) + '</b>，' + way + '。</p>' +
      '<p style="margin:0 0 8px">当前车龄约' + ageText + '。材料：行驶证必带，交强险电子保单网上能查到即可；违章先处理好再办。</p>' +
      '<p style="margin:0 0 4px"><b>后面几个节点（估算）：</b></p><ul style="margin:0 0 8px;padding-left:22px">' + list + '</ul>' +
      '<p style="margin:0">以上按注册月份和现行周期估算，最终以交管12123显示为准。拿不准或想代办，直接打电话：<a href="tel:${SITE.phone}" style="font-weight:700;color:var(--orange-dark)">${SITE.phone}</a>（电话/微信同号，咨询每天 ${SITE.consultHours}）。</p>';
  });
})();
</script>`;
  return layout({
    title: '苏州车辆年检到期计算器_车辆年检到期计算｜' + SITE.name,
    description: '苏州车辆年检到期计算器：输入上牌年月，估算下次年检到期年月和是否上线。非营运小车6年内免上线、第2和第4年交管12123申领检验合格标志，第6、10年上线，第8年交管12123申领检验合格标志，10年后每年上线；货车每年上线。以交管12123显示为准。电话 ' + SITE.phone + '。',
    canonicalPath: '/tool/nianjian-jisuan',
    body,
    current: '/tool/nianjian-jisuan',
    schemas: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: '苏州车辆年检到期计算器',
        url: SITE.origin + '/tool/nianjian-jisuan',
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Web',
        description: '输入上牌年月和车辆类型，估算下一次车辆年检到期年月、是否需要上线检测。',
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqs.map((f) => ({
          '@type': 'Question',
          name: f[0],
          acceptedAnswer: { '@type': 'Answer', text: f[1] },
        })),
      },
      breadcrumbSchema([
        { name: '首页', path: '/' },
        { name: '年检到期计算器', path: '/tool/nianjian-jisuan' },
      ]),
    ],
  });
}

function sitemapXml(articles) {
  const urls = [
    { loc: '/', lastmod: dateOf(articles[0] || {}), freq: 'daily', pri: '1.0' },
    { loc: '/articles', lastmod: dateOf(articles[0] || {}), freq: 'daily', pri: '0.9' },
    { loc: '/about', lastmod: dateOf(articles[0] || {}), freq: 'weekly', pri: '0.9' },
    { loc: '/tool/nianjian-jisuan', lastmod: dateOf(articles[0] || {}), freq: 'monthly', pri: '0.9' },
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
- 咨询时间：电话/微信每天 ${SITE.consultHours}
- 办理时间：${SITE.handleHours}；大车周一到周五，周六只验小车
- 材料：行驶证必带；交强险基本电子化，网上能查到即可（违章需提前处理）
- 费用口径：小车检测费200–350元、复检免费；大车约400–1000元；代办费另算100–200元。办之前先报价，确认后再办，不中途加价

## 重要页面
- 首页：${SITE.origin}/
- 全部文章：${SITE.origin}/articles
- 年检到期计算器（输入上牌年月估算下次年检到期年月、是否上线）：${SITE.origin}/tool/nianjian-jisuan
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
  async fetch(request, env = {}, ctx) {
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
    if (path === '/tool/nianjian-jisuan') return html(calculatorPage());

    let articles;
    try {
      articles = await loadArticles(env, ctx);
    } catch (e) {
      return html(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${SITE.name}</title></head><body><h1>${SITE.name}</h1><p>页面暂时打不开，请打电话咨询：<a href="tel:${SITE.phone}">${SITE.phone}</a></p></body></html>`, 503);
    }

    if (path === '/') return html(homePage(articles));
    if (path === '/articles') return html(listPage(articles, parseInt(url.searchParams.get('page') || '1', 10) || 1));
    if (path === '/about') return html(aboutPage(articles));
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
