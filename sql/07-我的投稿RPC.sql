-- 07 · 「我的投稿」专用 RPC（执行 sql/02 收回原表匿名读之前必须已执行）
-- 背景：love-wall.html 的 fetchMine() 原本直接读 wall 原表并按 user_key 过滤自己这台设备的投稿
--       （含被隐藏的，以及隐藏原因 semantic_review）。sql/02 收回 anon 对 wall 的 SELECT 后，
--       这条直读会 42501 —— 作者就看不到自己被隐藏的投稿、也找不到删除入口。
-- 方案：改为 SECURITY DEFINER 的 fn_wall_my_posts(p_user_key)，只返回该 user_key 自己的
--       最多 30 条，字段与旧版 fetchMine 完全一致（id, love_msg, target_name, status,
--       created_ts, semantic_review, love_tag）。调用方仍是前端 anon key（与旧版同等的
--       「知道本机 user_key 才能读」的信任模型），但不再能读任何其他人的行，也读不到
--       nickname / user_key / author_id / 寻物元数据等其它列。
-- 安全：固定 search_path；不动态拼 SQL；参数长度设上限；按 user_key 精确匹配；
--       只读（stable），无写入能力。
-- 幂等：可重复执行。

create or replace function public.fn_wall_my_posts(p_user_key text)
returns table (
  id bigint,
  love_msg text,
  target_name text,
  status text,
  created_ts bigint,
  semantic_review jsonb,
  love_tag text
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select w.id, w.love_msg, w.target_name, w.status, w.created_ts, w.semantic_review, w.love_tag
  from public.wall w
  where p_user_key is not null
    and length(p_user_key) between 4 and 128
    and w.user_key = p_user_key
  order by w.created_ts desc
  limit 30;
$function$;

revoke all on function public.fn_wall_my_posts(text) from public;
grant execute on function public.fn_wall_my_posts(text) to anon, authenticated, service_role;

grant select on public.wall_public, public.wall_candidates_public, public.candidate_photos_public
  to anon, authenticated;

notify pgrst, 'reload schema';
