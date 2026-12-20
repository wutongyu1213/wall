/* assets/announce.js — 全站公告横幅
   行为：每个页面打开时，只要处于「未关闭 / 关闭已超过 15 分钟」状态就显示；
   用户点「知道了」关闭后，写 15 分钟静默窗口，期间所有页面都不再弹；
   15 分钟后再次打开页面又会显示。内容来自云端 wall_announcements（enabled=true，最新一条），
   管理员在 admin.html 的 Edge 里增改，前端不做任何内容判断。 */
(function(){
  "use strict";
  if(window.__announceLoaded) return;
  window.__announceLoaded = true;

  var SUPA   = "https://dpceuvqtwvhoipxhozxz.supabase.co";
  var ANON   = "sb_publishable_lgsJvhLEHOG9oM1aXH7y1A_pgdmezyA";
  var SKEY   = "wallAnnounceDismissed";      // localStorage: {key, ts}
  var MUTE   = 15*60*1000;                    // 关闭后 15 分钟内不再出现

  function css(){
    var s = document.createElement("style");
    s.textContent = [
      ".wa-banner{position:relative;z-index:9999;box-sizing:border-box;",
      "  display:flex;align-items:center;gap:10px;",
      "  padding:10px 14px;max-width:100%;",
      "  background:linear-gradient(135deg,#fff5f7,#ffe9ef);",
      "  border-bottom:1px solid #ffd7e0;",
      "  box-shadow:0 4px 14px rgba(196,0,42,.10);",
      "  font-size:13px;line-height:1.55;color:#3a0a1a;",
      "  font-family:'Microsoft YaHei','PingFang SC',sans-serif;}",
      "body.dark .wa-banner{background:linear-gradient(135deg,#1a0810,#2a0f18);",
      "  border-bottom:1px solid #4a1626;box-shadow:0 4px 14px rgba(0,0,0,.5);color:#f5dfe6;}",
      ".wa-ico{flex:none;font-size:18px}",
      ".wa-txt{flex:1;min-width:0}",
      ".wa-title{font-weight:800;margin-bottom:2px;color:#c4002a}",
      "body.dark .wa-title{color:#ff8fa3}",
      ".wa-body{color:#8a5a68;word-break:break-word}",
      "body.dark .wa-body{color:#c79ba8}",
      ".wa-close{flex:none;cursor:pointer;font-size:16px;line-height:1;",
      "  width:28px;height:28px;border-radius:50%;",
      "  border:1px solid #ffd7e0;background:#fff;color:#c4002a;",
      "  display:flex;align-items:center;justify-content:center;}",
      ".wa-close:hover{background:#c4002a;color:#fff}",
      "body.dark .wa-close{background:#2a1018;border-color:#4a1626;color:#ff8fa3}"
    ].join("");
    document.head.appendChild(s);
  }

  function esc(t){return String(t==null?"":t).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}

  function hideSlot(){
    var slot = document.getElementById("waSlot");
    if(slot){ slot.style.display = "none"; }
  }

  function show(a, key){
    var host = document.createElement("div");
    host.className = "wa-banner";
    host.setAttribute("role","banner");
    host.innerHTML =
      '<span class="wa-ico">\u{1F4E2}</span>'+
      '<div class="wa-txt">'+
        '<div class="wa-title">'+(esc(a.title)||"全站公告")+'</div>'+
        '<div class="wa-body">'+esc(a.content)+'</div>'+
      '</div>'+
      '<button class="wa-close" aria-label="知道了">'+String.fromCharCode(10005)+'</button>';
    host.querySelector(".wa-close").addEventListener("click", function(){
      try{ localStorage.setItem(SKEY, JSON.stringify({key:key, ts:Date.now()})); }catch(e){}
      host.style.transition="opacity .25s"; host.style.opacity="0";
      setTimeout(function(){ host.remove(); hideSlot(); }, 260);
    });
    // 优先放进页面预留的公告槽，避免横幅注入后把整页内容下推；无槽页面保持原行为
    var slot = document.getElementById("waSlot");
    if(slot){
      document.documentElement.classList.remove("wa-muted"); slot.style.display = ""; slot.appendChild(host);
      // 实测横幅高度并按屏宽档位缓存：公告改文案/换行后，下次打开仍能精准预留，不把下方内容顶下去
      try{
        var h = Math.round(host.getBoundingClientRect().height);
        if(h > 0){
          var T = [322,361,426,530,738,1362], b = 0, w = window.innerWidth || 0;
          for(var i=0;i<T.length;i++){ if(w >= T[i]) b = i+1; }
          localStorage.setItem("wallAnnounceH:"+b, String(h));
          document.documentElement.style.setProperty("--wa-h", h+"px");
        }
      }catch(e){}
    }
    else if(document.body.firstChild){ document.body.insertBefore(host, document.body.firstChild); }
    else { document.body.appendChild(host); }
  }

  function boot(){
    // 静默窗口内先同步收起预留槽，避免「先占位、数据回来再塌陷」把下方内容整体上提
    try{
      var early = JSON.parse(localStorage.getItem(SKEY)||"null");
      var earlyTs = early ? (Number(early.ts)||0) : 0; // 注意：时间戳是 13 位毫秒，不能用 |0（会截成 32 位导致静默失效）
      if(earlyTs && (Date.now() - earlyTs) >= 0 && (Date.now() - earlyTs) < MUTE){ hideSlot(); }
    }catch(e){}
    fetch(SUPA+"/rest/v1/wall_announcements?enabled=eq.true&select=id,title,content,updated_at&order=updated_at.desc&limit=1",
          {headers:{apikey:ANON, Authorization:"Bearer "+ANON}})
      .then(function(r){ return r.ok ? r.json() : []; })
      .then(function(rows){
        if(!Array.isArray(rows) || !rows.length){ hideSlot(); return; }
        var a = rows[0];
        var key = String(a.id)+"_"+String(a.updated_at||"");
        var now = Date.now();
        var d = null;
        try{ d = JSON.parse(localStorage.getItem(SKEY)||"null"); }catch(e){ d=null; }
        if(d && d.key===key && (now - (Number(d.ts)||0)) < MUTE){ hideSlot(); return; } // 静默窗口内，不弹
        css();
        show(a, key);
      })
      .catch(function(){ hideSlot(); }); // 网络失败：静默降级并释放占位，不阻塞页面
  }

  if(document.readyState==="loading"){ document.addEventListener("DOMContentLoaded", boot); }
  else { boot(); }
})();
