// wall-admin — 统一后台：admin 密码鉴权 + service-key 代理（service key & admin 密码内嵌服务端）
const SUPA_KEY=Deno.env.get("WALL_SERVICE_KEY")||Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const SUPA="https://dpceuvqtwvhoipxhozxz.supabase.co";
const ALLOW="https://wutongyu1213.github.io";
const ADMIN_PWD=Deno.env.get("ADMIN_PWD")??"";
function ch(req){const o=req.headers.get("origin")||"";const h={"Access-Control-Max-Age":"86400"};if(o===ALLOW){h["Access-Control-Allow-Origin"]=o;h["Access-Control-Allow-Methods"]="POST, OPTIONS";h["Access-Control-Allow-Headers"]="Content-Type, apikey, Authorization";}return h;}
function okj(b,s,req){return new Response(JSON.stringify(b),{status:s,headers:Object.assign({"Content-Type":"application/json"},req?ch(req):{})});}
async function rest(path,opts){opts=opts||{};const h={apikey:SUPA_KEY,Authorization:"Bearer "+SUPA_KEY,"Content-Type":"application/json"};if((opts.method||"GET")==="PATCH")h["Prefer"]="return=minimal";const r=await fetch(SUPA+"/rest/v1"+path,{method:opts.method||"GET",headers:h,signal:AbortSignal.timeout(20000),body:opts.body?JSON.stringify(opts.body):undefined});if(!r.ok)throw new Error("rest "+r.status+" on "+path+" "+(await r.text()).slice(0,200));const t=await r.text();try{return JSON.parse(t)}catch(e){return t;}}
async function rpc(fn,payload){const r=await fetch(SUPA+"/rest/v1/rpc/"+fn,{method:"POST",headers:{apikey:SUPA_KEY,Authorization:"Bearer "+SUPA_KEY,"Content-Type":"application/json"},body:JSON.stringify(payload||{}),signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error("rpc "+fn+" "+r.status+" "+(await r.text()).slice(0,200));const t=await r.text();try{return JSON.parse(t);}catch(e){return t;}}
async function storageDel(path){const r=await fetch(SUPA+"/storage/v1/object/wall-photos/"+encodeURIComponent(path).replace(/%2F/g,"/"),{method:"DELETE",headers:{apikey:SUPA_KEY,Authorization:"Bearer "+SUPA_KEY}});return r.ok;}
Deno.serve(async function(req){
  try{
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers:ch(req)});
    if(req.method!=="POST")return okj({ok:false,error:"POST only"},405,req);
    let b;try{b=await req.json();}catch(e){return okj({ok:false,error:"bad json"},400,req);}
    if(!SUPA_KEY||!ADMIN_PWD)return okj({ok:false,error:"not_configured"},503,req);
    if(String(b.admin||"")!==ADMIN_PWD)return okj({ok:false,error:"bad_password"},401,req);
    const act=String(b.act||"");
    if(act==="verify")return okj({ok:true,role:"admin"},200,req);
    if(act==="appeals"){const rows=await rest("/wall_appeals?select=id,target_kind,target_id,reason,requestor,status,created_at,resolved_action,resolved_at&order=created_at.desc&limit=300");return okj({ok:true,appeals:rows},200,req);}
    if(act==="resolve"){const res=await rpc("fn_wall_appeal_resolve",{p_id:Number(b.id),p_action:String(b.action||"")});return okj({ok:true,result:res},200,req);}
    if(act==="candidates"){const rows=await rest("/wall_candidates?select=id,kind,nickname,class_no,like_count,status,voting_on,photo_url,auto_review,reject_reason,reviewed_at,ai_review,msg&order=created_ts.desc&limit=300");return okj({ok:true,candidates:rows},200,req);}
    if(act==="toggle"){const res=await rpc("fn_wall_candidate_vote_toggle",{p_id:Number(b.id),p_on:!!b.on});return okj({ok:true,result:res},200,req);}
    if(act==="log"){const rows=await rest("/wall_moderation_log?select=id,occurred_at,table_name,row_id,matched_words,trigger,action,note&order=occurred_at.desc&limit=300");return okj({ok:true,log:rows},200,req);}
    if(act==="hide"){const id=Number(b.id);if(!id||id<=0)return okj({ok:false,error:"invalid id"},400,req);const rows=await rest("/wall?id=eq."+id+"&select=id&limit=1");if(!rows.length)return okj({ok:false,error:"not_found"},404,req);await rest("/wall?id=eq."+id,{method:"PATCH",body:{status:"hidden"}});return okj({ok:true,result:"hidden"},200,req);}
    // 恢复被误隐藏的帖子（仅后台；数据库层 fn_wall_restore 为 SECURITY DEFINER，仅 service_role 可调）
    if(act==="restore"){const id=Number(b.id);if(!id||id<=0)return okj({ok:false,error:"帖子编号不正确"},400,req);const rows=await rest("/wall?id=eq."+id+"&select=id,status&limit=1");if(!rows.length)return okj({ok:false,error:"帖子不存在，可能已被彻底删除"},404,req);const st=rows[0].status;if(st!=="hidden")return okj({ok:false,error:st==="ok"?"这条帖子已经是可见状态，无需恢复":"只有「已隐藏」的帖子才能恢复（当前状态："+st+"）"},409,req);try{const res=await rpc("fn_wall_restore",{p_id:id});return okj({ok:true,result:res,status:"ok"},200,req);}catch(e){const m=String(e&&e.message||e);if(m.indexOf("not_hidden")>=0)return okj({ok:false,error:"只有「已隐藏」的帖子才能恢复"},409,req);if(m.indexOf("post_not_found")>=0)return okj({ok:false,error:"帖子不存在，可能已被彻底删除"},404,req);if(m.indexOf("permission denied")>=0)return okj({ok:false,error:"数据库还没有授权恢复函数，请先执行 sql/06-恢复隐藏帖子.sql"},500,req);throw e;}}
    if(act==="reports"){const rows=await rest("/reports?select=id,wall_id,reason,detail,created_at,handled,resolved_action,resolved_at&order=created_at.desc&limit=200");const pending=(rows||[]).filter(function(x){return !x.handled;});const wallIds=pending.map(function(x){return x.wall_id;});let wctx={};if(wallIds.length){const wsel=wallIds.map(function(i){return "id=eq."+i;}).join(",");const wrows=await rest("/wall?select=id,nickname,target_name,love_msg,status"+(wsel?"&or=("+(wsel)+")":"")+"&limit=200").catch(function(){return[];});(wrows||[]).forEach(function(w){wctx[w.id]=w;});}return okj({ok:true,reports:rows,wall_ctx:wctx},200,req);}
    if(act==="report_resolve"){const res=await rpc("fn_wall_report_resolve",{p_id:Number(b.id),p_action:String(b.action||"")});return okj({ok:true,result:res},200,req);}
    /* ---- P1 新增动作 ---- */
    // 预审队列：status=review 的候选（先审后显）
    if(act==="review_queue"){const rows=await rest("/wall_candidates?select=id,kind,nickname,class_no,photo_url,msg,auto_review,ai_review,created_ts&status=eq.review&order=created_ts.asc&limit=200");return okj({ok:true,review:rows},200,req);}
    if(act==="cand_photos"){const rows=await rest("/candidate_photos?select=candidate_id,photo_url,seq&status=eq.ok&order=seq.asc&limit=500");const m={};(rows||[]).forEach(function(r){(m[r.candidate_id]=m[r.candidate_id]||[]).push(r.photo_url);});return okj({ok:true,photos:m},200,req);}
    // 审核候选（approve/reject）
    if(act==="review_candidate"){const res=await rpc("fn_wall_review_candidate",{p_id:Number(b.id),p_action:String(b.action||""),p_reason:b.reason||null,p_by:"admin"});return okj({ok:true,result:res},200,req);}
    // 后台删除表白帖
    if(act==="delete_post"){const res=await rpc("fn_wall_delete_post",{p_id:Number(b.id),p_reason:b.reason||null,p_by:"admin"});return okj({ok:true,result:res},200,req);}
    // 后台删除/拒绝候选人
    if(act==="delete_candidate"){const res=await rpc("fn_wall_delete_candidate",{p_id:Number(b.id),p_reason:b.reason||null,p_by:"admin"});return okj({ok:true,result:res},200,req);}
    // 全部表白（后台管理，含 hidden/deleted 可见）
    if(act==="all_posts"){const rows=await rest("/wall?select=id,nickname,target_name,love_msg,love_tag,sender_gender,target_gender,grade_year,class_no,gift,status,user_key,like_count,dislike_count,created_ts&order=created_ts.desc&limit=300");return okj({ok:true,posts:rows},200,req);}
    // 数据库自清理（DB 行）
    if(act==="cleanup"){const res=await rpc("fn_wall_auto_cleanup",{});return okj({ok:true,result:res},200,req);}
    // 孤儿照片清理（DB 指向的之外，逐张 storage delete）
    if(act==="orphan_cleanup"){let list;try{list=await rpc("fn_wall_orphan_photos",{});}catch(e){list=[];}const arr=Array.isArray(list)?list:[];let deleted=0,failed=0;for(const p of arr){try{const ok=await storageDel(p);if(ok)deleted++;else failed++;}catch(e){failed++;}}return okj({ok:true,found:arr.length,deleted:deleted,failed:failed},200,req);}
    // 敏感词列表 + 增删
    if(act==="sens_words"){const rows=await rest("/sensitive_words?select=word,owner,added_at,last_reviewed_at,status&order=word.asc&limit=500");return okj({ok:true,words:rows},200,req);}
    if(act==="sens_add"){const w=String(b.word||"").trim();if(!w)return okj({ok:false,error:"empty word"},400,req);const r=await rest("/sensitive_words",{method:"POST",body:{word:w,owner:"admin",status:"active"}});return okj({ok:true,row:r},200,req);}
    if(act==="sens_delete"){const r=await rest("/sensitive_words?word=eq."+encodeURIComponent(String(b.word||"")),{method:"DELETE"});return okj({ok:true,deleted:Array.isArray(r)?r.length:1},200,req);}
    // 配额表 查看/改
    if(act==="quota"){const rows=await rest("/wall_quota_cfg?select=action,daily_max&order=action.asc");return okj({ok:true,quota:rows},200,req);}
    if(act==="quota_set"){const a=String(b.action||"");const n=Number(b.max);if(!a||!(n>=0))return okj({ok:false,error:"bad"},400,req);const r=await rest("/wall_quota_cfg?action=eq."+encodeURIComponent(a),{method:"PATCH",body:{daily_max:n}});return okj({ok:true,updated:r},200,req);}
    // 仪表盘统计
    if(act==="stats"){const posts=await rest("/wall?select=status").catch(function(){return[];});const cands=await rest("/wall_candidates?select=status").catch(function(){return[];});const reports=await rest("/reports?select=id,handled&limit=500").catch(function(){return[];});const appeals=await rest("/wall_appeals?select=id,status&limit=500").catch(function(){return[];});const vc=await rest("/visit_counter?id=eq.1&select=total").catch(function(){return[];});function by(x,arr){return (arr||[]).reduce(function(o,v){o[v[x]]=(o[v[x]]||0)+1;return o;},{});}const postStat=by("status",posts),candStat=by("status",cands);let openR=0,pendA=0;(reports||[]).forEach(function(x){if(!x.handled)openR++;});(appeals||[]).forEach(function(x){if(x.status==="pending")pendA++;});return okj({ok:true,posts:postStat,post_total:posts.length,candidates:candStat,cand_total:cands.length,open_reports:openR,pending_appeals:pendA,visits:vc.length?vc[0].total:0},200,req);}
    // ---- 全站公告管理（wall_announcements；前端 announce.js 只读 anon） ----
    if(act==="announce_get"){let rows;try{rows=await rest("/wall_announcements?select=id,title,content,enabled,updated_at&order=updated_at.desc&limit=10")}catch(e){rows=[];}let cur=null;(rows||[]).forEach(function(x){if(x.enabled&&(!cur||(x.updated_at||"")>=(cur.updated_at||"")))cur=x;});return okj({ok:true,current:cur,list:rows||[]},200,req);}
    if(act==="announce_set"){const t=String(b.title||"").slice(0,30)||"📢 全站公告";const c=String(b.content||"").trim();if(!c)return okj({ok:false,error:"公告内容不能为空"},400,req);if(c.length>500)return okj({ok:false,error:"公告内容过长（≤500字）"},400,req);const id=Number(b.id)||0;const upd={title:t,content:c,enabled:true,updated_at:new Date().toISOString()};let r;if(id>0){const pr=await fetch(SUPA+"/rest/v1/wall_announcements?id=eq."+id,{method:"PATCH",headers:{apikey:SUPA_KEY,Authorization:"Bearer "+SUPA_KEY,"Content-Type":"application/json","Prefer":"return=representation"},body:JSON.stringify(upd),signal:AbortSignal.timeout(20000)});if(!pr.ok)throw new Error("ann patch "+pr.status);r=await pr.json();}else{const cr=await fetch(SUPA+"/rest/v1/wall_announcements",{method:"POST",headers:{apikey:SUPA_KEY,Authorization:"Bearer "+SUPA_KEY,"Content-Type":"application/json","Prefer":"return=representation"},body:JSON.stringify(upd),signal:AbortSignal.timeout(20000)});if(!cr.ok)throw new Error("ann post "+cr.status);r=await cr.json();}const row=Array.isArray(r)?r[0]:(r||{});if(!row.id)return okj({ok:false,error:"保存失败"},502,req);return okj({ok:true,row:{id:row.id,title:row.title,content:row.content,enabled:row.enabled}},200,req);}
    return okj({ok:false,error:"unknown act"},400,req);
  }catch(e){return okj({ok:false,error:String(e&&e.message||e)},502,req);}
});