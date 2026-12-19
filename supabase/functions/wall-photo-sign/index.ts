// Supabase Edge Function: wall-photo-sign
// [P0-7 修复] 照片签名收口：客户端不再自行 createSignedUrl（那会让匿名持 key 者
// 对【待审/已拒/孤儿】照片任意签名），改由本函数在服务端校验候选 status='ok'
// 后用 service key 签发短期 URL。
//
// 调用：POST /functions/v1/wall-photo-sign  { "paths": ["xiaohua/xxx.jpg", ...] }
// 返回：{ ok:true, urls:{ "<path>": "https://…/object/sign/…?token=…" } }
//       未通过审核的 path 直接不出现在 urls 里（静默拒绝，不报错、不暴露状态）
//
// 环境变量（Supabase 默认已注入）：SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY

const SUPA_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BUCKET   = "wall-photos";
const TTL_SEC  = 900;          // 签名有效期 15 分钟（与前端原行为一致）
const MAX_PATH = 50;           // 单次最多签 50 张，防滥用
const MEM_TTL  = 5 * 60 * 1000;// 服务端内存缓存 5 分钟：同一实例重复请求不重签

/* CORS 与 wall-admin 同款策略：只反射白名单内 Origin，其余一律不带 ACAO 头 */
const ALLOWED_ORIGINS = new Set([
  "https://wutongyu1213.github.io",
]);
function cors(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Content-Type": "application/json",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

/* 简单内存缓存：path → { url, exp }。Edge 多实例各自缓存，仅为省配额，不作正确性依据 */
const memo = new Map<string, { url: string; exp: number }>();

function sanitizePath(p: unknown): string | null {
  if (typeof p !== "string") return null;
  const s = p.trim();
  if (!s || s.length > 200) return null;
  if (s.includes("..") || s.startsWith("/") || /^https?:/i.test(s)) return null; // 防路径穿越 / 直链
  return s;
}

async function isApproved(path: string, hdr: Record<string, string>): Promise<boolean> {
  // 查 wall_candidates：该照片必须是 status='ok' 的候选
  // [P0-7-fix 2026-12] 原写法 photo_url=eq."%2F..." 把编码后的 / 关进双引号里，PostgREST 不把 %2F 还原，永远匹配不到
  //                    → 所有照片都签不出来（实测 urls 恒为空、照片墙全白）。改为不带引号的 eq.<encodeURIComponent>。
  const q = encodeURIComponent(path);
  const H = Object.assign({}, hdr, { Accept: "application/json" });
  const r = await fetch(
    `${SUPA_URL}/rest/v1/wall_candidates?select=status&photo_url=eq.${q}&limit=1`,
    { headers: H },
  );
  if (r.ok) {
    const rows = await r.json();
    if (Array.isArray(rows) && rows.length === 1 && rows[0].status === "ok") return true;
  }
  // 多图候选：第 2 张起的照片只记录在 candidate_photos，不在 wall_candidates.photo_url。
  // 同样要求所属候选 status='ok'，否则拒绝。
  const r2 = await fetch(
    `${SUPA_URL}/rest/v1/candidate_photos?select=candidate_id,status&photo_url=eq.${q}&limit=1`,
    { headers: H },
  );
  if (!r2.ok) return false;
  const rows2 = await r2.json();
  if (!Array.isArray(rows2) || rows2.length !== 1) return false;
  const row = rows2[0];
  if (row.status && row.status !== "ok") return false;
  const r3 = await fetch(
    `${SUPA_URL}/rest/v1/wall_candidates?select=status&id=eq.${encodeURIComponent(String(row.candidate_id))}&limit=1`,
    { headers: H },
  );
  if (!r3.ok) return false;
  const rows3 = await r3.json();
  return Array.isArray(rows3) && rows3.length === 1 && rows3[0].status === "ok";
}

async function signOne(path: string, hdr: Record<string, string>): Promise<string | null> {
  const r = await fetch(`${SUPA_URL}/storage/v1/object/sign/${BUCKET}/${path}`, {
    method: "POST",
    headers: hdr,
    body: JSON.stringify({ expiresIn: TTL_SEC }),
  });
  if (!r.ok) return null;
  const j = await r.json();
  const rel = j?.signedURL;
  if (typeof rel !== "string" || !rel) return null;
  return rel.startsWith("http") ? rel : `${SUPA_URL}/storage/v1${rel}`;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers = cors(origin);

  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), { status: 405, headers });
  }
  if (!SUPA_URL || !SERVICE) {
    return new Response(JSON.stringify({ ok: false, error: "env_missing" }), { status: 500, headers });
  }

  let raw: unknown = null;
  try { raw = await req.json(); } catch (_) { /* body 解析失败按空处理 */ }
  const paths = Array.isArray((raw as { paths?: unknown })?.paths)
    ? ((raw as { paths: unknown[] }).paths).map(sanitizePath).filter((x): x is string => !!x).slice(0, MAX_PATH)
    : [];

  if (!paths.length) {
    return new Response(JSON.stringify({ ok: true, urls: {} }), { status: 200, headers });
  }

  const hdr = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" };
  const urls: Record<string, string> = {};
  const now = Date.now();

  await Promise.all(paths.map(async (p) => {
    // 命中未过期缓存：直接复用
    const m = memo.get(p);
    if (m && m.exp > now + 30_000) { urls[p] = m.url; return; }

    if (!(await isApproved(p, hdr))) return;            // ① 不是已过审候选 → 不签
    const u = await signOne(p, hdr);                    // ② 过审 → service key 签发
    if (!u) return;
    memo.set(p, { url: u, exp: now + TTL_SEC * 1000 });
    urls[p] = u;
  }));

  // 缓存清理：超过 500 条时移除最旧的，防内存无界增长
  if (memo.size > 500) {
    const keys = [...memo.keys()].slice(0, memo.size - 400);
    keys.forEach((k) => memo.delete(k));
  }

  return new Response(JSON.stringify({ ok: true, urls }), { status: 200, headers });
});
