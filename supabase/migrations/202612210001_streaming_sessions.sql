-- ==============================================================================
-- STREAMING SESSIONS & TIME-SERIES CCV SAMPLES (Streams Charts Style Telemetry)
-- ==============================================================================

create table if not exists public.stream_sessions (
  id text primary key,
  account_id text not null,
  platform text not null,
  external_stream_id text,
  title text,
  category text,
  language text,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  last_seen_at timestamptz not null default now(),
  status text not null default 'live', -- 'live' | 'pending_close' | 'closed'
  airtime_minutes numeric not null default 0,
  peak_ccv integer not null default 0,
  avg_ccv numeric not null default 0,
  hours_watched numeric not null default 0,
  sample_count integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_stream_sessions_status
  on public.stream_sessions (status, last_seen_at desc);

create index if not exists idx_stream_sessions_platform_hw
  on public.stream_sessions (platform, hours_watched desc);

create table if not exists public.stream_ccv_samples (
  id text primary key,
  session_id text not null references public.stream_sessions(id) on delete cascade,
  account_id text not null,
  platform text not null,
  category text,
  polled_at timestamptz not null default now(),
  ccv integer not null default 0
);

create index if not exists idx_stream_ccv_samples_session
  on public.stream_ccv_samples (session_id, polled_at asc);

alter table public.stream_sessions enable row level security;
alter table public.stream_ccv_samples enable row level security;

drop policy if exists "Public read stream sessions" on public.stream_sessions;
drop policy if exists "Public write stream sessions" on public.stream_sessions;
drop policy if exists "Public read ccv samples" on public.stream_ccv_samples;
drop policy if exists "Public write ccv samples" on public.stream_ccv_samples;

create policy "Public read stream sessions" on public.stream_sessions for select using (true);
create policy "Public write stream sessions" on public.stream_sessions for all using (true) with check (true);
create policy "Public read ccv samples" on public.stream_ccv_samples for select using (true);
create policy "Public write ccv samples" on public.stream_ccv_samples for all using (true) with check (true);
