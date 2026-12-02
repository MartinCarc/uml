-- Solicitudes de acceso. Instalar y activar el hook antes de abrir el registro nuevo.
begin;

create schema if not exists uml_access_private;
revoke all on schema uml_access_private from public, anon, authenticated;

create table if not exists uml_access_private.requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approving','approved','rejected')),
  requested_at timestamptz not null default now(),
  notified_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null
);
create index if not exists uml_access_requests_date on uml_access_private.requests (status, requested_at desc);

create table if not exists uml_access_private.signup_limits (
  bucket timestamptz not null,
  source text not null,
  attempts int not null default 1,
  primary key (bucket, source)
);
alter table uml_access_private.requests enable row level security;
alter table uml_access_private.signup_limits enable row level security;

create or replace function uml_access_private.capture_new_request()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into uml_access_private.requests(user_id) values (new.id);
  return new;
end;
$$;
revoke all on function uml_access_private.capture_new_request() from public, anon, authenticated;
drop trigger if exists uml_access_capture_new_request on auth.users;
create trigger uml_access_capture_new_request after insert on auth.users
  for each row execute function uml_access_private.capture_new_request();

create or replace function public.uml_access_token_hook(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare request_status text;
begin
  select status into request_status from uml_access_private.requests where user_id = (event->>'user_id')::uuid;
  if request_status is not null and request_status <> 'approved' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message',
      case when request_status = 'rejected' then 'Tu solicitud de acceso no fue aprobada.'
           else 'Tu solicitud está pendiente de aprobación.' end));
  end if;
  return event;
end;
$$;
revoke all on function public.uml_access_token_hook(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.uml_access_token_hook(jsonb) to supabase_auth_admin;

create or replace function public.uml_access_profile_visible(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from uml_access_private.requests where user_id = p_user and status <> 'approved');
$$;
revoke all on function public.uml_access_profile_visible(uuid) from public;
grant execute on function public.uml_access_profile_visible(uuid) to anon, authenticated;
drop policy if exists "UML profiles require access approval" on public.profiles;
create policy "UML profiles require access approval" on public.profiles as restrictive
  for select to anon, authenticated using (public.uml_access_profile_visible(id));

create or replace function public.uml_access_list()
returns table (user_id uuid, username text, email text, status text, requested_at timestamptz, notified_at timestamptz, reviewed_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() or not public.uml_access_profile_visible(auth.uid()) then
    raise exception 'Solo administradores.' using errcode = '42501';
  end if;
  return query select r.user_id, p.username, u.email::text, r.status, r.requested_at, r.notified_at, r.reviewed_at
    from uml_access_private.requests r join auth.users u on u.id = r.user_id join public.profiles p on p.id = r.user_id
    order by (r.status not in ('pending','approving')), r.requested_at desc limit 100;
end;
$$;
revoke all on function public.uml_access_list() from public, anon;
grant execute on function public.uml_access_list() to authenticated;

create or replace function public.uml_access_attempt(p_source text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  period timestamptz := date_trunc('hour', now());
  source_count int;
  total_count int;
begin
  if p_source is null or p_source !~ '^[a-f0-9]{64}$' then return false; end if;
  delete from uml_access_private.signup_limits where bucket < period - interval '2 days';
  insert into uml_access_private.signup_limits(bucket,source) values (period,p_source)
    on conflict (bucket,source) do update set attempts = uml_access_private.signup_limits.attempts + 1
    returning attempts into source_count;
  if source_count > 8 then return false; end if;
  insert into uml_access_private.signup_limits(bucket,source) values (period,'all')
    on conflict (bucket,source) do update set attempts = uml_access_private.signup_limits.attempts + 1
    returning attempts into total_count;
  return total_count <= 60;
end;
$$;

create or replace function public.uml_access_notice(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',r.user_id,'username',p.username,'email',u.email,'notified_at',r.notified_at,'status',r.status)
  from uml_access_private.requests r join auth.users u on u.id = r.user_id join public.profiles p on p.id = r.user_id
  where r.user_id = p_user;
$$;

create or replace function public.uml_access_notice_sent(p_user uuid)
returns void language sql security definer set search_path = '' as $$
  update uml_access_private.requests set notified_at = coalesce(notified_at,now()) where user_id = p_user;
$$;

create or replace function public.uml_access_review(p_actor uuid, p_user uuid, p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare request_status text;
begin
  if not exists (select 1 from public.profiles where id = p_actor and is_admin)
     or not public.uml_access_profile_visible(p_actor) then
    raise exception 'Solo administradores.' using errcode = '42501';
  end if;
  select status into request_status from uml_access_private.requests where user_id = p_user for update;
  if not found then raise exception 'Solicitud inexistente.' using errcode = 'P0002'; end if;

  if p_action = 'approve' and request_status = 'pending' then
    update uml_access_private.requests set status = 'approving', reviewed_by = p_actor where user_id = p_user;
  elsif p_action = 'complete' and request_status = 'approving' then
    if not exists (select 1 from auth.users where id = p_user and email_confirmed_at is not null) then
      raise exception 'La cuenta todavía no está lista para habilitarse.' using errcode = '55000';
    end if;
    update public.profiles p set
      first_name = nullif(left(trim(u.raw_user_meta_data->>'first_name'),60),''),
      last_name = nullif(left(trim(u.raw_user_meta_data->>'last_name'),60),'')
    from auth.users u where u.id = p_user and p.id = u.id;
    update uml_access_private.requests set status = 'approved', reviewed_by = p_actor, reviewed_at = now() where user_id = p_user;
  elsif p_action = 'reject' and request_status = 'pending' then
    update uml_access_private.requests set status = 'rejected', reviewed_by = p_actor, reviewed_at = now() where user_id = p_user;
  elsif (p_action = 'approve' and request_status in ('approving','approved'))
     or (p_action = 'complete' and request_status = 'approved')
     or (p_action = 'reject' and request_status = 'rejected')
     or (p_action = 'notify' and request_status in ('pending','approving')) then
    null;
  else
    raise exception 'La solicitud cambió de estado. Volvé a cargar el panel.' using errcode = '55000';
  end if;
  return public.uml_access_notice(p_user);
end;
$$;

revoke all on function public.uml_access_attempt(text), public.uml_access_notice(uuid),
  public.uml_access_notice_sent(uuid), public.uml_access_review(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.uml_access_attempt(text), public.uml_access_notice(uuid),
  public.uml_access_notice_sent(uuid), public.uml_access_review(uuid,uuid,text) to service_role;

notify pgrst, 'reload schema';
commit;
