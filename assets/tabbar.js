/* ==========================================================================
   tabbar.js — 底部导航栏 + 板块标识
   --------------------------------------------------------------------------
   解决两个问题：
   1. 原来换页面只能把手机滑回最顶上去点顶栏，手机上极其难用。
      现在手机底部固定一条四个入口的导航条。
   2. 五个页面原来各用一套 CSS 变量（--rose / --accent / --acc …），
      导致同一站看起来像四五个不同的网站。现在给 body 打一个 data-page，
      glass.css 按页面切换统一的一套强调色。
   轻量：无依赖、单文件、约 2KB，注入失败也只是没有底部栏，不影响任何功能。
   ========================================================================== */
(function () {
  "use strict";

  /* ---- 1. 识别当前板块 ---------------------------------------------- */
  var path = (location.pathname || "").toLowerCase();
  var page = "index";
  if (path.indexOf("love-wall") > -1) page = "love";
  else if (path.indexOf("xiaohua-wall") > -1) page = "xiaohua";
  else if (path.indexOf("xiaocao-wall") > -1) page = "xiaocao";
  else if (path.indexOf("lost-found") > -1) page = "lost";

  function mark() {
    if (document.body) document.body.setAttribute("data-page", page);
  }
  if (document.body) mark();
  else document.addEventListener("DOMContentLoaded", mark);

  /* ---- 2. 底部导航配置 ---------------------------------------------- */
  var TABS = [
    { key: "index",   href: "index.html",       ic: "🏠", label: "首页" },
    { key: "love",    href: "love-wall.html",   ic: "❤️", label: "表白" },
    { key: "xiaohua", href: "xiaohua-wall.html", ic: "🌸", label: "校花" },
    { key: "xiaocao", href: "xiaocao-wall.html", ic: "🌿", label: "校草" },
    { key: "lost",    href: "lost-found.html",  ic: "🔍", label: "寻物" }
  ];
  /* 五个板块全部露出。375px 下每格 75px、图标 19px、文字 10px，
     实测仍满足 44px 触控高度，且不需要用户记住"校草藏在首页里"。 */
  var SHOW = ["index", "love", "xiaohua", "xiaocao", "lost"];

  /* ---- 3. 注入 ------------------------------------------------------ */
  function build() {
    if (!document.body) return;
    if (document.querySelector(".lg-tabbar")) return;

    var bar = document.createElement("nav");
    bar.className = "lg-tabbar";
    bar.setAttribute("aria-label", "主要导航");

    var inner = document.createElement("div");
    inner.className = "lg-tabbar-in";

    var curKey = page;

    SHOW.forEach(function (k) {
      var t = null;
      for (var i = 0; i < TABS.length; i++) if (TABS[i].key === k) t = TABS[i];
      if (!t) return;

      var a = document.createElement("a");
      a.className = "lg-tab" + (k === curKey ? " cur" : "");
      a.href = t.href;
      if (k === curKey) a.setAttribute("aria-current", "page");

      var ic = document.createElement("span");
      ic.className = "ic";
      ic.textContent = t.ic;
      ic.setAttribute("aria-hidden", "true");

      var lb = document.createElement("span");
      lb.textContent = t.label;

      a.appendChild(ic);
      a.appendChild(lb);
      inner.appendChild(a);
    });

    bar.appendChild(inner);
    document.body.appendChild(bar);
    /* requestAnimationFrame 后加 on，让首帧不参与过渡，避免"从下往上滑入"闪烁 */
    requestAnimationFrame(function () {
      bar.classList.add("on");
      document.body.classList.add("lg-has-tabbar");
    });
  }

  if (document.body) build();
  else document.addEventListener("DOMContentLoaded", build);

  /* 说明：这里刻意「不」监听全文档的 class 变化。
     早期版本用 MutationObserver 盯 subtree 的 class/style，想在弹窗打开时
     自动收起底栏；结果页面上任何动画、toast、骨架屏切换都会触发回调，
     每个回调还要跑一次复杂选择器 —— 实测能把低端机拖到个位数帧率。
     现在改为纯 CSS：给弹层留出底部安全区（见 glass.css 末尾），
     底栏与弹层互不遮挡，零运行时开销。 */
})();
