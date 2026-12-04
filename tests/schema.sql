-- Local copy of the Supabase schema, for API tests only.
create table profiles(wallet text primary key, display_name text, bio text, visibility text not null default 'public' check (visibility in ('public','followers','following','private')), backup_wallet text, created_at timestamptz default now(), updated_at timestamptz default now());
create table follows(follower text, followee text, created_at timestamptz default now(), primary key(follower, followee));
create table profile_views(id bigserial primary key, viewer text, viewed text, message text, signature text, created_at timestamptz default now());
create table notifications(id bigserial primary key, recipient text, kind text, actor text, payload jsonb default '{}', read boolean default false, created_at timestamptz default now());
create table messages(id bigserial primary key, sender text, recipient text, body text check (length(body) <= 2000), created_at timestamptz default now());
create table used_nonces(nonce text primary key, wallet text, created_at timestamptz default now());
