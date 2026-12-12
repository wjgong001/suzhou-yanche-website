// Local tests: real CMS snapshot (test-data/articles.json) behind a mock API,
// calling the Worker fetch handler directly.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';

const all = JSON.parse(readFileSync(new URL('../test-data/articles.json', import.meta.url), 'utf-8'));
const KEEP_RE = /inspect|pre-shipment|shipping|container|customs|freight|incoterms|logistics|landed cost|import duty|sea freight|air freight|\bcars?\b|vehicle|automobile/i;
const DROP_RE = /1688|dropship|to china\b|toy|packaging industry|products to import|import business/i;
const articles = all
  .filter((a) => KEEP_RE.test(a.title) && !DROP_RE.test(a.title))
  .sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
const hidden = all.filter((a) => !(KEEP_RE.test(a.title) && !DROP_RE.test(a.title)));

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
async function get(path, host = 'suzhoutrade.com') {
  const res = await worker.fetch(new Request(`https://${host}${path}`), env);
  return { status: res.status, headers: res.headers, body: await res.text() };
}

console.log(`CMS total=${all.length} visible=${articles.length} hidden=${hidden.length}`);

// Home
let r = await get('/');
check('home 200', r.status === 200);
check('home new theme title', r.body.includes('Used Cars from Suzhou, China — Inspected Before Export'));
check('home WhatsApp link', r.body.includes('href="https://wa.me/85363236249"'));
check('home no Chinese phone', !/1381\d{7}/.test(r.body));
check('home canonical bare domain', r.body.includes('rel="canonical" href="https://suzhoutrade.com/"'));
check('home Organization schema', r.body.includes('"Organization"'));
check('home no JS dependency', !/<script[^>]+src=/.test(r.body));
check('home latest guide listed', r.body.includes(articles[0].title));
check('home no hidden article titles', hidden.every((a) => !r.body.includes(a.title)));
check('home no fabricated price/stock', !/\$\s?\d/.test(r.body) && !/in stock/i.test(r.body));

// Static theme pages
for (const [path, needle] of [
  ['/how-it-works', 'How Buying a Used Car from Suzhou Works'],
  ['/inspection', 'Pre-Export Car Inspection in Suzhou'],
  ['/export-process', 'Export Process'],
  ['/faq', 'Frequently Asked Questions'],
  ['/privacy', 'Privacy'],
]) {
  r = await get(path);
  check(`${path} 200 + content`, r.status === 200 && r.body.includes(needle));
  check(`${path} canonical`, r.body.includes(`rel="canonical" href="https://suzhoutrade.com${path}"`));
}
r = await get('/faq');
check('faq FAQPage schema', r.body.includes('"FAQPage"'));
check('faq licensed partners wording', r.body.includes('licensed export partners'));
r = await get('/export-process');
check('export licensed partners wording', r.body.includes('licensed export partners'));

// List + pagination
r = await get('/articles');
check('list 200 + latest', r.status === 200 && r.body.includes(articles[0].title));
check('list shows visible count', r.body.includes(`${articles.length} practical guides`));
check('list no hidden titles', hidden.every((a) => !r.body.includes(a.title)));
const totalPages = Math.ceil(articles.length / 20);
r = await get(`/articles?page=${totalPages}`);
check('list last page reachable', r.status === 200 && r.body.includes(`Page ${totalPages} / ${totalPages}`));

// Topics
for (const slug of ['inspection', 'shipping-export']) {
  r = await get(`/topic/${slug}`);
  const n = (r.body.match(/href="\/article\//g) || []).length;
  check(`topic ${slug} 200 with article links`, r.status === 200 && n > 0, `links=${n}`);
}
r = await get('/topic/nope');
check('unknown topic 404', r.status === 404);

// Article page (the thing the old site lacked)
const art = articles[0];
r = await get(`/article/${art.id}`);
check('article 200 + title', r.status === 200 && r.body.includes(art.title));
check('article canonical', r.body.includes(`rel="canonical" href="https://suzhoutrade.com/article/${art.id}"`));
check('article Article schema', r.body.includes('"Article"'));
check('article breadcrumb schema', r.body.includes('"BreadcrumbList"'));
check('article meta description present', /<meta name="description" content="[^"]{40,}"/.test(r.body));
check('article related guides', r.body.includes('Related guides'));

// Hidden article direct link 404
r = await get(`/article/${hidden[0].id}`);
check('hidden article 404', r.status === 404, hidden[0].title);
r = await get('/article/doesnotexist');
check('unknown article 404 with latest guides', r.status === 404 && r.body.includes(articles[0].title));

// Sitemap / robots / llms
r = await get('/sitemap.xml');
const locs = (r.body.match(/<loc>/g) || []).length;
check('sitemap count = static+topics+visible', locs === 7 + 2 + articles.length, `locs=${locs}`);
check('sitemap has article urls', r.body.includes(`https://suzhoutrade.com/article/${art.id}`));
check('sitemap excludes hidden', hidden.every((a) => !r.body.includes(`/article/${a.id}<`)));
check('sitemap content type xml', (r.headers.get('content-type') || '').includes('xml'));
r = await get('/robots.txt');
check('robots allows + sitemap line', r.body.includes('Allow: /') && r.body.includes('Sitemap: https://suzhoutrade.com/sitemap.xml'));
check('robots Google/Bing/AI bots', r.body.includes('Googlebot') && r.body.includes('Bingbot') && r.body.includes('GPTBot'));
r = await get('/llms.txt');
check('llms.txt theme + WhatsApp', r.body.includes('used cars') && r.body.includes('+853 6323 6249'));

// Redirects: www, legacy pages, old article format, trailing slash
r = await get('/', 'www.suzhoutrade.com');
check('www 301 to bare', r.status === 301 && r.headers.get('location') === 'https://suzhoutrade.com/');
for (const [from, to] of [
  ['/services.html', '/how-it-works'],
  ['/pricing.html', '/how-it-works'],
  ['/faq.html', '/faq'],
  ['/cases.html', '/inspection'],
  ['/coverage.html', '/export-process'],
  ['/contact.html', '/'],
  ['/privacy.html', '/privacy'],
  ['/index.html', '/'],
  ['/how-to-verify-supplier-china.html', '/inspection'],
  ['/articles/index.html', '/articles'],
]) {
  r = await get(from);
  check(`legacy ${from} -> ${to}`, r.status === 301 && r.headers.get('location') === 'https://suzhoutrade.com' + to);
}
r = await get(`/articles/?id=${art.id}`);
check('old /articles/?id= 301', r.status === 301 && r.headers.get('location') === `https://suzhoutrade.com/article/${art.id}`);
r = await get(`/articles/index.html?id=${art.id}`);
check('old /articles/index.html?id= 301', r.status === 301 && r.headers.get('location') === `https://suzhoutrade.com/article/${art.id}`);
r = await get('/articles/');
check('trailing slash 301', r.status === 301 && r.headers.get('location') === 'https://suzhoutrade.com/articles');

// Filter sanity vs known snapshot
check('visible count is 23 on 2026-12-12 snapshot', articles.length === 23, `visible=${articles.length}`);
check('hidden count is 183', hidden.length === 183, `hidden=${hidden.length}`);

console.log(`\n${pass} passed, ${fail} failed`);
api.close();
process.exit(fail ? 1 : 0);
