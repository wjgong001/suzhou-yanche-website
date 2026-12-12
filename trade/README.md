# SuzhouTrade 新前台（二手车出口主题）

2026-12-12 换主题：旧“苏州采购代理”零生意，新主题为二手车出口——
从苏州买二手车出口给海外买家（中亚/中东/非洲），卖点是懂车、
做车辆检测、出车况检测报告。英文站，品牌保留 SuzhouTrade，
定位 "Used Cars from Suzhou, China — Inspected Before Export"。

## 口径
- 联系方式只有 WhatsApp +853 6323 6249（wa.me 链接），无中文电话。
- 不提检测站工作身份，只写 we inspect every car / independent report。
- 无真实库存：不编车型库存、不编价格、不承诺时效；出口资质写
  through licensed export partners。
- 页面：首页 / How It Works / Inspection / Export Process / FAQ /
  Privacy / Guides 文章列表与单页 / 两个专题（inspection、shipping-export）。

## 旧文章过滤
CMS 共 206 篇采购代理旧文。按标题关键词只保留验车/发运/出口沾边的
23 篇（inspect/shipping/container/customs/freight/incoterms/logistics 等，
且排除 1688/dropship/“export … to China”等），其余 183 篇隐藏：
不进列表/专题/sitemap/相关链接，直达 404。过滤正则含 car/vehicle，
以后二手车出口新文章自动可见。

## 旧站查证（2026-12-12 实测）
- canonical 裸域名 suzhoutrade.com，www 与裸域同内容无跳转 → 新站 www 301 跳裸域。
- 无验证 meta、无真实验证文件（BingSiteAuth.xml 等返回首页兜底假 200）。
- 旧页面 services/pricing/faq/cases/coverage/contact/privacy.html 及
  6 个专题 .html 全部 301 到对应新页；/articles/?id= 与
  /articles/index.html?id= 301 到 /article/<id>。
- 旧站文章无单页（JS 列表），Google 只收录 4 个静态页；新站文章单页齐全。

## SEO
独立 title/description、canonical、Organization/Article/FAQPage/
Breadcrumb 结构化数据、动态 sitemap（32 URL：7 静态+2 专题+23 文章，
随新文章增长）、robots.txt（Google/Bing/AI 爬虫 + sitemap 地址）、
llms.txt、404 带最新文章。视觉照验车网深蓝 #182c54 + 橙点缀。

## 部署注意
见 wrangler.toml 注释：先确认 CMS Worker 名并启用 workers.dev 子域名，
否则正式域名下取数 503。test-data/articles.json 是本地夹具，勿推 GitHub。
测试：node test/run-tests.mjs（61 项）。

部署：Cloudflare Workers Builds 连接 ssr-v2 分支、根目录 trade，推送自动部署。
