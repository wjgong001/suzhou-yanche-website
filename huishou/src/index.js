// 苏州回收网前台 Worker（SSR，零框架依赖）
// 目的：让百度 / Google / AI 爬虫能发现、抓取、收录全部文章。
// 数据实时读取 CMS 公开接口；接口地址可用环境变量 API_URL 覆盖（逗号分隔多个，依次尝试）。

const SITE = {
  name: '苏州回收网',
  origin: 'https://suzhouhuishou.com.cn', // canonical 主版本（裸域名，百度站长验证的也是裸域名）
  wwwHost: 'www.suzhouhuishou.com.cn',
  phone: '13812792050',
  hours: '08:00-20:00',
  tagline: '苏州二手车 · 报废车 · 三元催化回收',
  description:
    '苏州回收网做苏州本地车辆回收：二手车回收、报废车回收、三元催化回收。先估价、确认后再办，不承诺具体金额，以实车估价为准。苏州大市都能办，主要服务苏州市区。',
};

// 取数地址：正式域名与 cms 子域名同属一个 Cloudflare 区域，Worker 同区域子请求
// 不会触发 huishou-cms 的路由，必须走 workers.dev 地址（验车网 2026-12-12 实测教训）。
// 注意：huishou-cms 的 workers.dev 子域名部署前需在仪表盘启用，否则第一候选 1042、
// 回退到 cms 子域名在正式域名下也会失败，站点会出 503 兜底页。
// 估价留资读取接口密钥的 SHA-256 哈希（密钥本体只存本地文件，不进仓库；仓库为公开）
const LEADS_KEY_SHA256 = '4fb7f049da7c30449b966e49c9eee1ee187face495bc19158d416533a4f290ba';

const DEFAULT_API_URLS = [
  'https://huishou-cms.xiyinli001.workers.dev/api/public/articles',
  'https://cms.suzhouhuishou.com.cn/api/public/articles',
];

// 已下线品类（茅台/名酒/黄金/钱币）：旧文章不进新站任何页面
const OFF_TOPIC_KEYWORDS = ['茅台', '名酒', '黄金', '钱币', '古币'];

// 专题：三块业务，按标题关键词归类，一篇文章可进多个专题
const TOPICS = [
  {
    slug: 'ershouche',
    name: '二手车回收',
    title: '苏州二手车回收怎么估价？流程与注意事项',
    intro:
      '二手车回收先看品牌、年份、里程和车况，电话里先初步估价，看实车再定最终价，确认后再办。事故车、泡水车、老车出手前先弄清卖给谁划算。相关文章都在下面。',
    keywords: ['二手车', '旧车', '卖车', '出手', '置换', '事故车', '泡水车'],
  },
  {
    slug: 'baofei',
    name: '报废车回收',
    title: '苏州报废车回收流程：材料、拖车与注销',
    intro:
      '报废车回收要走正规拆解和注销手续：登记证书、行驶证准备好，违章先处理，拖车和销户怎么走下面文章里都写了。外地牌照在苏州也能报废。',
    keywords: ['报废', '注销', '拆解', '销户'],
  },
  {
    slug: 'sanyuan',
    name: '三元催化回收',
    title: '三元催化回收价格跟什么有关？苏州本地回收',
    intro:
      '三元催化回收看车型、是不是原厂件、状态完不完整，含铂钯铑贵金属，价格差得很多。先估价、确认后再办。估价口径和注意事项看下面这些文章。',
    keywords: ['三元', '催化'],
  },
];

const PAGE_SIZE = 20;
const CACHE_MS = 5 * 60 * 1000; // 文章数据进程内缓存 5 分钟
const FAIL_BACKOFF_MS = 60 * 1000; // 刷新失败后 60 秒内不再重试，避免打爆 CMS 额度
const FETCH_TIMEOUT_MS = 45 * 1000; // CMS 实测能慢到 20 秒以上，同步等待超时放宽到 45 秒
const EDGE_TTL_MS = 30 * 60 * 1000; // Cache API 缓存 30 分钟，过期刷新失败用过期缓存
const EDGE_KEY = 'https://cache.local/articles-huishou';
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
        .filter((a) => a && a.id && a.title && !OFF_TOPIC_KEYWORDS.some((k) => String(a.title).includes(k)))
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
      // 问答稿有两种排版：问/答各占一段，或同段内单换行分隔
      if (/(^|\n)(问|答)：/.test(p)) {
        return p.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
          const h = esc(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
          if (/^问：/.test(line)) return `<p class="qa-q">${h}</p>`;
          if (/^答：/.test(line)) return `<p class="qa-a">${h}</p>`;
          return `<p>${h}</p>`;
        }).join('\n');
      }
      let html = esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
      return `<p>${html}</p>`;
    })
    .join('\n');
}

function faqSchema(article) {
  const paras = String(article.content || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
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

.related-svc{background:#182c54;border:3px solid #f07d00;box-shadow:0 4px 18px rgba(24,44,84,.28);margin-top:38px;padding:22px 20px;border-radius:10px;box-sizing:border-box}.related-svc h2{margin:0 0 14px;border:0;padding:0;color:#fff;font-size:24px;font-weight:800;letter-spacing:1px}.related-svc h2::before{content:"";display:inline-block;width:7px;height:23px;background:#ff8a00;margin-right:11px;vertical-align:-3px;border-radius:2px}.related-svc .row{display:flex;flex-wrap:wrap;gap:14px}.related-svc a{flex:1 1 260px;position:relative;display:block;background:#e86f00;border:2px solid #ffb25e;border-radius:8px;padding:18px 46px 16px 18px;color:#fff;text-decoration:none;min-height:86px;box-sizing:border-box}.related-svc a:hover{background:#f57f0a;border-color:#ffd08a;text-decoration:none}.related-svc a::after{content:"→";position:absolute;right:16px;top:16px;font-size:26px;line-height:1;font-weight:800;color:#fff}.related-svc a b{display:block;color:#fff;font-size:19px;font-weight:800;line-height:1.35;margin-bottom:5px}.related-svc a span{color:#fff;opacity:.94;font-size:14px;line-height:1.55}@media(max-width:640px){.related-svc{padding:18px 14px}.related-svc h2{font-size:22px}.related-svc .row{flex-direction:column}.related-svc a{flex:none;width:100%}}
/* 页脚 */
footer.site{background:var(--blue-dark);color:#c3cfe2;margin-top:44px;padding:30px 0 36px;font-size:14px;line-height:1.8}
footer.site .fname{color:#fff;font-size:17px;font-weight:700;margin-bottom:6px}
footer.site a{color:#e8edf5}
footer.site .ftel{color:#ffb25e;font-weight:700;font-size:17px}
footer.site p{margin:5px 0}
footer.site .flinks{margin-top:14px;padding-top:14px;border-top:1px solid #2a3c5f}
footer.site .flinks a{margin-right:18px}

/* 估价表单 */
.gujia-form{max-width:560px;margin:18px 0 6px}
.gujia-form label{display:block;margin:16px 0 6px;font-weight:600;color:var(--blue-dark)}
.gujia-form input{width:100%;padding:12px 14px;border:1px solid var(--line);border-radius:6px;font-size:16px;background:var(--white);color:var(--ink)}
.gujia-form input:focus{outline:2px solid var(--blue);border-color:var(--blue)}
.gujia-form button{margin-top:20px;width:100%;padding:14px;border:0;border-radius:6px;background:var(--orange);color:#fff;font-size:17px;font-weight:700;cursor:pointer}
.gujia-form button:hover{background:var(--orange-dark)}
.gujia-form .hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}
#form-msg{margin:14px 0 0;font-size:16px;font-weight:600;color:var(--blue-dark)}
.form-note{font-size:14px;color:var(--gray)}
.fixed-call{position:fixed;left:0;right:0;bottom:0;background:var(--orange);color:#fff;text-align:center;padding:13px 16px;font-size:18px;font-weight:700;z-index:50;box-shadow:0 -2px 10px rgba(0,0,0,.15)}
.fixed-call a{color:#fff;letter-spacing:.5px}
.fixed-call small{display:block;font-size:12px;font-weight:400;opacity:.92}
.call-spacer{height:72px}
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
<meta name="baidu-site-verification" content="codeva-IJ4RC6o117">
<meta name="google-site-verification" content="xN16reMiFtTdux4VJnuV3_T4XcgRNRfPcz5v_ugMN4c">
<meta name="bytedance-verification-code" content="1ok9YvK+5/Z5htLIQ3ks">
<meta name="shenma-site-verification" content="8539e7c1a0e9cbc220e0ca1485636d15_1781151513">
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
<div class="head-tel"><a class="num" href="tel:${SITE.phone}">${SITE.phone}</a><span class="sub">电话/微信同号 · 每天 ${SITE.hours}</span></div>
</div></header>
<nav class="main" aria-label="主导航"><div class="wrap">
${navLink('/', '首页')}${navLink('/articles', '回收文章')}${TOPICS.map((t) => navLink('/topic/' + t.slug, t.name)).join('')}${navLink('/tool/gujia', '旧车估价')}
</div></nav>
<main><div class="wrap"><div class="sheet">
${body}
<section class="related-svc related-svc--bright"><h2>相关服务</h2><div class="row"><a href="https://suzhouershouche.com/guohu/"><b>买卖二手车过户、提档</b><span>车卖了或买了，名字要改过来，材料和流程去苏州二手车站看。</span></a><a href="https://www.suzhouyanche.cn/"><b>车辆年检、审车</b><span>年检到期、免检领标、上线检测，去苏州验车网看。</span></a></div></section>
</div></div></main>
<footer class="site"><div class="wrap">
<p class="fname">${SITE.name}</p>
<p>苏州本地车辆回收：二手车回收、报废车回收、三元催化回收。</p>
<p>咨询电话/微信：<a class="ftel" href="tel:${SITE.phone}">${SITE.phone}</a>（每天 ${SITE.hours}）</p>
<p>服务区域：苏州大市都能办，主要服务苏州市区 · 先估价、确认后再办，价格以实车估价为准。</p>
<p class="flinks"><a href="/">首页</a><a href="/articles">全部回收文章</a>${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}</a>`).join('')}<a href="/tool/gujia">旧车估价</a><a href="/sitemap.xml">网站地图</a></p>
</div></footer>
</body>
</html>`;
}

function callBar() {
  return `<div class="callbar">回收估价：<a class="tel" href="tel:${SITE.phone}">${SITE.phone}</a>（电话/微信同号，每天 ${SITE.hours}）<p>先估价、确认后再办，不承诺具体金额，以实车估价为准。苏州大市都能办，主要服务苏州市区。</p></div>`;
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
    ershouche: '先估价，看实车再定价',
    baofei: '材料、拖车、注销一次说清',
    sanyuan: '看车型和原厂件，先估价',
  };
  const body = `
<section class="hero">
<h1>${SITE.name}｜苏州二手车回收、报废车回收、三元催化回收</h1>
<p class="lede">${SITE.description}</p>
<div class="hero-btns"><a class="btn btn-call" href="tel:${SITE.phone}">电话估价 ${SITE.phone}</a><a class="btn btn-ghost" href="/tool/gujia">在线留电话估价</a><a class="btn btn-ghost" href="/articles">看回收文章</a></div>
<div class="hero-points"><span><b>先估价</b>，确认后再办</span><span>价格以<b>实车估价</b>为准</span><span>苏州大市都能办，<b>主要服务苏州市区</b></span></div>
</section>
<h2>回收业务</h2>
<div class="svc">
<div><b>二手车回收</b><span>电话先初步估价，看实车再定最终价，确认后再办。</span></div>
<div><b>报废车回收</b><span>正规拆解、注销销户，材料和拖车流程提前说清。</span></div>
<div><b>三元催化回收</b><span>看车型、原厂件和状态，先估价再确认。</span></div>
</div>
<h2>办理流程</h2>
<div class="steps">
<div><i>1</i><b>电话或微信联系</b><span>说清车型、年份、车况，或催化型号。</span></div>
<div><i>2</i><b>初步估价</b><span>先给估价口径，不承诺具体金额。</span></div>
<div><i>3</i><b>看实车确认</b><span>以实车估价为准，确认后再办。</span></div>
<div><i>4</i><b>办结交付</b><span>手续办清，报废车协助注销。</span></div>
</div>
<h2>回收专题</h2>
<div class="topic-grid">${TOPICS.map((t) => `<a href="/topic/${t.slug}">${t.name}<small>${topicDesc[t.slug] || ''}</small></a>`).join('')}</div>
<h2>最新回收文章</h2>
${articleListItems(latest)}
<p class="more"><a href="/articles">查看全部 ${articles.length} 篇回收文章 →</a></p>`;
  return layout({
    title: `${SITE.name}｜苏州二手车回收、报废车回收、三元催化回收`,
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
<nav class="crumbs"><a href="/">首页</a> / 回收文章</nav>
<h1>苏州车辆回收文章</h1>
<p class="lede">共 ${articles.length} 篇：二手车回收估价、报废车流程材料、三元催化回收，持续更新。</p>
${articleListItems(slice)}
<nav class="pager" aria-label="分页">${pager.join('')}</nav>`;
  return layout({
    title: `苏州车辆回收文章${p > 1 ? '（第' + p + '页）' : ''}｜${SITE.name}`,
    description: `苏州车辆回收文章列表，共${articles.length}篇：二手车回收、报废车回收、三元催化回收估价与流程指南。`,
    canonicalPath: p > 1 ? `/articles?page=${p}` : '/articles',
    body,
    current: '/articles',
    schemas: [breadcrumbSchema([{ name: '首页', path: '/' }, { name: '回收文章', path: '/articles' }])],
  });
}

function topicPage(articles, topic) {
  const list = topicArticles(articles, topic);
  const body = `
<nav class="crumbs"><a href="/">首页</a> / <a href="/articles">回收文章</a> / ${topic.name}</nav>
<h1>${esc(topic.title)}</h1>
<p class="lede">${esc(topic.intro)}</p>
${callBar()}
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
        { name: '回收文章', path: '/articles' },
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
<nav class="crumbs"><a href="/">首页</a> / <a href="/articles">回收文章</a>${myTopics.length ? ` / <a href="/topic/${myTopics[0].slug}">${myTopics[0].name}</a>` : ''}</nav>
<article>
<h1>${esc(article.title)}</h1>
<p class="meta">作者 苏州王久功 · 发布 <time datetime="${(article.createdAt||'').slice(0,10)}">${dateZh({createdAt:article.createdAt})}</time>${article.updatedAt && article.updatedAt.slice(0,10)!==(article.createdAt||'').slice(0,10) ? ` · 更新 <time datetime="${article.updatedAt.slice(0,10)}">${dateZh({createdAt:article.updatedAt})}</time>` : ''}</p>
${renderContent(article.content)}
</article>
${callBar()}
<h2>相关文章</h2>
${articleListItems(related)}
<p class="more"><a href="/articles">← 返回全部回收文章</a></p>`;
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
        { name: '回收文章', path: '/articles' },
        { name: article.title, path: `/article/${article.id}` },
      ]),
    ],
  });
}

function gujiaPage() {
  const body = `
<nav class="crumbs"><a href="/">首页</a> / 旧车估价</nav>
<h1>苏州旧车回收估价</h1>
<p class="lede">旧车想出手，先留个电话：写清车型、年份和公里数，我们当天回电报价。先估价、确认后再办，不承诺具体金额，以实车估价为准。苏州大市都能办，主要服务苏州市区。</p>
<p>不想留电话？直接打 <a href="tel:${SITE.phone}"><b>${SITE.phone}</b></a>（电话/微信同号，每天 ${SITE.hours}），手机点号码就能拨。</p>
<form class="gujia-form" id="gujia-form" method="post" action="/api/gujia">
<label for="f-car">车型</label>
<input id="f-car" name="car" type="text" required maxlength="60" placeholder="如：大众朗逸 1.6 自动" autocomplete="off">
<label for="f-year">年份</label>
<input id="f-year" name="year" type="text" inputmode="numeric" maxlength="10" placeholder="如：2016" autocomplete="off">
<label for="f-mileage">公里数</label>
<input id="f-mileage" name="mileage" type="text" maxlength="20" placeholder="如：12万公里" autocomplete="off">
<label for="f-phone">电话（必填，当天回电报价）</label>
<input id="f-phone" name="phone" type="tel" required maxlength="20" placeholder="手机号或座机，如 138 1234 5678 / 0512-12345678" autocomplete="tel">
<input class="hp" name="website" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">
<button type="submit">提交，等回电报价</button>
<p id="form-msg" role="status"></p>
<p class="form-note">电话只用来回电报价。着急的话不用等表单，直接拨 <a href="tel:${SITE.phone}">${SITE.phone}</a>。</p>
</form>
${callBar()}
<div class="call-spacer"></div>
<div class="fixed-call"><a href="tel:${SITE.phone}">点击拨号 ${SITE.phone}</a><small>电话/微信同号 · 每天 ${SITE.hours} · 不想留电话直接打</small></div>
<script>
document.getElementById('gujia-form').addEventListener('submit', function (e) {
  e.preventDefault();
  var msg = document.getElementById('form-msg');
  var data = {
    car: document.getElementById('f-car').value.trim(),
    year: document.getElementById('f-year').value.trim(),
    mileage: document.getElementById('f-mileage').value.trim(),
    phone: document.getElementById('f-phone').value.trim(),
    website: document.querySelector('input[name=website]').value
  };
  var digits=data.phone.replace(/[^0-9]/g,''); if (digits.length<7||digits.length>15) { msg.textContent='电话号码好像不对，手机号或座机都可以，如 13812345678 或 0512-12345678，检查一下再提交，或直接拨 ${SITE.phone}。'; return; } data.phone=digits;
  msg.textContent = '正在提交…';
  fetch('/api/gujia', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
    .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
    .then(function (res) {
      if (res.ok && res.j.ok) { msg.textContent = '已收到，今天回电报价。着急的话直接拨 ${SITE.phone}。'; }
      else { msg.textContent = (res.j && res.j.error ? res.j.error : '提交没成功') + '，直接拨 ${SITE.phone} 也一样。'; }
    })
    .catch(function () { msg.textContent = '提交没成功，直接拨 ${SITE.phone} 也一样。'; });
});
</script>`;
  return layout({
    title: `苏州旧车回收估价｜留电话当天回电｜${SITE.name}`,
    description: `苏州旧车回收估价：留下车型、年份、公里数和电话，当天回电报价；不想留电话直接拨 ${SITE.phone}。先估价、确认后再办，以实车估价为准。`,
    canonicalPath: '/tool/gujia',
    body,
    current: '/tool/gujia',
    schemas: [
      localBusinessSchema(),
      breadcrumbSchema([
        { name: '首页', path: '/' },
        { name: '苏州旧车回收估价', path: '/tool/gujia' },
      ]),
      {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name: '苏州旧车回收估价',
        serviceType: '二手车回收估价',
        url: SITE.origin + '/tool/gujia',
        telephone: SITE.phone,
        areaServed: { '@type': 'City', name: '苏州' },
        provider: { '@type': 'LocalBusiness', name: SITE.name, telephone: SITE.phone, url: SITE.origin + '/' },
      },
    ],
  });
}

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

// 二手车站二手车回收表单跨站提交到本接口，只放行自家二手车站域名
const GUJIA_CORS_ORIGINS = ['https://suzhouershouche.com', 'https://www.suzhouershouche.com'];
function gujiaCorsHeaders(request) {
  const origin = request.headers.get('origin') || '';
  if (!GUJIA_CORS_ORIGINS.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}
function jsonRespCors(request, obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...gujiaCorsHeaders(request) },
  });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function leadsKeyOk(url) {
  const key = url.searchParams.get('key') || '';
  if (!key) return false;
  return (await sha256Hex(key)) === LEADS_KEY_SHA256;
}

// 留资邮件通知：实时发到站主 Gmail。域名未开 Cloudflare 邮件路由，
// send_email 绑定需目标地址验证且部署有风险，故用 FormSubmit 免费服务；
// 首次提交会给收件箱发激活邮件，点激活后才开始转发。邮件失败不影响留资。
async function notifyLeadEmail(lead, env) {
  const fromErshouche = lead.source === 'ershouche-maiche';
  const senderName = fromErshouche ? '苏州二手车' : '苏州回收网';
  const subject = (fromErshouche ? '苏州二手车·二手车回收新留资：' : '回收网新留资：') + lead.car + ' ' + lead.phone;
  const lines = [
    fromErshouche ? '【苏州二手车·二手车回收留资】' : '【苏州回收网·旧车估价留资】',
    '车型：' + lead.car,
    '年份：' + (lead.year || '未填'),
    '公里数：' + (lead.mileage || '未填'),
    '电话：' + lead.phone,
    '提交时间：' + new Date(lead.time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
    '来源：' + (fromErshouche ? '苏州二手车站二手车回收栏目表单' : '苏州回收网旧车估价表单') + '，请当天回电报价。',
  ];
  // 优先 Cloudflare send_email 绑定（需先在仪表盘开邮件路由并验证收件地址，
  // 再在 wrangler.toml 加 [[send_email]] name="SEND_EMAIL" destination_address=该邮箱）
  if (env && env.SEND_EMAIL) {
    await env.SEND_EMAIL.send({
      to: 'xiyinli001@gmail.com',
      from: { email: 'noreply@suzhouhuishou.com.cn', name: senderName },
      subject,
      text: lines.join('\n'),
    });
    return;
  }
  const resp = await fetch('https://formsubmit.co/ajax/xiyinli001@gmail.com', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', referer: 'https://suzhouhuishou.com.cn/tool/gujia' },
    body: JSON.stringify({ _subject: subject, _template: 'table', name: senderName, message: lines.join('\n') }),
  });
  if (!resp.ok) throw new Error('mail http ' + resp.status);
}

async function handleGujiaPost(request, env, ctx) {
  const kv = env && env.HUISHOU_LEADS;
  if (!kv) return jsonRespCors(request, { ok: false, error: '表单暂时不可用，请直接打电话 ' + SITE.phone }, 503);
  let data = {};
  try {
    const ct = request.headers.get('content-type') || '';
    if (ct.includes('application/json')) data = await request.json();
    else {
      const form = await request.formData();
      data = Object.fromEntries(form.entries());
    }
  } catch (e) {
    return jsonRespCors(request, { ok: false, error: '提交内容读不懂' }, 400);
  }
  // 蜜罐：正常用户看不到这个字段，填了就是机器人，假装成功不存
  if (String(data.website || '').trim()) return jsonRespCors(request, { ok: true, message: '已收到，今天回电报价' });
  const car = String(data.car || '').trim().slice(0, 60);
  const year = String(data.year || '').trim().slice(0, 10);
  const mileage = String(data.mileage || '').trim().slice(0, 20);
  const phone = String(data.phone || '').trim();
  const source = data.source === 'ershouche-maiche' ? 'ershouche-maiche' : 'huishou-gujia';
  if (!car) return jsonRespCors(request, { ok: false, error: '请填一下车型' }, 400);
  const digits=phone.replace(/[^0-9]/g,''); if (digits.length<7||digits.length>15) return jsonRespCors(request, { ok:false, error:'电话号码格式不对，手机号或座机都可以，如13812345678或0512-12345678' },400);
  try {
    // 简单频率限制：同 IP 每小时最多 5 次（KV 计数，TTL 1 小时）
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const rlKey = 'rl:' + ip + ':' + new Date().toISOString().slice(0, 13);
    const count = parseInt((await kv.get(rlKey)) || '0', 10) || 0;
    if (count >= 5) return jsonRespCors(request, { ok: false, error: '提交太频繁了，请直接打电话 ' + SITE.phone }, 429);
    await kv.put(rlKey, String(count + 1), { expirationTtl: 3600 });
    const ts = Date.now();
    const key = 'lead:' + ts + ':' + crypto.randomUUID().slice(0, 8);
    const lead = {
      car,
      year,
      mileage,
      phone: digits,
      source,
      time: new Date(ts).toISOString(),
      ua: request.headers.get('user-agent') || '',
    };
    await kv.put(key, JSON.stringify(lead));
    const mail = notifyLeadEmail(lead, env).then(() => kv.put('maillog:' + ts, 'ok SEND_EMAIL=' + !!(env && env.SEND_EMAIL), { expirationTtl: 86400 })).catch((e) => kv.put('maillog:' + ts, 'err SEND_EMAIL=' + !!(env && env.SEND_EMAIL) + ' ' + String(e && e.message || e), { expirationTtl: 86400 }));
    if (ctx && ctx.waitUntil) ctx.waitUntil(mail);
    return jsonRespCors(request, { ok: true, message: '已收到，今天回电报价', key });
  } catch (e) {
    return jsonRespCors(request, { ok: false, error: '表单暂时不可用，请直接打电话 ' + SITE.phone }, 503);
  }
}

async function handleGujiaList(request, url, env) {
  if (!(await leadsKeyOk(url))) return jsonResp({ ok: false, error: 'forbidden' }, 403);
  const kv = env && env.HUISHOU_LEADS;
  if (!kv) return jsonResp({ ok: false, error: 'KV 未绑定' }, 503);
  try {
    if (request.method === 'DELETE') {
      const del = url.searchParams.get('del') || '';
      if (!del.startsWith('lead:')) return jsonResp({ ok: false, error: 'del 参数不对' }, 400);
      await kv.delete(del);
      return jsonResp({ ok: true, deleted: del });
    }
    const listed = await kv.list({ prefix: 'lead:', limit: 1000 });
    const keys = listed.keys.map((k) => k.name).sort().reverse().slice(0, 50);
    const leads = [];
    for (const key of keys) {
      const raw = await kv.get(key);
      if (!raw) continue;
      try {
        leads.push({ key, ...JSON.parse(raw) });
      } catch (e) {
        leads.push({ key, raw });
      }
    }
    const ml = await kv.list({ prefix: 'maillog:', limit: 20 });
    const maillogs = [];
    for (const k of ml.keys) maillogs.push({ key: k.name, value: await kv.get(k.name) });
    return jsonResp({ ok: true, count: leads.length, leads, maillogs });
  } catch (e) {
    return jsonResp({ ok: false, error: '读取失败' }, 503);
  }
}

function notFoundPage(articles) {
  const body = `
<h1>页面不存在</h1>
<p>这个地址可能已变更。看看最新回收文章，或直接打电话咨询：<a href="tel:${SITE.phone}">${SITE.phone}</a>。</p>
<h2>最新文章</h2>
${articleListItems(articles.slice(0, 5))}
<p class="more"><a href="/">← 返回首页</a></p>`;
  return layout({ title: `页面不存在｜${SITE.name}`, description: SITE.description, canonicalPath: '/', body });
}

function sitemapXml(articles) {
  const urls = [
    { loc: '/', lastmod: dateOf(articles[0] || {}), freq: 'daily', pri: '1.0' },
    { loc: '/articles', lastmod: dateOf(articles[0] || {}), freq: 'daily', pri: '0.9' },
    { loc: '/tool/gujia', lastmod: dateOf(articles[0] || {}), freq: 'weekly', pri: '0.9' },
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
- 业务：苏州本地车辆回收（二手车回收、报废车回收、三元催化回收）
- 服务区域：苏州大市，主要服务苏州市区
- 电话/微信：${SITE.phone}
- 营业时间：每天 ${SITE.hours}
- 估价口径：先估价、确认后再办，不承诺具体金额，以实车估价为准

## 重要页面
- 首页：${SITE.origin}/
- 全部文章：${SITE.origin}/articles
- 旧车回收估价（留电话，当天回电报价；也可直接拨 ${SITE.phone}）：${SITE.origin}/tool/gujia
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

// 站点验证：旧站用 meta 标签验证（百度 codeva-IJ4RC6o117、字节、神马），已原样保留在
// layout 的 head 里；旧站无真实验证文件（/sogousiteverification.* 返回的是首页兜底）。
const VERIFY_FILES = {
  '/google26e29567f14f7f08.html': {
    type: 'text/html; charset=utf-8',
    body: 'google-site-verification: google26e29567f14f7f08.html',
  },
};

// 旧站栏目路径 -> 新站专题（301）；已下线品类栏目跳首页
const LEGACY_REDIRECTS = {
  '/che': '/topic/ershouche',
  '/che/': '/topic/ershouche',
  '/baofei': '/topic/baofei',
  '/baofei/': '/topic/baofei',
  '/cui': '/topic/sanyuan',
  '/cui/': '/topic/sanyuan',
  '/jiu': '/',
  '/jiu/': '/',
  '/bi': '/',
  '/bi/': '/',
  '/jin': '/',
  '/jin/': '/',
  '/articles.html': '/articles',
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

    // www -> 裸域主版本（301），避免重复收录；验证 meta 在裸域页面 head 里
    if (url.hostname === SITE.wwwHost) {
      url.hostname = 'suzhouhuishou.com.cn';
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

    // 旧车估价表单页与留资接口（不依赖文章数据，放在 loadArticles 之前）
    if (path === '/tool/gujia' && request.method === 'GET') return html(gujiaPage());
    if (path === '/api/gujia' && request.method === 'OPTIONS') return new Response(null, { status: 204, headers: gujiaCorsHeaders(request) });
    if (path === '/api/gujia' && request.method === 'POST') return handleGujiaPost(request, env, ctx);
    if (path === '/api/gujia/list' && (request.method === 'GET' || request.method === 'DELETE'))
      return handleGujiaList(request, url, env);

    let articles;
    try {
      articles = await loadArticles(env, ctx);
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
