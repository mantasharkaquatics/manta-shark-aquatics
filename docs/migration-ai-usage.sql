-- What the AI costs, call by call (owner, 2026-12-09). lib/ai-usage.ts writes
-- one row per Anthropic / OpenAI call; Admin > AI 花費 (/admin/ai-usage) adds
-- them up by month and feature. cost_usd is an estimate at list prices, kept
-- on the row so a later price change does not rewrite past months.
--
-- Run on BOTH projects (live uobflteojebscsfiortb and manta-dev). Until it is
-- run the site works exactly as before and simply records nothing.

create table if not exists public.ai_usage (
  id                  uuid primary key default gen_random_uuid(),
  created_at          timestamptz not null default now(),
  provider            text not null,          -- 'anthropic' | 'openai'
  feature             text not null,          -- lib/ai-usage.ts AiFeature
  model               text not null,
  input_tokens        integer not null default 0,
  output_tokens       integer not null default 0,
  cache_write_tokens  integer not null default 0,
  cache_read_tokens   integer not null default 0,
  audio_seconds       integer not null default 0,
  cost_usd            numeric(12, 6) not null default 0
);

create index if not exists ai_usage_time on public.ai_usage (created_at desc);

-- Platform convention: RLS on, zero policies. Only the service role reads it.
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Verify (want: true / 0)
-- select c.relname, c.relrowsecurity, count(p.polname)
-- from pg_class c left join pg_policy p on p.polrelid = c.oid
-- where c.relname = 'ai_usage' group by 1, 2;
