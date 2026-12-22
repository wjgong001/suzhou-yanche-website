// 本地测试：用 CMS 真实数据（test-data/articles.json）模拟公开接口，
// 直接调用 Worker 的 fetch 处理函数，逐项断言收录相关要求。
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';

const articles = JSON.parse(readFileSync(new URL('../test-data/articles.json', import.meta.url), 'utf-8'));

// 模拟 CMS 公开接口
const api = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(articles));
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
const env = { API_URL: `http://127.0.0.1:${api.address().port}/api/public/articles` };

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('PASS', name, extra); }
  else { fail++; console.log('FAIL', name, extra); }
}
async function get(path, host = 'www.suzhouyanche.cn') {
  const res = await worker.fetch(new Request(`https://${host}${path}`), env);
  return { status: res.status, headers: res.headers, body: await res.text() };
}

// 首页
let r = await get('/');
check('首页 200', r.status === 200);
check('首页含最新文章标题', r.body.includes(articles[0].title));
check('首页含电话可点拨', r.body.includes('href="tel:13812677766"'));
check('首页 LocalBusiness 结构化数据', r.body.includes('"LocalBusiness"') && r.body.includes('¥200-¥1000'));
check('首页 canonical', r.body.includes('rel="canonical" href="https://www.suzhouyanche.cn/"'));
check('首页无 JS 依赖（无 script src）', !/<script[^>]+src=/.test(r.body));

// 列表与分页
r = await get('/articles');
check('列表 200 且含最新文章', r.status === 200 && r.body.includes(articles[0].title));
check('列表显示总篇数', r.body.includes(`共 ${articles.length} 篇`));
const totalPages = Math.ceil(articles.length / 20);
r = await get(`/articles?page=${totalPages}`);
check('列表末页可达', r.status === 200 && r.body.includes(`第 ${totalPages} / ${totalPages} 页`));
check('列表末页含最旧文章', r.body.includes(articles[articles.length - 1].title));

// 专题页
for (const slug of ['mianjian', 'huoche', 'waipai', 'cailiao-feiyong', 'zicha', 'tuoshen']) {
  r = await get(`/topic/${slug}`);
  const n = (r.body.match(/href="\/article\//g) || []).length;
  check(`专题 ${slug} 200 且有文章链接`, r.status === 200 && n > 0, `链接数=${n}`);
}

// 文章页：最新、问答稿、最旧 + 随机 3 篇旧文正文完整性
const samples = [articles[0], articles[1], articles[articles.length - 1], articles[100], articles[200], articles[300]];
const titles = new Set(), descs = new Set();
for (const a of samples) {
  r = await get(`/article/${a.id}`);
  const firstPara = a.content.split(/\n\s*\n/).map((s) => s.replace(/\*\*/g, '').trim()).find((s) => s.length > 30) || '';
  const probe = firstPara.replace(/^(问|答)：/, '').slice(0, 25).replace(/[&<>"]/g, '');
  check(`文章 ${a.id} 200 且正文直出`, r.status === 200 && r.body.includes(probe));
  check(`文章 ${a.id} Article 结构化数据`, r.body.includes('"Article"'));
  check(`文章 ${a.id} 相关文章内链>=4`, (r.body.match(/href="\/article\//g) || []).length >= 4);
  const t = (r.body.match(/<title>([^<]+)<\/title>/) || [])[1];
  const d = (r.body.match(/name="description" content="([^"]+)"/) || [])[1];
  titles.add(t); descs.add(d);
}
check('抽样文章 title 互不重复', titles.size === samples.length);
check('抽样文章 description 互不重复', descs.size === samples.length);
r = await get(`/article/${articles[0].id}`); // 问答稿
check('问答稿含 FAQPage 结构化数据', r.body.includes('"FAQPage"'));

// about 品牌页
r = await get('/about');
check('about 200 且含品牌词与电话', r.status === 200 && r.body.includes('苏州验车网怎么样') && r.body.includes('13812677766') && r.body.includes('苏州王久功'));

// sitemap
r = await get('/sitemap.xml');
const locCount = (r.body.match(/<loc>/g) || []).length;
check('sitemap 含全部文章', locCount === articles.length + 2 + 6 + 1, `loc=${locCount} 期望=${articles.length + 9}`);
check('sitemap 含最新文章与真实 lastmod', r.body.includes(`/article/${articles[0].id}`) && r.body.includes(`<lastmod>${articles[0].createdAt.slice(0, 10)}</lastmod>`));

// robots / llms
r = await get('/robots.txt');
check('robots 指向 sitemap 且允许 AI 爬虫', r.body.includes('Sitemap: https://www.suzhouyanche.cn/sitemap.xml') && r.body.includes('GPTBot'));
r = await get('/llms.txt');
check('llms.txt 含业务与电话', r.body.includes('13812677766') && r.body.includes('/topic/mianjian'));

// 旧链接兼容与跳转
r = await get(`/articles/?id=${articles[0].id}`);
check('旧链接 /articles/?id= 301 到文章页', r.status === 301 && r.headers.get('location') === `https://www.suzhouyanche.cn/article/${articles[0].id}`);
r = await get('/', 'suzhouyanche.cn');
check('裸域 301 到 www', r.status === 301 && r.headers.get('location').startsWith('https://www.suzhouyanche.cn/'));
r = await get('/articles/');
check('/articles/ 301 到 /articles', r.status === 301);

// 站点验证文件：200 且内容与旧仓库原文一致
const verifyFiles = {
  '/baidu_verify_codeva-o0WvjSc7wu.html': '3ec0d30c771b1125786a44bc98af4c2b',
  '/sogousiteverification.html':
    '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>搜狗站长验证</title>\n</head>\n<body>\nsogousiteverification:NiGCradF4a\n</body>\n</html>\n',
  '/sogousiteverification.txt': 'NiGCradF4a',
};
for (const [p, expected] of Object.entries(verifyFiles)) {
  r = await get(p);
  check(`验证文件 ${p} 200 且内容原样`, r.status === 200 && r.body === expected);
  r = await get(p, 'suzhouyanche.cn');
  check(`验证文件 ${p} 裸域也直接 200`, r.status === 200 && r.body === expected);
}

// 旧静态页面 301 到新站对应页
const legacyRedirects = {
  '/faq.html': '/topic/cailiao-feiyong',
  '/contact.html': '/',
  '/waidi-che.html': '/topic/waipai',
  '/yanche-feiyong.html': '/topic/cailiao-feiyong',
  '/nianjian-liucheng.html': '/topic/cailiao-feiyong',
  '/suzhou-nianjian-liucheng-xiangxi.html': '/topic/cailiao-feiyong',
  '/articles.html': '/articles',
  '/article-template.html': '/articles',
};
for (const [p, target] of Object.entries(legacyRedirects)) {
  r = await get(p);
  check(`旧页面 ${p} 301 到 ${target}`, r.status === 301 && r.headers.get('location') === `https://www.suzhouyanche.cn${target}`);
}

// 404
r = await get('/article/notexist123');
check('不存在文章 404 且带最新文章', r.status === 404 && r.body.includes(articles[0].title));
r = await get('/whatever');
check('未知路径 404', r.status === 404);

console.log(`\n结果：${pass} 通过，${fail} 失败；文章总量 ${articles.length}`);
api.close();
process.exit(fail ? 1 : 0);
