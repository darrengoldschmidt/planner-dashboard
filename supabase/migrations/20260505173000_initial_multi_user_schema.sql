create extension if not exists pgcrypto with schema extensions;

create table if not exists public.workspaces (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  order_index integer not null default 0,
  created_at timestamptz not null default now(),
  gmail_client_id text,
  gmail_tracking_label text
);

do $$ begin
  alter table public.workspaces add constraint workspaces_user_id_id_unique unique (user_id, id);
exception when duplicate_object then null; end $$;

create table if not exists public.items (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('project', 'followup', 'task', 'inbox')),
  title text not null,
  next_action text,
  notes text not null default '',
  status text not null check (status in ('active', 'waiting', 'snoozed', 'parked', 'done')),
  people jsonb not null default '[]'::jsonb,
  tags jsonb not null default '[]'::jsonb,
  due_date text,
  snooze_until text,
  waiting_since text,
  gmail_thread_id text,
  created_at timestamptz not null default now(),
  last_touched_at timestamptz not null default now(),
  completed_at text,
  pinned boolean,
  focus_order integer,
  project_id text,
  quadrant text check (quadrant is null or quadrant in ('q1', 'q2', 'q3', 'q4')),
  workspace_id text,
  roadblocks jsonb,
  steps jsonb,
  color text,
  importance_score integer check (importance_score is null or importance_score between 1 and 10),
  difficulty_score integer check (difficulty_score is null or difficulty_score between 1 and 10)
);

do $$ begin
  alter table public.items add constraint items_user_workspace_fk
    foreign key (user_id, workspace_id) references public.workspaces(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.items add constraint items_user_id_id_unique unique (user_id, id);
exception when duplicate_object then null; end $$;

create table if not exists public.email_threads (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null,
  from_addr text not null,
  snippet text not null,
  date text not null,
  label_ids jsonb not null default '[]'::jsonb,
  workspace_id text
);

do $$ begin
  alter table public.email_threads add constraint email_threads_user_workspace_fk
    foreign key (user_id, workspace_id) references public.workspaces(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;

create table if not exists public.settings (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null default 'main',
  value jsonb not null,
  primary key (user_id, key)
);

create table if not exists public.google_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id text not null,
  access_token text not null,
  refresh_token text,
  expires_at bigint not null,
  scopes text not null default '',
  email text,
  updated_at timestamptz not null default now(),
  primary key (user_id, workspace_id)
);

do $$ begin
  alter table public.google_tokens add constraint google_tokens_user_workspace_fk
    foreign key (user_id, workspace_id) references public.workspaces(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;

create table if not exists public.boards (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id text not null,
  name text not null,
  description text,
  order_index integer not null default 0,
  show_position_numbers boolean not null default true,
  created_at timestamptz not null default now(),
  archived_at text
);

do $$ begin
  alter table public.boards add constraint boards_user_workspace_fk
    foreign key (user_id, workspace_id) references public.workspaces(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.boards add constraint boards_user_id_id_unique unique (user_id, id);
exception when duplicate_object then null; end $$;

create table if not exists public.board_lists (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  board_id text not null,
  name text not null,
  position double precision not null,
  width integer check (width is null or width > 0),
  created_at timestamptz not null default now()
);

do $$ begin
  alter table public.board_lists add constraint board_lists_user_board_fk
    foreign key (user_id, board_id) references public.boards(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.board_lists add constraint board_lists_user_id_id_unique unique (user_id, id);
exception when duplicate_object then null; end $$;

create table if not exists public.board_cards (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  board_id text not null,
  list_id text not null,
  title text not null,
  notes text not null default '',
  position double precision not null,
  due_date text,
  checklist jsonb,
  linked_item_id text,
  roadblocks jsonb,
  importance_score integer check (importance_score is null or importance_score between 1 and 10),
  difficulty_score integer check (difficulty_score is null or difficulty_score between 1 and 10),
  created_at timestamptz not null default now(),
  last_touched_at timestamptz not null default now(),
  completed_at text
);

do $$ begin
  alter table public.board_cards add constraint board_cards_user_board_fk
    foreign key (user_id, board_id) references public.boards(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.board_cards add constraint board_cards_user_list_fk
    foreign key (user_id, list_id) references public.board_lists(user_id, id) on delete cascade;
exception when duplicate_object then null; end $$;

create table if not exists public.mcp_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists idx_workspaces_user on public.workspaces(user_id);
create index if not exists idx_items_user on public.items(user_id);
create index if not exists idx_items_user_workspace on public.items(user_id, workspace_id);
create index if not exists idx_items_user_status on public.items(user_id, status);
create index if not exists idx_email_threads_user on public.email_threads(user_id);
create index if not exists idx_email_threads_user_workspace on public.email_threads(user_id, workspace_id);
create index if not exists idx_google_tokens_user_workspace on public.google_tokens(user_id, workspace_id);
create index if not exists idx_boards_user on public.boards(user_id);
create index if not exists idx_boards_user_workspace on public.boards(user_id, workspace_id);
create index if not exists idx_board_lists_user_board on public.board_lists(user_id, board_id);
create index if not exists idx_board_cards_user_board on public.board_cards(user_id, board_id);
create index if not exists idx_board_cards_user_list on public.board_cards(user_id, list_id);
create index if not exists idx_board_cards_user_linked_item on public.board_cards(user_id, linked_item_id);
create index if not exists idx_mcp_keys_user on public.mcp_keys(user_id);
create index if not exists idx_mcp_keys_active_hash on public.mcp_keys(key_hash) where revoked_at is null;

alter table public.workspaces enable row level security;
alter table public.items enable row level security;
alter table public.email_threads enable row level security;
alter table public.settings enable row level security;
alter table public.google_tokens enable row level security;
alter table public.boards enable row level security;
alter table public.board_lists enable row level security;
alter table public.board_cards enable row level security;
alter table public.mcp_keys enable row level security;

drop policy if exists "users can manage own workspaces" on public.workspaces;
create policy "users can manage own workspaces" on public.workspaces
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own items" on public.items;
create policy "users can manage own items" on public.items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own email threads" on public.email_threads;
create policy "users can manage own email threads" on public.email_threads
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own settings" on public.settings;
create policy "users can manage own settings" on public.settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own google tokens" on public.google_tokens;
create policy "users can manage own google tokens" on public.google_tokens
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own boards" on public.boards;
create policy "users can manage own boards" on public.boards
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own board lists" on public.board_lists;
create policy "users can manage own board lists" on public.board_lists
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own board cards" on public.board_cards;
create policy "users can manage own board cards" on public.board_cards
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "users can manage own mcp keys" on public.mcp_keys;
create policy "users can manage own mcp keys" on public.mcp_keys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
