-- Rivalidades permanentes entre clubes o entre DTs, con efecto en los cruces pendientes.
begin;

create table if not exists public.rivalries (
  id uuid primary key default gen_random_uuid(),
  club_a_id uuid references public.clubs(id) on delete cascade,
  club_b_id uuid references public.clubs(id) on delete cascade,
  dt_a_id uuid references public.profiles(id) on delete cascade,
  dt_b_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (club_a_id, club_b_id),
  unique (dt_a_id, dt_b_id),
  check (
    (club_a_id is not null and club_b_id is not null and club_a_id < club_b_id and dt_a_id is null and dt_b_id is null)
    or (dt_a_id is not null and dt_b_id is not null and dt_a_id < dt_b_id and club_a_id is null and club_b_id is null)
  )
);
alter table public.rivalries enable row level security;
drop policy if exists admin_read_rivalries on public.rivalries;
create policy admin_read_rivalries on public.rivalries for select to authenticated using (public.is_admin());
revoke all on public.rivalries from public, anon, authenticated;
grant select on public.rivalries to authenticated;

-- Conservar los clásicos que el panel anterior marcó en las temporadas abiertas.
insert into public.rivalries (club_a_id, club_b_id)
select distinct least(m.home_club_id,m.away_club_id), greatest(m.home_club_id,m.away_club_id)
from public.matches m
join public.competitions c on c.id=m.competition_id
join public.seasons s on s.id=c.season_id
where m.is_derby and s.status in ('draft','active') and not s.historical
  and m.home_club_id<>m.away_club_id
  and not exists (select 1 from pg_trigger where tgrelid='public.matches'::regclass and tgname='sync_match_rivalry')
on conflict (club_a_id,club_b_id) do nothing;

create or replace function public.is_season_rivalry(p_season uuid,p_home uuid,p_away uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists (
    select 1 from public.rivalries where club_a_id=least(p_home,p_away) and club_b_id=greatest(p_home,p_away)
  ) or exists (
    select 1 from public.season_teams h
    join public.season_teams a on a.season_id=h.season_id and a.club_id=p_away and a.manager_id is not null
    join public.rivalries r on r.dt_a_id=least(h.manager_id,a.manager_id) and r.dt_b_id=greatest(h.manager_id,a.manager_id)
    where h.season_id=p_season and h.club_id=p_home and h.manager_id is not null
  )
$$;

create or replace function public.sync_match_rivalry()
returns trigger language plpgsql security definer set search_path=public as $$
declare season_id uuid;
begin
  if tg_op='UPDATE' and old.status='played' then
    new.is_derby:=old.is_derby;
    return new;
  end if;
  select s.id into season_id from public.competitions c join public.seasons s on s.id=c.season_id
  where c.id=new.competition_id and s.status in ('draft','active') and not s.historical;
  if found then
    new.is_derby:=public.is_season_rivalry(season_id,new.home_club_id,new.away_club_id);
  end if;
  return new;
end $$;

drop trigger if exists sync_match_rivalry on public.matches;
create trigger sync_match_rivalry
before insert or update of competition_id,home_club_id,away_club_id,status,is_derby on public.matches
for each row execute function public.sync_match_rivalry();

create or replace function public.refresh_pending_rivalries(p_season uuid default null)
returns void language sql security definer set search_path=public as $$
  update public.matches m set is_derby=candidates.is_derby
  from (
    select pending.id, public.is_season_rivalry(s.id,pending.home_club_id,pending.away_club_id) as is_derby
    from public.matches pending
    join public.competitions c on c.id=pending.competition_id
    join public.seasons s on s.id=c.season_id
    where pending.status='pending' and s.status in ('draft','active') and not s.historical
      and (p_season is null or s.id=p_season)
      and pending.is_derby is distinct from public.is_season_rivalry(s.id,pending.home_club_id,pending.away_club_id)
    -- Una carga de resultado en curso calcula el clásico al pasar a jugado.
    order by pending.id for update of pending skip locked
  ) candidates
  where m.id=candidates.id
$$;

create or replace function public.refresh_rivalries_after_assignment()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op='DELETE' then
    if old.manager_id is not null then perform public.refresh_pending_rivalries(old.season_id); end if;
    return null;
  end if;
  if tg_op='INSERT' then
    if new.manager_id is not null then perform public.refresh_pending_rivalries(new.season_id); end if;
  elsif new.manager_id is distinct from old.manager_id then
    perform public.refresh_pending_rivalries(new.season_id);
  end if;
  return null;
end $$;

drop trigger if exists refresh_rivalries_after_assignment on public.season_teams;
create trigger refresh_rivalries_after_assignment after insert or delete or update of manager_id on public.season_teams
for each row execute function public.refresh_rivalries_after_assignment();

create or replace function public.admin_save_rivalry(p_kind text,p_a uuid,p_b uuid)
returns uuid language plpgsql security definer set search_path=public as $$
declare a uuid; b uuid; rivalry_id uuid;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  if p_a is null or p_b is null or p_a=p_b then raise exception 'Elegí dos clubes o dos DTs distintos.'; end if;
  a:=least(p_a,p_b);
  b:=greatest(p_a,p_b);
  if p_kind='club' then
    if (select count(*) from public.clubs where id in (a,b) and not archived)<>2 then
      raise exception 'Elegí dos clubes disponibles.';
    end if;
    insert into public.rivalries(club_a_id,club_b_id) values(a,b)
    on conflict (club_a_id,club_b_id) do nothing returning id into rivalry_id;
  elsif p_kind='dt' then
    if (select count(*) from public.profiles where id in (a,b))<>2 then
      raise exception 'Elegí dos DTs registrados.';
    end if;
    insert into public.rivalries(dt_a_id,dt_b_id) values(a,b)
    on conflict (dt_a_id,dt_b_id) do nothing returning id into rivalry_id;
  else
    raise exception 'Tipo de rivalidad inválido.';
  end if;
  if rivalry_id is null then raise exception 'Esta rivalidad ya está registrada.'; end if;
  perform public.refresh_pending_rivalries();
  perform public.audit('save_rivalry','rivalries',rivalry_id::text,jsonb_build_object('kind',p_kind,'first',a,'second',b));
  return rivalry_id;
end $$;

create or replace function public.admin_remove_rivalry(p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare removed public.rivalries;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  delete from public.rivalries where id=p_id returning * into removed;
  if not found then raise exception 'La rivalidad ya no está registrada.'; end if;
  perform public.refresh_pending_rivalries();
  perform public.audit('remove_rivalry','rivalries',p_id::text,to_jsonb(removed));
end $$;

revoke all on function public.is_season_rivalry(uuid,uuid,uuid),public.sync_match_rivalry(),
  public.refresh_pending_rivalries(uuid),public.refresh_rivalries_after_assignment() from public, anon, authenticated;
revoke all on function public.admin_save_rivalry(text,uuid,uuid),public.admin_remove_rivalry(uuid) from public, anon;
grant execute on function public.admin_save_rivalry(text,uuid,uuid),public.admin_remove_rivalry(uuid) to authenticated;

select public.refresh_pending_rivalries();
notify pgrst,'reload schema';
commit;
