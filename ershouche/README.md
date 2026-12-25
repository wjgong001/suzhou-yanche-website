# 苏州二手车站（ershouche/）

与现有三站同一套路：GitHub 仓库 `wjgong001/suzhou-yanche-website` 分支 `ssr-v2`，
本目录 `ershouche/` 放进仓库根目录，Cloudflare Workers Builds 连仓库自动部署。
域名 `suzhouershouche.com` 买好后绑到 Worker 上即可，代码不用改。

## 目录
- `wrangler.toml` — Worker 配置（name=suzhouershouche-frontend，静态资源 public/）
- `src/index.js` — Worker 入口（www 跳裸域 + 静态托管；以后接 CMS 在这里加 SSR）
- `public/` — 站点页面：首页、5 个栏目（jiaoyi/guohu/tidang/shangpai/biangeng）、
  article/ 下 15 篇打底文章、about/、sitemap.xml、robots.txt、llms.txt、404.html
- 页面由 `hidden_files/ershouche-build.py` 生成，改内容改脚本再重跑，不要手改 HTML

## 上线步骤（用户看过预览、买好域名后）
1. 把 `ershouche/` 目录提交到仓库 `ssr-v2` 分支并 push（只加新目录，不动三站代码）。
2. Cloudflare 后台 Workers & Pages → Create → Workers → Connect to Git，
   选仓库 `wjgong001/suzhou-yanche-website`、分支 `ssr-v2`，
   Root directory 填 `ershouche`，Deploy command 用默认 `npx wrangler deploy`。
   之后每次 push 到 ssr-v2 且改动在 ershouche/ 下，自动重新部署。
3. 域名在 Cloudflare 托管（注册商处把 NS 改到 Cloudflare，或直接在 Cloudflare 注册/转入）后：
   Worker → Settings → Domains & Routes → Add Custom Domain，
   分别添加 `suzhouershouche.com` 和 `www.suzhouershouche.com`
   （www 由代码 301 跳裸域）。证书自动签发。
4. 上线后核对：首页/栏目/文章 200、sitemap.xml 可打开、robots 放行所有爬虫；
   再到百度站长平台和 Google Search Console 添加站点、提交 sitemap。
   注意：登百度站长可能切走百家号登录，登完核对百家号账号。
5. 以后加文章：改 ershouche-build.py 重新生成 → push → 自动部署；
   文章多了再考虑接 CMS（参考 huishou/ 的 Worker+CMS 结构）。

## 口径
- 电话暂用验车网公开号 13812677766，用户确认后可换。
- 费用/流程不写死数字，以车管所、登记服务站公布为准，办前电话确认。

- 2026-12-25：Git 自动部署已连接（Cloudflare Workers Builds，生产分支 ssr-v2），本行提交用于触发首次构建。
