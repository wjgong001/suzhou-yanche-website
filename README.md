# 苏州验车网前台重构（Worker SSR）

为收录而建的新前台：服务端直出完整 HTML，数据实时读 CMS 公开接口，
百度 / Google / AI 爬虫打开即见全文，不依赖 JS。规划见
`~/workspace/goals/three-site-daily-publishing-takeover/files/网站重构收录规划.md`。

## 架构

- `src/index.js`：Cloudflare Worker，零框架依赖，单文件。
  - 路由：`/` 首页、`/articles` 列表（`?page=` 分页真实链接）、
    `/article/<id>` 文章页（与现站 URL 一致）、`/topic/<slug>` 六个专题页、
    `/sitemap.xml`（动态生成，含全部文章 + 真实 lastmod）、
    `/robots.txt`、`/llms.txt`、404 页。
  - 旧链接兼容：`/articles/?id=xxx` 301 到 `/article/xxx`；尾斜杠 301 去斜杠；
    裸域 301 到 www 主版本（canonical 统一 www）。
  - 数据：fetch CMS 公开接口，内存缓存 5 分钟，接口故障时出缓存版；
    接口全挂返回 503 电话页。接口地址用环境变量 `API_URL` 覆盖
    （逗号分隔多个依次尝试），默认先试
    `cms.suzhouyanche.cn/api/public/articles`，再试 www 域名下同路径。
    返回格式兼容数组或 `{articles|data|items: [...]}`。
  - 字段：id / title / content / coverImage / createdAt / updatedAt
    （2026-12-12 经 CMS 后台接口核实，共 384 篇；无摘要字段，
    meta description 由正文首段生成，避免存量摘要重复）。
  - 结构化数据：LocalBusiness（首页，含 Price Range ¥180-¥400 沿用现站）、
    Article、FAQPage（问：/答：稿自动识别）、BreadcrumbList。
  - 内链：首页最新 10 篇、列表分页、专题归类（标题关键词）、
    文章页相关文章 6 篇、面包屑。
- `test/run-tests.mjs`：本地测试，用 `test-data/articles.json`
  （CMS 真实数据快照）模拟公开接口，46 项断言。
  运行：`node test/run-tests.mjs`
- `wrangler.toml`：部署配置与说明。

## 部署（尚未执行，等用户确认）

1. 代码推 GitHub 仓库，Cloudflare 连接仓库自动部署（或 `wrangler deploy`）。
2. 先绑临时域名（*.workers.dev）验收：首页/列表/专题/文章/sitemap 实测，
   并核实公开接口在 Cloudflare 侧可达、字段一致（本轮本地未能直连公开接口核实，
   见报告）。
3. 用户确认后，把 www 与裸域路由切到本 Worker；旧站保留不动，出问题切回。
4. 切站后：百度搜索资源平台验证并提交 sitemap；第 2、4 周复查收录量。

## 注意

- 前台代码不含任何后台凭据；只读公开接口。
- 业务口径（电话、服务、材料、费用说法）与现站一致，未自创价格。
- 日常发文走 CMS 不变，新文章经接口自动出现在首页/列表/sitemap。
