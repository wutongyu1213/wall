-- 06 · 恢复被隐藏的帖子（后台「恢复」功能的数据库底座）
-- 背景：wall_guard_update 把 hidden→ok 一律拒绝（防普通接口绕过审核），
--       导致误隐藏的帖子只能彻底删除。本脚本开一条「仅后台可用」的单向通道：
--   1) fn_wall_restore(p_id)：SECURITY DEFINER，仅 service_role 可执行；
--      仅允许把 status='hidden' 的帖子改回 'ok'，并写入 wall_moderation_log 审计。
--   2) wall_guard_update：在原有白名单上增加一条——
--      仅当同一事务里由 fn_wall_restore 设置了 wall.admin_restore='1' 时，才放行 hidden→ok。
-- 安全说明：anon / authenticated 没有 wall 表的 UPDATE 权限，也无法调用 set_config；
--          直接调 fn_wall_restore 会被撤销 EXECUTE 拒绝；其余状态流转（flagged、
--          report_confirmed、deleted → ok）仍然全部禁止。
-- 幂等：可重复执行；不会动任何现有数据。

create or replace function public.wall_guard_update()
returns trigger
language plpgsql
as $function$
begin
  if coalesce(new.nickname,'')<>coalesce(old.nickname,'')
     or coalesce(new.target_name,'')<>coalesce(old.target_name,'')
     or coalesce(new.love_msg,'')<>coalesce(old.love_msg,'')
     or coalesce(new.gift,'')<>coalesce(old.gift,'')
  then raise exception 'post content is locked'; end if;
  if coalesce(new.grade_year,'')<>coalesce(old.grade_year,'')
     or coalesce(new.class_no,'')<>coalesce(old.class_no,'')
     or coalesce(new.love_tag,'')<>coalesce(old.love_tag,'')
     or coalesce(new.sender_gender,'')<>coalesce(old.sender_gender,'')
     or coalesce(new.target_gender,'')<>coalesce(old.target_gender,'')
     or coalesce(new.created_ts,-1)<>coalesce(old.created_ts,-1)
     or coalesce(new.author_id::text,'')<>coalesce(old.author_id::text,'')
  then raise exception 'post metadata is locked'; end if;
  if not (
     (old.status=new.status)
     or (old.status='ok' and new.status='hidden')
     or (old.status='ok' and new.status='report_confirmed')
     or (old.status='hidden' and new.status='report_confirmed')
     or (old.status='hidden' and new.status='ok'
         and coalesce(current_setting('wall.admin_restore',true),'')='1')
  ) then
    if old.status='hidden' and new.status='ok' then
      raise exception 'hidden post cannot be reactivated via api';
    end if;
    raise exception 'status transition not allowed (audit/admin gate)';
  end if;
  if new.like_count is null then new.like_count:=old.like_count; end if;
  if new.dislike_count is null then new.dislike_count:=old.dislike_count; end if;
  if new.like_count<0 then new.like_count:=0; end if;
  if new.dislike_count<0 then new.dislike_count:=0; end if;
  if new.like_count>99999 then new.like_count:=99999; end if;
  if new.dislike_count>99999 then new.dislike_count:=99999; end if;
  return new;
end; $function$;

create or replace function public.fn_wall_restore(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old text;
begin
  if p_id is null or p_id <= 0 then
    raise exception 'invalid_id';
  end if;
  select status into v_old from public.wall where id = p_id for update;
  if not found then
    raise exception 'post_not_found';
  end if;
  if v_old = 'ok' then
    return jsonb_build_object('ok', true, 'action', 'noop', 'status', 'ok');
  end if;
  if v_old <> 'hidden' then
    raise exception 'not_hidden';
  end if;
  -- 事务级开关：仅本次事务、本函数内部可见；事务结束自动失效
  perform set_config('wall.admin_restore', '1', true);
  update public.wall set status = 'ok' where id = p_id;
  insert into public.wall_moderation_log(table_name, row_id, matched_words, trigger, action, note)
  values ('wall', p_id::text, array['admin_restore'], 'admin', 'restore', '管理员恢复隐藏帖 #' || p_id);
  perform pg_notify('wall_changes', 'all');
  return jsonb_build_object('ok', true, 'action', 'restored', 'status', 'ok');
end;
$function$;

revoke all on function public.fn_wall_restore(bigint) from public;
revoke all on function public.fn_wall_restore(bigint) from anon, authenticated;
grant execute on function public.fn_wall_restore(bigint) to service_role;

-- 让 PostgREST 立刻认识新函数
notify pgrst, 'reload schema';
