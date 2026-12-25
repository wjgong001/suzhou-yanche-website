// 苏州二手车前端 Worker：静态页面在 public/，由 Workers Static Assets 直接托管。
// 以后接 CMS 时在这里加 SSR 逻辑（参考 huishou/ 的做法，CMS 走 workers.dev 地址）。
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // www 跳裸域，与回收网/贸易站一致
    if (url.hostname === "www.suzhouershouche.com") {
      url.hostname = "suzhouershouche.com";
      return Response.redirect(url.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
