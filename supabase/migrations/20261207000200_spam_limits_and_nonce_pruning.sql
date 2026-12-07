-- Audit low items. Wallets cost nothing, so per-wallet limits live here, next to the writes.
-- Run after 20261207000000 (order with 000100 does not matter).

create index if not exists used_nonces_created on public.used_nonces(created_at);
create index if not exists messages_sender_time on public.messages(sender, created_at);
create index if not exists notifications_actor on public.notifications(recipient, actor, kind, created_at);

-- A nonce can only be replayed while its message is within 5 minutes of the server clock either way, so 10
-- minutes after first use it is dead. About 1 call in 100 deletes nonces older than 15 minutes.
create or replace function public.srv_use_nonce(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare fresh boolean;
begin
  perform private.check_secret(p_secret);
  insert into used_nonces(nonce, wallet) values (p_args->>'nonce', p_args->>'wallet') on conflict do nothing;
  fresh := found;
  if random() < 0.01 then
    delete from used_nonces where created_at < now() - interval '15 minutes';
  end if;
  return to_jsonb(fresh);
end $$;

-- The owner hears about a given viewer at most once an hour for allowed views and once a day for blocked ones.
create or replace function public.srv_record_view(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  allowed boolean := (p_args->>'allowed')::boolean;
  k text := case when (p_args->>'allowed')::boolean then 'profile_view' else 'profile_view_blocked' end;
  quiet interval := case when (p_args->>'allowed')::boolean then interval '1 hour' else interval '1 day' end;
begin
  perform private.check_secret(p_secret);
  if allowed then
    insert into profile_views(viewer, viewed, message, signature) values (p_args->>'viewer', p_args->>'owner', p_args->>'message', p_args->>'signature');
  end if;
  if not exists (select 1 from notifications where recipient = p_args->>'owner' and actor = p_args->>'viewer' and kind = k and created_at > now() - quiet) then
    insert into notifications(recipient, kind, actor, payload) values (p_args->>'owner', k, p_args->>'viewer', '{}');
  end if;
  return null;
end $$;

-- Unfollow + follow again does not notify again within a day.
create or replace function public.srv_follow(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare added boolean;
begin
  perform private.check_secret(p_secret);
  insert into follows(follower, followee) values (p_args->>'a', p_args->>'b') on conflict do nothing;
  added := found;
  if added and not exists (select 1 from notifications where recipient = p_args->>'b' and actor = p_args->>'a' and kind = 'follow' and created_at > now() - interval '1 day') then
    insert into notifications(recipient, kind, actor, payload) values (p_args->>'b', 'follow', p_args->>'a', '{}');
  end if;
  return to_jsonb(added);
end $$;

-- At most 20 messages per sender per minute: null (nothing stored) past that.
create or replace function public.srv_send_message(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  perform private.check_secret(p_secret);
  if (select count(*) from messages where sender = p_args->>'a' and created_at > now() - interval '1 minute') >= 20 then
    return null;
  end if;
  insert into messages(sender, recipient, body) values (p_args->>'a', p_args->>'b', p_args->>'m')
  returning jsonb_build_object('id', id, 'sender', sender, 'recipient', recipient, 'body', body, 'created_at', created_at) into r;
  insert into notifications(recipient, kind, actor, payload) values (p_args->>'b', 'message', p_args->>'a', '{}');
  return r;
end $$;

-- create or replace keeps grants, but re-apply them in case a function was dropped and recreated by hand.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname in ('srv_use_nonce', 'srv_record_view', 'srv_follow', 'srv_send_message') loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
end $$;
