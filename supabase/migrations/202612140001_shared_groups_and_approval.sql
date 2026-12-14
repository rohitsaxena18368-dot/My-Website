create table if not exists public.groups (
  id text primary key,
  status text not null,
  document jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.groups enable row level security;

grant select on public.groups to anon, authenticated;
grant insert (id, status, document) on public.groups to anon, authenticated;
grant update (document) on public.groups to anon, authenticated;
revoke delete on public.groups from anon, authenticated;

drop policy if exists "Anyone can read project groups" on public.groups;
create policy "Anyone can read project groups"
  on public.groups for select
  to anon, authenticated
  using (true);

drop policy if exists "Anyone can submit pending project groups" on public.groups;
create policy "Anyone can submit pending project groups"
  on public.groups for insert
  to anon, authenticated
  with check (
    status = 'pending-approval'
    and document->>'status' = 'pending-approval'
  );

drop policy if exists "Anyone can update project details" on public.groups;
create policy "Anyone can update project details"
  on public.groups for update
  to anon, authenticated
  using (true)
  with check (true);

create or replace function public.protect_group_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role' then
    new.status := new.document->>'status';
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status
       or new.document->>'status' is distinct from old.status then
      raise exception 'Project status can only be changed by the server.';
    end if;

    new.document := jsonb_set(
      new.document,
      '{approval}',
      coalesce(old.document->'approval', '{}'::jsonb),
      true
    );
    new.status := old.status;
    new.document := jsonb_set(new.document, '{status}', to_jsonb(old.status), true);
  elsif new.status <> 'pending-approval'
     or new.document->>'status' <> 'pending-approval' then
    raise exception 'New project applications must be pending approval.';
  end if;

  new.status := coalesce(new.document->>'status', new.status);
  new.document := jsonb_set(new.document, '{status}', to_jsonb(new.status), true);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists protect_group_approval on public.groups;
create trigger protect_group_approval
  before insert or update on public.groups
  for each row execute function public.protect_group_approval();

create index if not exists groups_created_at_idx on public.groups (created_at desc);

create table if not exists public.approval_rate_limits (
  client_hash text primary key,
  attempts integer not null,
  window_started_at timestamptz not null
);

alter table public.approval_rate_limits enable row level security;
revoke all on public.approval_rate_limits from anon, authenticated;

create or replace function public.check_approval_rate_limit(
  p_client_hash text,
  p_max_attempts integer default 5,
  p_window_seconds integer default 900
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_attempts integer;
begin
  insert into public.approval_rate_limits (client_hash, attempts, window_started_at)
  values (p_client_hash, 1, now())
  on conflict (client_hash) do update
  set attempts = case
        when approval_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
        else approval_rate_limits.attempts + 1
      end,
      window_started_at = case
        when approval_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
        else approval_rate_limits.window_started_at
      end
  returning attempts into current_attempts;

  return current_attempts <= p_max_attempts;
end;
$$;

revoke all on function public.check_approval_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_approval_rate_limit(text, integer, integer) to service_role;
