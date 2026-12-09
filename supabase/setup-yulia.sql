-- Run in the intended Supabase project's SQL Editor. Only Yulia-specific tables are created.
begin;
create table if not exists public.yulia_homework_progress (
  student_id text not null check(student_id='yulia'), lesson_id text not null, student_name text, lesson_title text,
  status text not null default 'checked' check(status in ('checked','submitted')), answers jsonb not null default '{}',
  score_correct integer, score_total integer, score_percent integer, checked_at timestamptz, submitted_at timestamptz,
  updated_at timestamptz not null default now(), primary key(student_id,lesson_id)
);
create table if not exists public.yulia_vocabulary_progress (
  student_id text not null check(student_id='yulia'), word_key text not null, word_id text, en text, ru text, source_topic_id text,
  status text, learned_at timestamptz, updated_at timestamptz not null default now(), primary key(student_id,word_key)
);
create table if not exists public.yulia_vocabulary_topic_progress (
  student_id text not null check(student_id='yulia'), topic_id text not null, tests jsonb not null default '[]', updated_at timestamptz not null default now(), primary key(student_id,topic_id)
);
create table if not exists public.yulia_grammar_progress (
  student_id text not null check(student_id='yulia'), topic_id text not null, passed boolean not null default false, attempts integer not null default 0,
  best_score integer not null default 0, answers jsonb not null default '{}', passed_at timestamptz, updated_at timestamptz not null default now(), primary key(student_id,topic_id)
);
create table if not exists public.yulia_telegram_recipient (
  student_id text primary key check(student_id='yulia'), chat_id bigint not null, message_thread_id bigint not null, enabled boolean not null default true
);
create table if not exists public.yulia_telegram_publications (
  material_type text not null, material_id text not null, notification_version integer not null default 1,
  status text not null check(status in ('pending','sent','failed')), telegram_message_id bigint, error_message text,
  created_at timestamptz not null default now(), primary key(material_type,material_id,notification_version)
);
create or replace function public.yulia_set_updated_at() returns trigger language plpgsql set search_path='' as $$ begin new.updated_at=now(); return new; end; $$;
do $$ declare t text; begin
  foreach t in array array['yulia_homework_progress','yulia_vocabulary_progress','yulia_vocabulary_topic_progress','yulia_grammar_progress'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon, authenticated',t);
    execute format('grant select,insert,update on table public.%I to authenticated',t);
    execute format('grant all on table public.%I to service_role',t);
    execute format('drop policy if exists yulia_owner on public.%I',t);
    execute format('create policy yulia_owner on public.%I for all to authenticated using (student_id=''yulia'' and (select auth.jwt()->''app_metadata''->>''student_id'')=''yulia'') with check (student_id=''yulia'' and (select auth.jwt()->''app_metadata''->>''student_id'')=''yulia'')',t);
    execute format('drop trigger if exists yulia_touch on public.%I',t);
    execute format('create trigger yulia_touch before update on public.%I for each row execute function public.yulia_set_updated_at()',t);
  end loop;
  foreach t in array array['yulia_telegram_recipient','yulia_telegram_publications'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon, authenticated',t);
    execute format('grant all on table public.%I to service_role',t);
  end loop;
end $$;
-- Telegram link https://t.me/c/5836003253/3 : assumes message 3 is the topic root.
-- Verify this in Telegram before activating. No automatic fallback to another topic/chat.
insert into public.yulia_telegram_recipient(student_id,chat_id,message_thread_id,enabled)
values ('yulia',-1005836003253,3,true) on conflict(student_id) do nothing;
commit;
-- After creating the student's account in Authentication > Users, run the following separately,
-- replacing the UUID with that user's exact ID (and do the same for a teacher account if desired):
-- update auth.users set raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||'{"student_id":"yulia"}'::jsonb where id='REPLACE-WITH-USER-UUID'::uuid;
