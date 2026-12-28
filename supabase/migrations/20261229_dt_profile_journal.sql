begin;

create table if not exists public.dt_private_notes (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  season_id uuid not null references public.seasons(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 65),
  body text not null check (char_length(btrim(body)) between 1 and 450),
  created_at timestamptz not null default now()
);

create index if not exists dt_private_notes_author_season_idx
  on public.dt_private_notes (author_id, season_id, created_at desc);

alter table public.dt_private_notes enable row level security;
revoke all on public.dt_private_notes from public, anon, authenticated;
grant select on public.dt_private_notes to authenticated;
grant insert (season_id, title, body) on public.dt_private_notes to authenticated;
drop policy if exists dt_private_notes_read_own on public.dt_private_notes;
create policy dt_private_notes_read_own on public.dt_private_notes for select to authenticated
  using (author_id = (select auth.uid()));
drop policy if exists dt_private_notes_insert_own on public.dt_private_notes;
create policy dt_private_notes_insert_own on public.dt_private_notes for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (
    select 1 from public.season_teams st
    where st.season_id = dt_private_notes.season_id and st.manager_id = (select auth.uid())
  ));

create index if not exists audit_log_dt_assignments_idx
  on public.audit_log (target_id, created_at, id)
  where target_table = 'season_teams'
    and (action = 'insert' or (action = 'update'
      and details->'before'->>'manager_id' is distinct from details->'after'->>'manager_id'));

-- El perfil publica únicamente asignaciones deportivas y resultados, sin exponer la auditoría ni las notas.
create or replace function public.uml_dt_profile(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with changes as materialized (
    select st.id, a.id as audit_id, a.created_at,
      case when a.action = 'insert' then a.details->>'manager_id' else a.details->'after'->>'manager_id' end as manager,
      a.details->'before'->>'manager_id' as previous, a.action
    from public.audit_log a
    join public.season_teams st on st.id::text = a.target_id
    where a.target_table = 'season_teams'
      and (a.action = 'insert' or (a.action = 'update'
        and a.details->'before'->>'manager_id' is distinct from a.details->'after'->>'manager_id'))
  ), relevant as (
    select id from public.season_teams where manager_id = p_user
    union
    select id from changes where manager = p_user::text or previous = p_user::text
  ), timeline as (
    select c.id, c.manager, c.created_at as since,
      lead(c.created_at, 1, 'infinity'::timestamptz) over (partition by c.id order by c.created_at, c.audit_id) as until
    from changes c join relevant using (id)
    union all
    select first_change.id,
      case when first_change.action = 'update' then first_change.previous end,
      '-infinity'::timestamptz, first_change.created_at
    from (select distinct on (id) * from changes order by id, created_at, audit_id) first_change
    join relevant using (id)
    union all
    select st.id, st.manager_id::text, '-infinity'::timestamptz, 'infinity'::timestamptz
    from relevant r join public.season_teams st on st.id = r.id
    where not exists (select 1 from changes c where c.id = st.id)
  ), assignments as (
    select st.*, s.name as season_name, s.created_at as season_created, s.status as season_status,
      c.name as club_name, c.crest_url, c.color, st.manager_id = p_user as current_manager
    from relevant r join public.season_teams st on st.id = r.id
    join public.seasons s on s.id = st.season_id
    join public.clubs c on c.id = st.club_id
    where exists (select 1 from timeline t where t.id = st.id and t.manager = p_user::text)
  ), directed as (
    select m.id, m.played_at, m.home_club_id, m.away_club_id, m.home_goals, m.away_goals, m.home_pens, m.away_pens,
      a.id as assignment_id, a.season_id, a.club_id, co.id as competition_id, co.name as competition_name
    from assignments a join public.competitions co on co.season_id = a.season_id
    join public.matches m on m.competition_id = co.id and a.club_id in (m.home_club_id, m.away_club_id)
    where m.status = 'played' and m.home_goals is not null and m.away_goals is not null
      and exists (select 1 from timeline t where t.id = a.id and t.manager = p_user::text
        and m.played_at >= t.since and m.played_at < t.until)
  ), simulated as (
    select co.season_id, s.name as season_name, s.created_at as season_created, co.id as competition_id, co.name, count(*)::int as total
    from public.matches m join public.competitions co on co.id = m.competition_id
    join public.seasons s on s.id = co.season_id
    where m.status = 'played' and m.simulator_id = p_user
    group by co.season_id, s.name, s.created_at, co.id, co.name
  ), honours as (
    select a.id as assignment_id, a.club_id, a.season_id, co.id as competition_id, co.name, co.logo_url, co.kind,
      case when co.kind = 'promotion' then 'promotion' else 'title' end as award
    from assignments a join public.competitions co on co.season_id = a.season_id
    where co.status = 'finished' and co.format->>'cancelled' is distinct from 'true'
      and (case when co.kind = 'promotion'
        then a.tier = 2 and (co.format->'winners' ? a.club_id::text or co.champion_club_id = a.club_id and not (co.format ? 'winners'))
        else co.champion_club_id = a.club_id end)
      and exists (
        select 1 from timeline t where t.id = a.id and t.manager = p_user::text
          and (select max(m.played_at) from public.matches m where m.competition_id = co.id and m.status = 'played'
            and (co.kind <> 'promotion' or a.club_id in (m.home_club_id,m.away_club_id))) <@ tstzrange(t.since,t.until,'[)')
      )
    union all
    select a.id, a.club_id, a.season_id, co.id, co.name, co.logo_url, co.kind, 'promotion'
    from assignments a join public.competitions co on co.season_id = a.season_id and co.kind = 'league' and co.tier = 2
    join lateral public.standings(co.id) ranked on ranked.club_id = a.club_id
    where co.status = 'finished' and co.format->>'cancelled' is distinct from 'true'
      and ranked.pos <= co.promote_direct
      and exists (
        select 1 from timeline t where t.id = a.id and t.manager = p_user::text
          and (select max(m.played_at) from public.matches m where m.competition_id = co.id and m.status = 'played')
            <@ tstzrange(t.since,t.until,'[)')
      )
  )
  select jsonb_build_object(
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'season_id', a.season_id, 'club_id', a.club_id, 'tier', a.tier,
      'season_name', a.season_name, 'season_created', a.season_created, 'season_status', a.season_status,
      'club_name', a.club_name, 'crest_url', a.crest_url, 'color', a.color, 'current_manager', a.current_manager)
      order by a.season_created desc, a.club_name) from assignments a), '[]'::jsonb),
    'directed', coalesce((select jsonb_agg(to_jsonb(d) order by d.played_at desc, d.id) from directed d), '[]'::jsonb),
    'simulated', coalesce((select jsonb_agg(to_jsonb(s) order by s.season_created desc, s.name) from simulated s), '[]'::jsonb),
    'honours', coalesce((select jsonb_agg(jsonb_build_object('assignment_id', h.assignment_id, 'competition_id', h.competition_id,
      'name', h.name, 'logo_url', h.logo_url, 'kind', h.kind, 'award', h.award)
      order by a.season_created desc, h.award desc, h.name) from honours h join assignments a on a.id = h.assignment_id), '[]'::jsonb)
  )
$$;
revoke all on function public.uml_dt_profile(uuid) from public;
grant execute on function public.uml_dt_profile(uuid) to anon, authenticated;

commit;
