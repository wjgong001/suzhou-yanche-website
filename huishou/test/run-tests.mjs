// 本地测试：用 CMS 真实数据（test-data/articles.json）模拟公开接口，
// 直接调用 Worker 的 fetch 处理函数，逐项断言收录相关要求。
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';

const all = JSON.parse(readFileSync(new URL('../test-data/articles.json', import.meta.url), 'utf-8'));
const OFF = ['茅台', '名酒', '黄金', '钱币', '古币'];
const articles = all
  .filter((a) => !OFF.some((k) => a.title.includes(k)))
  .sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
const offTopic = all.filter((a) => OFF.some((k) => a.title.includes(k)));

// 模拟 CMS 公开接口（返回未过滤全量，过滤应由前台完成）
const api = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(all));
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
const env = { API_URL: `http://127.0.0.1:${api.address().port}/api/public/articles` };

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name, extra); }
  else { fail++; console.log('FAIL', name, extra); }
}
async function get(path, host = 'suzhouhuishou.com.cn') {
  const res = await worker.fetch(new Request(`https://${host}${path}`), env);
  return { status: res.status, headers: res.headers, body: await res.text() };
}

// 首页
let r = await get('/');
check('首页 200', r.status === 200);
check('首页含最新文章标题', r.body.includes(articles[0].title));
check('首页含电话可点拨', r.body.includes('href="tel:13812792050"'));
check('首页 LocalBusiness 结构化数据且无编造价格', r.body.includes('"LocalBusiness"') && !r.body.includes('priceRange'));
check('首页 canonical 裸域名', r.body.includes('rel="canonical" href="https://suzhouhuishou.com.cn/"'));
check('首页无 JS 依赖（无 script src）', !/<script[^>]+src=/.test(r.body));
check('首页保留三条验证 meta', r.body.includes('baidu-site-verification" content="codeva-IJ4RC6o117"')
  && r.body.includes('bytedance-verification-code" content="1ok9YvK+5/Z5htLIQ3ks"')
  && r.body.includes('shenma-site-verification" content="8539e7c1a0e9cbc220e0ca1485636d15_1781151513"'));
check('首页不出现下线品类', !/茅台|黄金|钱币/.test(r.body));
check('首页三块业务齐全', r.body.includes('二手车回收') && r.body.includes('报废车回收') && r.body.includes('三元催化回收'));

// 列表与分页
r = await get('/articles');
check('列表 200 且含最新文章', r.status === 200 && r.body.includes(articles[0].title));
check('列表显示过滤后总篇数', r.body.includes(`共 ${articles.length} 篇`));
check('列表不出现下线品类文章', offTopic.every((a) => !r.body.includes(a.title)));
const totalPages = Math.ceil(articles.length / 20);
r = await get(`/articles?page=${totalPages}`);
check('列表末页可达', r.status === 200 && r.body.includes(`第 ${totalPages} / ${totalPages} 页`));
check('列表末页含最旧保留文章', r.body.includes(articles[articles.length - 1].title));

// 专题页
for (const slug of ['ershouche', 'baofei', 'sanyuan']) {
  r = await get(`/topic/${slug}`);
  const n = (r.body.match(/href="\/article\//g) || []).length;
  check(`专题 ${slug} 200 且有文章链接`, r.status === 200 && n > 0, `链接数=${n}`);
  check(`专题 ${slug} 保留验证 meta`, r.body.includes('codeva-IJ4RC6o117'));
}

// 文章页抽样
const samples = [articles[0], articles[1], articles[articles.length - 1], articles[50], articles[100]];
const titles = new Set(), descs = new Set();
for (const a of samples) {
  r = await get(`/article/${a.id}`);
  const firstPara = a.content.split(/\n\s*\n/).map((s) => s.replace(/\*\*/g, '').trim()).find((s) => s.length > 30) || '';
  const probe = firstPara.replace(/^(问|答)：/, '').slice(0, 25).replace(/[&<>"]/g, '');
  check(`文章 ${a.id} 200 且正文直出`, r.status === 200 && r.body.includes(probe));
  check(`文章 ${a.id} Article 结构化数据`, r.body.includes('"Article"'));
  check(`文章 ${a.id} 相关文章内链>=4`, (r.body.match(/href="\/article\//g) || []).length >= 4);
  check(`文章 ${a.id} canonical 裸域名新格式`, r.body.includes(`rel="canonical" href="https://suzhouhuishou.com.cn/article/${a.id}"`));
  const t = (r.body.match(/<title>([^<]+)<\/title>/) || [])[1];
  const d = (r.body.match(/name="description" content="([^"]+)"/) || [])[1];
  titles.add(t); descs.add(d);
}
check('抽样文章 title 互不重复', titles.size === samples.length);
check('抽样文章 description 互不重复', descs.size === samples.length);
// 问答稿 FAQ（找第一篇问答格式）
const qa = articles.find((a) => a.content.includes('问：') && a.content.includes('答：'));
if (qa) {
  r = await get(`/article/${qa.id}`);
  check('问答稿含 FAQPage 结构化数据', r.body.includes('"FAQPage"'), qa.id);
} else {
  check('问答稿含 FAQPage 结构化数据（无问答稿样本）', false, 'no qa sample');
}
// 下线品类文章直达 404
if (offTopic.length) {
  r = await get(`/article/${offTopic[0].id}`);
  check('下线品类文章直达 404', r.status === 404, offTopic[0].title);
}

// sitemap
r = await get('/sitemap.xml');
const locCount = (r.body.match(/<loc>/g) || []).length;
check('sitemap 含全部保留文章+首页+列表+三专题', locCount === articles.length + 2 + 3, `loc=${locCount} 期望=${articles.length + 5}`);
check('sitemap 用裸域名新格式', r.body.includes(`<loc>https://suzhouhuishou.com.cn/article/${articles[0].id}</loc>`));
check('sitemap 不含下线品类文章', offTopic.every((a) => !r.body.includes(`/article/${a.id}`)));
check('sitemap 含真实 lastmod', r.body.includes(`<lastmod>${articles[0].createdAt.slice(0, 10)}</lastmod>`));

// robots / llms
r = await get('/robots.txt');
check('robots 指向 sitemap 且允许 AI 爬虫', r.body.includes('Sitemap: https://suzhouhuishou.com.cn/sitemap.xml') && r.body.includes('GPTBot'));
r = await get('/llms.txt');
check('llms.txt 含业务与电话', r.body.includes('13812792050') && r.body.includes('/topic/sanyuan'));
check('llms.txt 不出现下线品类', !/茅台|黄金|钱币/.test(r.body));

// 旧链接兼容与跳转
r = await get(`/articles/?id=${articles[0].id}`);
check('旧链接 /articles/?id= 301 到新文章页', r.status === 301 && r.headers.get('location') === `https://suzhouhuishou.com.cn/article/${articles[0].id}`);
r = await get(`/articles?id=${articles[0].id}`);
check('旧链接 /articles?id= 301 到新文章页', r.status === 301 && r.headers.get('location') === `https://suzhouhuishou.com.cn/article/${articles[0].id}`);
r = await get('/', 'www.suzhouhuishou.com.cn');
check('www 301 到裸域名', r.status === 301 && r.headers.get('location').startsWith('https://suzhouhuishou.com.cn/'));
r = await get('/articles/');
check('/articles/ 301 到 /articles', r.status === 301);

// 旧栏目 301
const legacyRedirects = {
  '/che/': '/topic/ershouche',
  '/baofei/': '/topic/baofei',
  '/cui/': '/topic/sanyuan',
  '/jiu/': '/',
  '/bi/': '/',
  '/jin/': '/',
};
for (const [p, target] of Object.entries(legacyRedirects)) {
  r = await get(p);
  check(`旧栏目 ${p} 301 到 ${target}`, r.status === 301 && r.headers.get('location') === `https://suzhouhuishou.com.cn${target}`);
}

// 404
r = await get('/article/notexist123');
check('不存在文章 404 且带最新文章', r.status === 404 && r.body.includes(articles[0].title));
r = await get('/whatever');
check('未知路径 404', r.status === 404);

console.log(`\n结果：${pass} 通过，${fail} 失败；CMS 文章总量 ${all.length}，保留 ${articles.length}，过滤下线品类 ${offTopic.length}`);
api.close();
process.exit(fail ? 1 : 0);
