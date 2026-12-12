# 苏州回收网新前台（SSR Worker）

复用苏州验车网已上线结构（2026-12-12），单文件 Worker 服务端渲染，零框架。
数据实时读 CMS 公开接口，后台发文自动更新首页/列表/专题/sitemap。

## 业务口径
- 只做三块：二手车回收、报废车回收、三元催化回收。
- 茅台/名酒/黄金/钱币已下线：旧栏目 301 跳首页，相关旧文章（标题含关键词）
  在前台过滤，不进列表/sitemap/专题，文章直达链接出 404。
- 电话 13812792050（电话/微信同号，每天 08:00-20:00）；苏州大市、主要服务苏州市区。
- 不编价格：先估价、确认后再办，以实车估价为准。

## 路由
- `/` 首页（最新 10 篇 + 业务三块 + 流程 + 专题）
- `/articles?page=N` 列表分页；旧格式 `/articles/?id=<id>` 301 跳 `/article/<id>`
- `/article/<id>` 文章页（新格式，sitemap 用新格式）
- `/topic/ershouche|baofei|sanyuan` 三专题（标题关键词分类）
- `/sitemap.xml` 动态全量、`/robots.txt`、`/llms.txt`、404 带最新文章
- 旧栏目 `/che/ /baofei/ /cui/` 301 跳对应专题；`/jiu/ /bi/ /jin/` 301 跳首页
- 规范域名裸域名 suzhouhuishou.com.cn，www 301 跳裸域名

## 验证方式（2026-12-12 实测旧站）
- meta 标签验证，已原样保留在每页 head：百度 `codeva-IJ4RC6o117`、
  字节 `1ok9YvK+5/Z5htLIQ3ks`、神马 `8539e7c1a0e9cbc220e0ca1485636d15_1781151513`
- 旧站无真实验证文件（/sogousiteverification.* 返回首页兜底），故不设验证文件路由

## 部署注意
- 先启用 huishou-cms 的 workers.dev 子域名再切正式域名（见 wrangler.toml）。
- test-data/articles.json 为本地测试夹具，不要推 GitHub。

部署：Cloudflare Workers Builds 连接 ssr-v2 分支、根目录 huishou，推送自动部署。
