begin;

create table if not exists public.auction_suggestions (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null,
  club_id uuid not null,
  pes_id bigint not null,
  player_name text not null,
  requested_at timestamptz not null default now(),
  dismissed_at timestamptz,
  foreign key (season_id, club_id) references public.season_teams(season_id, club_id) on delete cascade,
  unique (season_id, club_id, pes_id)
);

alter table public.auction_suggestions enable row level security;
revoke all on public.auction_suggestions from public, anon, authenticated;

create or replace function public.auction_candidate_unavailability(p_pes_id bigint, p_name text)
returns text language sql stable set search_path=public as $$
  select case
    when exists(select 1 from public.auctions where pes_id=p_pes_id and status='open') then 'Ya tiene subasta'
    when exists(
      select 1 from public.players p where p.option_file_id=p_pes_id and not p.archived
        and (p.club_id is not null or p.retired or p.pending_club_id is not null or p.loan_from_club_id is not null
          or exists(select 1 from public.transfer_queue q where q.player_id=p.id and q.status='pending')
          or exists(select 1 from public.offers o where o.status in ('pending','accepted') and (p.id=any(o.players_ask) or p.id=any(o.players_give))))
    ) then 'Ya pertenece a UML o tiene una operación pendiente'
    when exists(
      select 1 from public.players p where not p.archived and p.option_file_id is null
        and public.of_normalize(p.name)=public.of_normalize(p_name)
    ) then 'Vincular primero al jugador manual'
  end
$$;

create or replace function public.auction_search_players(p_search text, p_team text, p_page int)
returns jsonb language sql stable set search_path=public as $$
  with current_of as (select id from public.option_file_versions where status='active')
  select jsonb_build_object('version_id',(select id from current_of),'players',coalesce((
    select jsonb_agg(to_jsonb(x) order by x.name,x.pes_id) from (
      select e.pes_id,e.name,e.edit_team,e.position,e.overall,
        public.auction_candidate_unavailability(e.pes_id,e.name) unavailable
      from public.option_file_entries e join current_of v on v.id=e.version_id
      where (p_team='' or e.edit_team=p_team)
        and (p_search='' or strpos(e.search_name,public.of_normalize(p_search))>0 or e.pes_id::text=p_search)
      order by e.name,e.pes_id limit 20 offset greatest(0,least(p_page,1500))*20
    ) x
  ),'[]'::jsonb))
$$;

create or replace function public.auction_candidates(p_search text default '', p_team text default '', p_page int default 0)
returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  return public.auction_search_players(p_search,p_team,p_page);
end $$;

create or replace function public.auction_suggestion_candidates(p_season uuid, p_search text, p_team text, p_page int)
returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  if not exists(select 1 from public.season_teams where season_id=p_season and manager_id=auth.uid()) then
    raise exception 'Solo un DT asignado puede sugerir jugadores.';
  end if;
  perform public.community_active(p_season);
  return public.auction_search_players(p_search,p_team,p_page);
end $$;

create or replace function public.auction_suggest(p_season uuid, p_club uuid, p_pes_id bigint)
returns boolean language plpgsql security definer set search_path=public as $$
declare entry public.option_file_entries; suggestion uuid; unavailable text;
begin
  perform pg_advisory_xact_lock(13300013);
  perform public.community_active(p_season);
  perform 1 from public.season_teams where season_id=p_season and club_id=p_club and manager_id=auth.uid() for share;
  if not found then raise exception 'Solo el DT asignado puede sugerir jugadores para su club.'; end if;

  if exists(select 1 from public.auction_suggestions where season_id=p_season and club_id=p_club and pes_id=p_pes_id) then
    return false;
  end if;
  select e.* into entry from public.option_file_entries e
  join public.option_file_versions v on v.id=e.version_id
  where v.status='active' and e.pes_id=p_pes_id;
  if not found then raise exception 'El jugador no está en el Option File vigente.'; end if;
  unavailable := public.auction_candidate_unavailability(entry.pes_id,entry.name);
  if unavailable is not null then raise exception '%',unavailable; end if;

  insert into public.auction_suggestions(season_id,club_id,pes_id,player_name)
  values(p_season,p_club,p_pes_id,entry.name) returning id into suggestion;
  perform public.community_notice(p.id,p_season,'auction_suggestion','Jugador sugerido para subasta · '||entry.name,
    '#/s/'||p_season||'/subastas/pedidos','auction_suggestion:'||suggestion)
    from public.profiles p where p.is_admin;
  return true;
end $$;

create or replace function public.auction_suggestion_list(p_season uuid)
returns jsonb language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.status='pending' desc,x.requested_at desc,x.id),'[]'::jsonb)
  from (
    select r.id,r.club_id,c.name club_name,r.pes_id,coalesce(e.name,r.player_name) player_name,r.requested_at,
      a.id auction_id,
      case when a.id is not null then 'published' when r.dismissed_at is not null then 'dismissed' else 'pending' end status,
      case when e.pes_id is null then 'Ya no está en el Option File vigente'
        else public.auction_candidate_unavailability(e.pes_id,e.name) end unavailable
    from public.auction_suggestions r
    join public.season_teams t on t.season_id=r.season_id and t.club_id=r.club_id
    join public.clubs c on c.id=r.club_id
    left join public.option_file_entries e on e.pes_id=r.pes_id
      and e.version_id=(select id from public.option_file_versions where status='active')
    left join lateral (
      select a.id from public.auctions a where a.season_id=r.season_id and a.pes_id=r.pes_id
        and a.status<>'cancelled' and a.created_at>=r.requested_at
      order by a.created_at desc,a.id limit 1
    ) a on true
    where r.season_id=p_season and auth.uid() is not null
      and (t.manager_id=auth.uid() or coalesce(public.is_admin(),false))
  ) x
$$;

create or replace function public.auction_suggestion_dismiss(p_season uuid, p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  perform pg_advisory_xact_lock(13300013);
  perform public.community_active(p_season);
  update public.auction_suggestions set dismissed_at=coalesce(dismissed_at,now())
  where id=p_id and season_id=p_season;
  if not found then raise exception 'El pedido no pertenece a esta temporada.'; end if;
end $$;

revoke execute on function public.auction_candidate_unavailability(bigint,text),
  public.auction_search_players(text,text,int) from public, anon, authenticated;
revoke execute on function public.auction_suggestion_candidates(uuid,text,text,int),
  public.auction_suggest(uuid,uuid,bigint),public.auction_suggestion_list(uuid),
  public.auction_suggestion_dismiss(uuid,uuid) from public, anon;
grant execute on function public.auction_suggestion_candidates(uuid,text,text,int),
  public.auction_suggest(uuid,uuid,bigint),public.auction_suggestion_list(uuid),
  public.auction_suggestion_dismiss(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
