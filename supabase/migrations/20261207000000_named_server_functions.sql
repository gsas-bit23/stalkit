-- Audit #6: the server used to send raw SQL text to one secret-gated RPC (`srv_exec`), so anyone holding
-- SOLPERP_SUPABASE_SERVER_SECRET could run any statement. This replaces it with one named function per thing
-- the app does. Each checks the same secret, does only its own fixed statement(s), and takes its inputs as
-- values, never as SQL. Tables get row level security with no policies, so the publishable key can reach
-- nothing except these functions.
--
-- Run this first, deploy the app, then run 20261207000100_drop_srv_exec.sql.
-- After this migration, store the secret's hash once (replace the placeholder; do not commit it):
--   insert into private.server_secret(hash) values (sha256(convert_to('<SOLPERP_SUPABASE_SERVER_SECRET>', 'UTF8')))
--   on conflict (id) do update set hash = excluded.hash;

-- ------------------------------------------------------------------ tables (no-ops where they exist)

create table if not exists public.profiles(
  wallet text primary key,
  display_name text,
  bio text,
  visibility text not null default 'public' check (visibility in ('public','followers','following','private')),
  backup_wallet text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table if not exists public.follows(follower text, followee text, created_at timestamptz default now(), primary key(follower, followee));
create table if not exists public.profile_views(id bigserial primary key, viewer text, viewed text, message text, signature text, created_at timestamptz default now());
create table if not exists public.notifications(id bigserial primary key, recipient text, kind text, actor text, payload jsonb default '{}', read boolean default false, created_at timestamptz default now());
create table if not exists public.messages(id bigserial primary key, sender text, recipient text, body text check (length(body) <= 2000), created_at timestamptz default now());
create table if not exists public.used_nonces(nonce text primary key, wallet text, created_at timestamptz default now());

create index if not exists follows_followee on public.follows(followee);
create index if not exists notifications_recipient on public.notifications(recipient, id desc);
create index if not exists notifications_key on public.notifications(recipient, kind, (payload->>'key'));
create index if not exists messages_sender on public.messages(sender, id);
create index if not exists messages_recipient on public.messages(recipient, id);

alter table public.profiles enable row level security;
alter table public.follows enable row level security;
alter table public.profile_views enable row level security;
alter table public.notifications enable row level security;
alter table public.messages enable row level security;
alter table public.used_nonces enable row level security;

-- ------------------------------------------------------------------ the server secret

create schema if not exists private;
revoke all on schema private from public;
create table if not exists private.server_secret(
  id boolean primary key default true check (id),
  hash bytea not null
);

create or replace function private.check_secret(p_secret text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or not exists (select 1 from private.server_secret s where s.hash = sha256(convert_to(p_secret, 'UTF8'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

-- ------------------------------------------------------------------ one function per operation
-- All take (p_secret text, p_args jsonb) and return jsonb, so the server has one way to call them.

-- Signed actions: a message signature is single use. True if this nonce is new.
create or replace function public.srv_use_nonce(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  insert into used_nonces(nonce, wallet) values (p_args->>'nonce', p_args->>'wallet') on conflict do nothing;
  return to_jsonb(found);
end $$;

create or replace function public.srv_ensure_profile(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  insert into profiles(wallet) values (p_args->>'w') on conflict do nothing;
  return null;
end $$;

-- A profile row, or null.
create or replace function public.srv_profile(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  return (select to_jsonb(p) from (select wallet, display_name, bio, visibility from profiles where wallet = p_args->>'w') p);
end $$;

-- Who follows whom between viewer `v` and owner `o`.
create or replace function public.srv_relation(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  return jsonb_build_object(
    'viewer_follows', exists(select 1 from follows where follower = p_args->>'v' and followee = p_args->>'o'),
    'owner_follows', exists(select 1 from follows where follower = p_args->>'o' and followee = p_args->>'v'));
end $$;

-- A signed profile view: kept as proof when allowed, and the owner is told either way.
create or replace function public.srv_record_view(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  if (p_args->>'allowed')::boolean then
    insert into profile_views(viewer, viewed, message, signature) values (p_args->>'viewer', p_args->>'owner', p_args->>'message', p_args->>'signature');
  end if;
  insert into notifications(recipient, kind, actor, payload)
  values (p_args->>'owner', case when (p_args->>'allowed')::boolean then 'profile_view' else 'profile_view_blocked' end, p_args->>'viewer', '{}');
  return null;
end $$;

create or replace function public.srv_update_profile(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  perform private.check_secret(p_secret);
  update profiles set display_name = nullif(left(p_args->>'n', 40), ''), bio = nullif(left(p_args->>'b', 280), ''), visibility = p_args->>'v', updated_at = now()
  where wallet = p_args->>'w'
  returning jsonb_build_object('wallet', wallet, 'display_name', display_name, 'bio', bio, 'visibility', visibility) into r;
  return r;
end $$;

-- True if `a` did not follow `b` before; `b` is notified only then.
create or replace function public.srv_follow(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  insert into follows(follower, followee) values (p_args->>'a', p_args->>'b') on conflict do nothing;
  if found then
    insert into notifications(recipient, kind, actor, payload) values (p_args->>'b', 'follow', p_args->>'a', '{}');
  end if;
  return to_jsonb(found);
end $$;

create or replace function public.srv_unfollow(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  delete from follows where follower = p_args->>'a' and followee = p_args->>'b';
  return null;
end $$;

create or replace function public.srv_send_message(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  perform private.check_secret(p_secret);
  insert into messages(sender, recipient, body) values (p_args->>'a', p_args->>'b', p_args->>'m')
  returning jsonb_build_object('id', id, 'sender', sender, 'recipient', recipient, 'body', body, 'created_at', created_at) into r;
  insert into notifications(recipient, kind, actor, payload) values (p_args->>'b', 'message', p_args->>'a', '{}');
  return r;
end $$;

-- Session reads: only ever the signed-in wallet's own data.
create or replace function public.srv_inbox(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w text := p_args->>'w';
begin
  perform private.check_secret(p_secret);
  return jsonb_build_object(
    'notifications', (select coalesce(jsonb_agg(n), '[]') from (
      select id, kind, actor, payload, read, created_at from notifications where recipient = w order by id desc limit 50) n),
    'threads', (select coalesce(jsonb_agg(t), '[]') from (
      select distinct on (peer) peer, body, sender, created_at from (
        select case when sender = w then recipient else sender end as peer, * from messages where sender = w or recipient = w) m
      order by peer, id desc) t),
    'me', (select to_jsonb(p) from (select wallet, display_name, bio, visibility from profiles where wallet = w) p));
end $$;

-- Ids of the notifications this marked read.
create or replace function public.srv_mark_read(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  perform private.check_secret(p_secret);
  with u as (update notifications set read = true where recipient = p_args->>'w' and not read returning id)
  select coalesce(jsonb_agg(id), '[]') into r from u;
  return r;
end $$;

-- The last 100 messages between `w` and `p`, oldest first.
create or replace function public.srv_thread(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.check_secret(p_secret);
  return (select coalesce(jsonb_agg(m order by m.id), '[]') from (
    select id, sender, recipient, body, created_at from messages
    where (sender = p_args->>'w' and recipient = p_args->>'p') or (sender = p_args->>'p' and recipient = p_args->>'w')
    order by id desc limit 100) m);
end $$;

-- Directory. Private profiles are never listed; bios only show for public ones.
create or replace function public.srv_people(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me text := p_args->>'me'; q text := left(coalesce(p_args->>'q', ''), 64);
begin
  perform private.check_secret(p_secret);
  return (select coalesce(jsonb_agg(r), '[]') from (
    select p.wallet, p.display_name, p.visibility, case when p.visibility = 'public' then p.bio end as bio,
      exists(select 1 from follows f where f.follower = me and f.followee = p.wallet) as following,
      exists(select 1 from follows f where f.follower = p.wallet and f.followee = me) as follows_me
    from profiles p
    where p.visibility <> 'private' and p.wallet <> me
      and (q = '' or p.wallet = q or strpos(lower(p.display_name), lower(q)) > 0)
    order by p.updated_at desc limit 50) r);
end $$;

-- Who `w`'s private positions may be revealed to: its visibility and up to 50 followers / followed wallets.
create or replace function public.srv_audience(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w text := p_args->>'w';
begin
  perform private.check_secret(p_secret);
  return jsonb_build_object(
    'visibility', coalesce((select visibility from profiles where wallet = w), 'public'),
    'followers', (select coalesce(jsonb_agg(follower), '[]') from (select follower from follows where followee = w order by created_at desc limit 50) f),
    'following', (select coalesce(jsonb_agg(followee), '[]') from (select followee from follows where follower = w order by created_at desc limit 50) f));
end $$;

-- On-chain events -> notifications. Idempotent per (recipient, kind, payload.key). Returns how many were added.
create or replace function public.srv_notify_rows(p_secret text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  perform private.check_secret(p_secret);
  insert into notifications(recipient, kind, actor, payload)
  select r->>'recipient', r->>'kind', r->>'actor', r->'payload' from jsonb_array_elements(p_args->'rows') r
  where not exists (select 1 from notifications x where x.recipient = r->>'recipient' and x.kind = r->>'kind' and x.payload->>'key' = r->'payload'->>'key');
  get diagnostics n = row_count;
  return to_jsonb(n);
end $$;

-- ------------------------------------------------------------------ who may call what

revoke all on function private.check_secret(text) from public;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname like 'srv\_%' and p.proname <> 'srv_exec' loop
    execute format('revoke all on function %s from public', f);
    -- Supabase roles; absent in a plain Postgres (tests).
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon', f); end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon, authenticated;
    revoke all on all sequences in schema public from anon, authenticated;
  end if;
end $$;
