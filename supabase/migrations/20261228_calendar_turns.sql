begin;

alter table public.sim_turns add column if not exists leg int not null default 0,
  add column if not exists break_completed boolean not null default false;
alter table public.sim_turns drop constraint if exists sim_turns_kind_check,
  drop constraint if exists sim_turns_check, drop constraint if exists sim_turn_shape;
alter table public.sim_turns add constraint sim_turn_shape check (
  (kind='league' and competition_id is null and stage='league' and leg=0)
  or (kind='competition' and competition_id is not null and leg=0)
  or (kind='pause' and competition_id is null and stage='midseason' and round=1 and leg=0)
  or (kind='promotion' and competition_id is null and stage='promotion' and round=1 and leg in (1,2))
);
drop index if exists public.sim_turn_unique;
create unique index sim_turn_unique on public.sim_turns
 (season_id,kind,coalesce(competition_id,'00000000-0000-0000-0000-000000000000'::uuid),stage,round,leg);

-- Desdoblar la promoción anterior en calendarios editables, conservando su enlace e Ida programada.
do $$
declare old_turn record;
begin
 for old_turn in
  select t.* from public.sim_turns t join public.seasons s on s.id=t.season_id
  join public.competitions c on c.id=t.competition_id
  where t.kind='competition' and t.stage='promotion' and c.kind='promotion'
    and s.status<>'closed' and not s.historical
 loop
  if not exists(select 1 from public.sim_turns where season_id=old_turn.season_id and kind='promotion') then
   update public.sim_turns set sort_order=sort_order+1 where season_id=old_turn.season_id and sort_order>old_turn.sort_order;
   update public.sim_turns set kind='promotion',competition_id=null,leg=1,round=1 where id=old_turn.id;
   insert into public.sim_turns(season_id,sort_order,kind,stage,round,leg)
   values(old_turn.season_id,old_turn.sort_order+1,'promotion','promotion',1,2);
  end if;
 end loop;
end $$;

create or replace function public.sim_turn_data(p_season uuid) returns jsonb
language sql volatile security definer set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_order,x.id),'[]') from (
  select t.*,case t.kind when 'league' then 'Premier + Championship'
   when 'pause' then 'Mitad de temporada' when 'promotion' then 'UML Promociones' else c.name end competition_name,
   coalesce(m.items,'[]') matches,m.total,m.played,required.expected,
   case when t.kind='pause' then case when t.break_completed then 'completed' else 'pause' end
    when m.total>0 and m.played=m.total and m.total>=required.expected then 'completed'
    when m.total=0 then 'undefined' when m.played>0 then 'in_progress' else 'pending' end state
  from public.sim_turns t left join public.competitions c on c.id=t.competition_id
  left join lateral (
   select count(*)::int total,count(*) filter(where ma.status='played')::int played,
    jsonb_agg(to_jsonb(ma) order by co.sort_order,ma.leg,ma.id) items
   from public.matches ma join public.competitions co on co.id=ma.competition_id
   where co.season_id=t.season_id and ma.stage=t.stage and (
    (t.kind='league' and co.kind='league' and ma.round=t.round)
    or (t.kind='competition' and co.id=t.competition_id and (t.stage<>'group' or ma.round=t.round))
    or (t.kind='promotion' and co.kind='promotion' and ma.leg=t.leg)
   )
  ) m on true
  cross join lateral (
   select case when t.kind='pause' then 0 else greatest(1,case
    when t.kind='league' then (select coalesce(sum(n/2),0) from (
     select count(*)::int n from public.competition_teams ct join public.competitions co on co.id=ct.competition_id
     where co.season_id=t.season_id and co.kind='league' group by co.id
    ) league_sizes)
    when t.stage='group' and c.format->>'group_size'='3' then 6
    when t.stage='group' then (select count(*)::int/2 from public.competition_teams where competition_id=t.competition_id)
    when t.stage='qf' then 4 when t.stage='sf' then 2 when t.stage='final' then 1 else m.total
   end) end expected
  ) required
  where t.season_id=p_season
 ) x
$$;

create or replace function public.sim_notify(p_season uuid) returns void
language plpgsql security definer set search_path=public as $$
declare cur jsonb;prev uuid;u record;rev bigint;headline text;
begin
 select last_announced into prev from public.sim_calendar_state where season_id=p_season and published for update;
 if not found then return; end if;
 select value into cur from jsonb_array_elements(public.sim_turn_data(p_season)) where value->>'state'<>'completed' limit 1;
 if cur is null then update public.sim_calendar_state set last_announced=null where season_id=p_season;return;end if;
 if (cur->>'id')::uuid is not distinct from prev then return;end if;
 update public.sim_calendar_state set last_announced=(cur->>'id')::uuid,revision=revision+1 where season_id=p_season returning revision into rev;
 headline:=case cur->>'kind'
  when 'pause' then 'Mitad de temporada · Sin partidos'
  when 'promotion' then 'Turno de simulación: UML Promociones · '||(case cur->>'leg' when '1' then 'Ida' else 'Vuelta' end)
  else 'Turno de simulación: '||(cur->>'competition_name')||' · '||(cur->>'stage')||' '||(cur->>'round') end;
 for u in select distinct id from public.profiles where is_simulator or id in(select manager_id from public.season_teams where season_id=p_season) loop
  perform public.community_notice(u.id,p_season,'simulation',headline,'#/s/'||p_season||'/calendario','turn:'||(cur->>'id')||':'||rev);
 end loop;
end $$;

create or replace function public.sim_check_leg_order(p_season uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from public.sim_turns ida join public.sim_turns vuelta on vuelta.season_id=ida.season_id
  where ida.season_id=p_season and ida.kind='promotion' and vuelta.kind='promotion' and ida.leg=1 and vuelta.leg=2
    and (ida.sort_order>=vuelta.sort_order or ida.scheduled_at>=vuelta.scheduled_at)) then
  raise exception 'Programá la ida de Promociones antes de la vuelta.';
 end if;
end $$;

create or replace function public.sim_turn_save_v2(p_season uuid,p_kind text,p_competition uuid,p_stage text,p_round int,
 p_scheduled timestamptz,p_id uuid,p_before uuid,p_leg int,p_second timestamptz)
returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid; slot int; pair boolean:=false;
begin
 if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.';end if;
 perform pg_advisory_xact_lock(13300013);
 if not exists(select 1 from public.seasons where id=p_season and status<>'closed' and not historical) then raise exception 'Temporada no editable.';end if;
 if p_kind='league' then p_competition:=null;p_stage:='league';p_leg:=0;
 elsif p_kind='pause' then p_competition:=null;p_stage:='midseason';p_round:=1;p_leg:=0;
 elsif p_kind='promotion' then
  p_competition:=null;p_stage:='promotion';p_round:=1;
  if p_leg is null or p_leg not in (0,1,2) or (p_leg=0 and p_id is not null) then raise exception 'Elegí ida, vuelta o ambos turnos.';end if;
  pair:=p_leg=0;
  if pair then p_leg:=1;end if;
 elsif p_kind='competition' and exists(select 1 from public.competitions where id=p_competition and season_id=p_season
    and ((kind='cup' and p_stage in ('group','r64','r32','r16','qf','sf','final')) or (kind='supercup' and p_stage='final'))) then
  p_leg:=0;
  if p_stage<>'group' then p_round:=1;end if;
 else raise exception 'Seleccioná una competencia y una fase válidas.';end if;
 if p_round is null or p_round not between 1 and 100 then raise exception 'Fecha inválida.';end if;
 if p_id is not null then
  update public.sim_turns set kind=p_kind,competition_id=p_competition,stage=p_stage,round=p_round,leg=p_leg,
   scheduled_at=p_scheduled,break_completed=break_completed and kind='pause' and p_kind='pause'
   where id=p_id and season_id=p_season returning id into rid;
  if not found then raise exception 'Turno inexistente.';end if;
 else
  if p_before is null then
   select coalesce(max(sort_order),0)+1 into slot from public.sim_turns where season_id=p_season;
  else
   select sort_order into slot from public.sim_turns where id=p_before and season_id=p_season;
   if not found then raise exception 'El turno de referencia ya no está en el calendario.';end if;
   update public.sim_turns set sort_order=sort_order+(case when pair then 2 else 1 end)
    where season_id=p_season and sort_order>=slot;
  end if;
  insert into public.sim_turns(season_id,sort_order,kind,competition_id,stage,round,scheduled_at,leg)
   values(p_season,slot,p_kind,p_competition,p_stage,p_round,p_scheduled,p_leg) returning id into rid;
  if pair then
   insert into public.sim_turns(season_id,sort_order,kind,stage,round,scheduled_at,leg)
    values(p_season,slot+1,'promotion','promotion',1,p_second,2);
  end if;
 end if;
 perform public.sim_check_leg_order(p_season);
 perform public.sim_notify(p_season);
 return rid;
exception when unique_violation then
 raise exception 'Ese turno ya está en el calendario.';
end $$;

create or replace function public.sim_turn_save(p_season uuid,p_kind text,p_competition uuid,p_stage text,p_round int,
 p_scheduled timestamptz default null,p_id uuid default null) returns uuid
language sql security definer set search_path=public as $$
 select public.sim_turn_save_v2(p_season,case when p_kind='competition' and p_stage='promotion'
    and exists(select 1 from public.competitions where id=p_competition and season_id=p_season and kind='promotion') then 'promotion' else p_kind end,
   p_competition,p_stage,p_round,p_scheduled,p_id,null,1,null)
$$;

create or replace function public.sim_turn_action(p_id uuid,p_action text) returns void
language plpgsql security definer set search_path=public as $$
declare t public.sim_turns;other public.sim_turns;current_turn text;
begin
 if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.';end if;
 perform pg_advisory_xact_lock(13300013);
 select * into t from public.sim_turns where id=p_id for update;
 if not found or not exists(select 1 from public.seasons where id=t.season_id and status<>'closed' and not historical) then raise exception 'Turno no editable.';end if;
 if p_action='delete' then delete from public.sim_turns where id=t.id;
 elsif p_action='complete_pause' then
  select value->>'id' into current_turn from jsonb_array_elements(public.sim_turn_data(t.season_id)) where value->>'state'<>'completed' limit 1;
  if t.kind<>'pause' or current_turn is distinct from t.id::text then raise exception 'Solo podés cerrar la pausa cuando sea el turno actual.';end if;
  update public.sim_turns set break_completed=true where id=t.id;
 elsif p_action in ('up','down') then
  select * into other from public.sim_turns where season_id=t.season_id and (case when p_action='up' then sort_order<t.sort_order else sort_order>t.sort_order end)
    order by (case when p_action='up' then -sort_order else sort_order end),id limit 1 for update;
  if found then update public.sim_turns set sort_order=case when id=t.id then other.sort_order else t.sort_order end where id in(t.id,other.id);end if;
 else raise exception 'Acción desconocida.';end if;
 perform public.sim_check_leg_order(t.season_id);
 perform public.sim_notify(t.season_id);
end $$;

revoke all on function public.sim_check_leg_order(uuid) from public,anon,authenticated;
revoke all on function public.sim_turn_save_v2(uuid,text,uuid,text,int,timestamptz,uuid,uuid,int,timestamptz) from public,anon;
grant execute on function public.sim_turn_save_v2(uuid,text,uuid,text,int,timestamptz,uuid,uuid,int,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
