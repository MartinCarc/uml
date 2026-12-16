-- Estadios, premios de temporada y crédito de UML Bank.
begin;

alter table public.matches
  add column if not exists neutral_stadium text,
  add column if not exists neutral_capacity integer;

create or replace function public.set_neutral_venue(p_competition uuid, p_stage text, p_name text, p_capacity integer)
returns void language plpgsql security definer set search_path=public as $$
declare c public.competitions;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  select * into c from public.competitions where id=p_competition for update;
  if not found or c.kind not in ('cup','supercup') or p_stage is null or p_stage not in ('qf','sf','final')
     or (c.kind='supercup' and p_stage<>'final') then raise exception 'Fase inválida.'; end if;
  if c.status='finished' or not exists(select 1 from public.seasons where id=c.season_id and status<>'closed' and not historical)
     or exists(select 1 from public.matches where competition_id=c.id and stage=p_stage) then
    raise exception 'El estadio queda fijo cuando se genera la fase.';
  end if;
  if coalesce(length(btrim(p_name)),0) not between 1 and 120 or p_capacity is null or p_capacity not between 1 and 1000000 then
    raise exception 'Ingresá nombre y una capacidad entre 1 y 1.000.000.';
  end if;
  update public.competitions
  set format=coalesce(format,'{}') || jsonb_build_object('neutral_venues',
       coalesce(format->'neutral_venues','{}') || jsonb_build_object(p_stage,jsonb_build_object('name',btrim(p_name),'capacity',p_capacity)))
  where id=c.id;
end $$;

create or replace function public.apply_neutral_venue()
returns trigger language plpgsql security definer set search_path=public as $$
declare c public.competitions; venue jsonb;
begin
  if tg_op='UPDATE' then
    if (new.neutral_stadium,new.neutral_capacity) is distinct from (old.neutral_stadium,old.neutral_capacity)
      or (old.neutral_capacity is not null and not new.neutral) then
      raise exception 'El estadio de un partido generado queda fijo.';
    end if;
    return new;
  end if;
  select * into c from public.competitions where id=new.competition_id for share;
  if new.stage in ('qf','sf','final') and (c.kind='supercup' or (c.kind='cup' and c.format->>'groups'='true')) then
    venue:=c.format->'neutral_venues'->new.stage;
    if venue is null then raise exception 'Configurá el estadio neutral y su capacidad para esta fase antes de generarla.'; end if;
    new.neutral:=true;
    new.neutral_stadium:=venue->>'name';
    new.neutral_capacity:=(venue->>'capacity')::int;
  end if;
  return new;
end $$;
drop trigger if exists apply_neutral_venue on public.matches;
create trigger apply_neutral_venue before insert or update on public.matches for each row execute function public.apply_neutral_venue();

create or replace function public.setup_neutral_supercup(p_competition uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare c public.competitions; premier public.competitions; cup public.competitions; opponent uuid;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  select * into c from public.competitions where id=p_competition for update;
  if not found or c.kind<>'supercup' or c.status<>'draft' or c.format->>'cancelled'='true'
     or exists(select 1 from public.matches where competition_id=c.id) then raise exception 'La Supercup ya fue generada o no está disponible.'; end if;
  select * into premier from public.competitions where season_id=c.season_id and kind='league' and tier=1 and status='finished';
  select * into cup from public.competitions where season_id=c.season_id and kind='cup' and status='finished' and coalesce(format->>'cancelled','false')='false';
  opponent:=case when premier.champion_club_id=cup.champion_club_id then premier.runnerup_club_id else cup.champion_club_id end;
  if premier.champion_club_id is null or opponent is null or opponent=premier.champion_club_id then
    raise exception 'Primero definí a los campeones de Premier y UML Cup.';
  end if;
  update public.competitions set format=format||'{"legs":1,"extra_time":true,"penalties":true,"neutral_knockout":true}' where id=c.id;
  delete from public.competition_teams where competition_id=c.id;
  insert into public.competition_teams(competition_id,club_id,seed) values(c.id,premier.champion_club_id,1),(c.id,opponent,2);
  return public.generate_cup_round(c.id);
end $$;

revoke all on function public.apply_neutral_venue() from public,anon,authenticated;
revoke all on function public.set_neutral_venue(uuid,text,text,integer),public.setup_neutral_supercup(uuid) from public,anon;
grant execute on function public.set_neutral_venue(uuid,text,text,integer),public.setup_neutral_supercup(uuid) to authenticated;

create or replace function public.generate_cup_round(p_competition uuid) returns int
language plpgsql security definer set search_path=public as $$
declare c public.competitions; ids uuid[]; n int; last_round int; result int; a uuid; b uuid;
        group_matches int; firsts uuid[]; seconds uuid[]; first_groups text[]; second_groups text[];
begin
 if not public.is_admin() then raise exception 'Solo administradores.'; end if;
 select * into c from public.competitions where id=p_competition for update;
 if not found then raise exception 'Competencia inexistente.'; end if;
 if c.status='finished' or coalesce((c.format->>'cancelled')::boolean,false) then raise exception 'La competencia está cerrada.'; end if;
 if exists(select 1 from public.seasons where id=c.season_id and (status='closed' or historical)) then raise exception 'La temporada está cerrada.'; end if;
 if coalesce((c.format->>'groups')::boolean,false) and c.kind='cup' then
  if not exists(select 1 from public.matches where competition_id=c.id) then return public.generate_cup_groups(c.id); end if;
  if not exists(select 1 from public.matches where competition_id=c.id and stage<>'group') then
   group_matches:=case when c.format->>'group_size'='3' then 18 else 24 end;
   if (select count(*) from public.matches where competition_id=c.id and stage='group')<>group_matches
     or exists(select 1 from public.matches where competition_id=c.id and stage='group' and status<>'played') then
    raise exception 'Completá los % partidos de grupos antes de generar cuartos.',group_matches;
   end if;
   if group_matches=18 then
    select array_agg(club_id order by rank) filter(where pos=1),
           array_agg(group_name order by rank) filter(where pos=1),
           array_agg(club_id order by rank) filter(where pos=2),
           array_agg(group_name order by rank) filter(where pos=2)
      into firsts,first_groups,seconds,second_groups
    from public.cup_group_qualification(c.id)
    where pos=1 or rank<=2;
    if cardinality(firsts) is distinct from 6 or cardinality(seconds) is distinct from 2 then
     raise exception 'Faltan clasificados en los grupos.';
    end if;
    -- Los dos mejores primeros enfrentan a los segundos. Intercambiar
    -- los segundos si el emparejamiento inicial repite un grupo.
    if first_groups[1]=second_groups[2] or first_groups[2]=second_groups[1] then
     seconds:=array[seconds[2],seconds[1]];
    end if;
    insert into public.matches(competition_id,round,stage,tie_id,home_club_id,away_club_id,neutral) values
     (c.id,4,'qf',gen_random_uuid(),firsts[1],seconds[2],true),
     (c.id,4,'qf',gen_random_uuid(),firsts[2],seconds[1],true),
     (c.id,4,'qf',gen_random_uuid(),firsts[3],firsts[6],true),
     (c.id,4,'qf',gen_random_uuid(),firsts[4],firsts[5],true);
   else
    for n in 1..4 loop
     select club_id into a from public.cup_group_table(c.id) where group_name=(array['A','C','B','D'])[n] and pos=1;
     select club_id into b from public.cup_group_table(c.id) where group_name=(array['B','D','A','C'])[n] and pos=2;
     if a is null or b is null then raise exception 'Faltan clasificados en los grupos.'; end if;
     insert into public.matches(competition_id,round,stage,tie_id,home_club_id,away_club_id,neutral)
     values(c.id,4,'qf',gen_random_uuid(),a,b,true);
    end loop;
   end if;
   return 4;
  end if;
 end if;
 select max(round) into last_round from public.matches where competition_id=c.id;
 if exists(select 1 from public.matches m where m.competition_id=c.id and m.round=last_round and m.tie_id is not null and public.tie_winner(m.tie_id) is null) then
  raise exception 'Completá los resultados y los penales de todas las llaves.';
 end if;
 result:=public.generate_knockout_round(c.id);
 if coalesce((c.format->>'neutral_knockout')::boolean,false) then
  update public.matches set neutral=true where competition_id=c.id and stage<>'group';
 end if;
 if result=0 and c.kind='cup' then
  select m.home_club_id,m.away_club_id into a,b from public.matches m where m.competition_id=c.id and stage='final' limit 1;
  update public.competitions set runnerup_club_id=case when champion_club_id=a then b else a end where id=c.id and champion_club_id is not null;
 end if;
 return result;
end $$;

create or replace function public.validate_uml_cup_match() returns trigger
language plpgsql security definer set search_path=public as $$
declare c public.competitions;
begin
 select * into c from public.competitions where id=new.competition_id;
 if (c.kind='cup' and coalesce((c.format->>'groups')::boolean,false)) or (c.kind='supercup' and new.neutral_capacity is not null) then
  new.neutral:=new.stage<>'group';
  if new.status='played' then
   if new.home_goals is null or new.away_goals is null then raise exception 'Completá el marcador.';end if;
   if new.stage<>'group' and new.home_goals<>new.away_goals and (new.home_pens is not null or new.away_pens is not null) then raise exception 'Solo se cargan penales si el resultado después del tiempo extra está empatado.';end if;
   if new.stage='group' and (new.home_pens is not null or new.away_pens is not null) then raise exception 'En los grupos no se juegan penales.'; end if;
   if new.stage<>'group' and new.home_goals=new.away_goals and
    (new.home_pens is null or new.away_pens is null or new.home_pens=new.away_pens or new.home_pens<0 or new.away_pens<0) then
    raise exception 'Si hay empate después del tiempo extra, cargá los penales para definir un ganador.';
   end if;
  end if;
  if tg_op='UPDATE' and old.status='played' and
     (new.home_goals,new.away_goals,new.home_pens,new.away_pens) is distinct from (old.home_goals,old.away_goals,old.home_pens,old.away_pens)
     and exists(select 1 from public.matches m where m.competition_id=c.id and m.round>old.round and m.stage<>'group') then
   raise exception 'Ya se generó una fase posterior. No se puede cambiar un resultado que define sus clasificados.';
  end if;
 end if;
 return new;
end $$;

create or replace function public.set_result(p_match uuid, p_home int, p_away int, p_events jsonb default '[]'::jsonb,
  p_mvp uuid default null, p_save uuid default null, p_discord text default null, p_home_pens int default null, p_away_pens int default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  m public.matches%rowtype; comp public.competitions%rowtype; cfg jsonb; e jsonb; i int := 0; was_played boolean;
  pid uuid; cid uuid; ev_type text; league_id uuid; v_pos int; nteams int; occ numeric; mult numeric; income numeric; stage_mult text; yc int;
  home_name text; away_name text;
begin
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Partido inexistente.'; end if;
  if not coalesce(public.is_admin() or (public.is_simulator() and m.simulator_id = auth.uid() and not m.locked), false) then
    raise exception 'No tenés permiso para cargar este partido.';
  end if;
  if p_home < 0 or p_away < 0 then raise exception 'Goles inválidos.'; end if;
  select * into comp from public.competitions where id = m.competition_id;
  cfg := public.season_cfg(comp.season_id);
  was_played := m.status = 'played';

  update public.matches set home_goals = p_home, away_goals = p_away, home_pens = p_home_pens, away_pens = p_away_pens,
    status = 'played', played_at = coalesce(played_at, now()), mvp_player_id = p_mvp, save_player_id = p_save, discord_url = p_discord
    where id = p_match;
  if not was_played then update public.matches set played_seq = nextval('public.matches_played_seq_seq') where id = p_match; end if;
  select * into m from public.matches where id = p_match;

  -- Eventos
  delete from public.match_events where match_id = p_match;
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    i := i + 1;
    insert into public.match_events (match_id, club_id, player_id, assist_player_id, type, seq)
    values (p_match, (e->>'club_id')::uuid, nullif(e->>'player_id','')::uuid, nullif(e->>'assist_player_id','')::uuid, e->>'type', i);
  end loop;

  -- Sanciones originadas en este partido (se regeneran)
  delete from public.sanctions where source_match_id = p_match and type <> 'manual';
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    pid := nullif(e->>'player_id','')::uuid; ev_type := e->>'type';
    if pid is null then continue; end if;
    if ev_type = 'red' then
      insert into public.sanctions (player_id, competition_id, season_id, type, matches_total, source_match_id, source_seq) values (pid, comp.id, comp.season_id, 'red', (cfg->>'sanction_red')::int, p_match, m.played_seq);
    elsif ev_type = 'second_yellow' then
      insert into public.sanctions (player_id, competition_id, season_id, type, matches_total, source_match_id, source_seq) values (pid, comp.id, comp.season_id, 'second_yellow', (cfg->>'sanction_second_yellow')::int, p_match, m.played_seq);
    elsif ev_type = 'injury_minor' then
      insert into public.sanctions (player_id, competition_id, season_id, type, matches_total, source_match_id, source_seq) values (pid, null, comp.season_id, 'injury_minor', (cfg->>'injury_minor')::int, p_match, m.played_seq);
    elsif ev_type = 'injury_major' then
      insert into public.sanctions (player_id, competition_id, season_id, type, matches_total, source_match_id, source_seq) values (pid, null, comp.season_id, 'injury_major', (cfg->>'injury_major')::int, p_match, m.played_seq);
    end if;
  end loop;
  -- Acumulación de amarillas en esta competencia (cada N amarillas, 1 partido). Se regenera para los jugadores del partido.
  for pid in select distinct player_id from public.match_events where match_id = p_match and type = 'yellow' and player_id is not null loop
    delete from public.sanctions s where s.player_id = pid and s.competition_id = comp.id and s.type = 'yellow_accum';
    yc := 0;
    for e in select jsonb_build_object('mid', ev.match_id, 'seq', mm.played_seq) from public.match_events ev join public.matches mm on mm.id = ev.match_id
             where ev.player_id = pid and ev.type = 'yellow' and mm.competition_id = comp.id and mm.status = 'played' order by mm.played_seq loop
      yc := yc + 1;
      if yc % (cfg->>'sanction_yellows_per_ban')::int = 0 then
        insert into public.sanctions (player_id, competition_id, season_id, type, matches_total, source_match_id, source_seq)
        values (pid, comp.id, comp.season_id, 'yellow_accum', (cfg->>'sanction_yellow_ban')::int, (e->>'mid')::uuid, (e->>'seq')::bigint);
      end if;
    end loop;
  end loop;

  -- Entradas (solo la primera vez que se carga; en una corrección se recalcula)
  -- Retirar la acreditación anterior antes de reemplazar el asiento.
  -- La fila del partido ya está bloqueada: dos correcciones no se pisan.
  update public.season_teams st set budget = st.budget - previous.amount
  from (
    select season_id, club_id, sum(amount) as amount from public.transactions
    where ref_id = p_match and kind = 'tickets' and club_id is not null
    group by season_id, club_id
  ) previous
  where st.season_id = previous.season_id and st.club_id = previous.club_id;
  delete from public.transactions where ref_id = p_match and kind = 'tickets';
  select name into home_name from public.clubs where id = m.home_club_id;
  select name into away_name from public.clubs where id = m.away_club_id;
  stage_mult := case
    when m.stage = 'final' or comp.kind = 'supercup' then 'final'
    when m.stage = 'sf' then 'cup_sf' when m.stage = 'qf' then 'cup_qf'
    when m.stage = 'promotion' then 'promotion'
    when m.is_derby then 'derby'
    when comp.kind = 'league' then 'league' else 'cup_early' end;
  mult := (cfg->'multipliers'->>stage_mult)::numeric;
  for cid in select unnest(case when m.neutral or stage_mult = 'final' then array[m.home_club_id, m.away_club_id] else array[m.home_club_id] end) loop
    if stage_mult = 'final' then occ := 1.0;
    else
      league_id := public.club_league(cid, comp.season_id);
      select s.pos into v_pos from public.standings(league_id) s where s.club_id = cid;
      select count(*) into nteams from public.competition_teams where competition_id = league_id;
      occ := case
        when v_pos is null then (cfg->'occupancy'->>'upper_half')::numeric
        when v_pos <= 4 then (cfg->'occupancy'->>'top4')::numeric
        when v_pos <= 8 then (cfg->'occupancy'->>'top8')::numeric
        when v_pos > nteams - (cfg->>'relegation_zone')::int then (cfg->'occupancy'->>'relegation')::numeric
        when v_pos <= ceil(nteams / 2.0) then (cfg->'occupancy'->>'upper_half')::numeric
        else (cfg->'occupancy'->>'lower_half')::numeric end;
    end if;
    if m.neutral then
      if coalesce(coalesce(m.neutral_capacity,(comp.format->>'neutral_capacity')::int),0)<=0 then raise exception 'Falta la capacidad del estadio neutral.';end if;
      income:=round(coalesce(m.neutral_capacity,(comp.format->>'neutral_capacity')::int)*(cfg->>'ticket_price')::numeric*mult)/2;
      perform public.money_move(comp.season_id,cid,income,'tickets',
        format('Entradas · %s vs %s · estadio neutral %s espectadores × %s × %s · 50 %%',home_name,away_name,coalesce(m.neutral_capacity::text,comp.format->>'neutral_capacity'),cfg->>'ticket_price',mult),p_match);
    else
    select round(stadium_capacity * (cfg->>'ticket_price')::numeric * occ * mult) into income from public.clubs where id = cid;
    perform public.money_move(comp.season_id, cid, income, 'tickets',
      format('Entradas · %s vs %s · %s × %s × %s%% × %s', home_name, away_name, (select stadium_capacity from public.clubs where id = cid), cfg->>'ticket_price', round(occ*100), mult), p_match);
    end if;
  end loop;

  perform public.audit('set_result', 'matches', p_match::text, jsonb_build_object('home', p_home, 'away', p_away, 'events', p_events));
end $$;

create table if not exists public.season_prize_batches (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons(id),
  competition_id uuid unique references public.competitions(id),
  label text not null,
  awards jsonb not null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create unique index if not exists season_prize_individual on public.season_prize_batches(season_id) where competition_id is null;
alter table public.season_prize_batches enable row level security;
revoke all on public.season_prize_batches from anon,authenticated;

-- Preserve the ledger and record the adjustment to the agreed opening capital once.
do $$
declare current_balance numeric;
begin
  select (value->>'balance')::numeric into strict current_balance from public.settings where key='bank' for update;
  if not exists(select 1 from public.transactions where kind='bank_capital' and ref_id='4e6cbfa8-21c2-41f8-9f00-e4423dee8855') then
    perform public.money_move(null,null,greatest(0,3200000000-current_balance),'bank_capital',
      'Capital UML Bank · premios y préstamos','4e6cbfa8-21c2-41f8-9f00-e4423dee8855');
  end if;
end $$;

create or replace function public.season_prize_config(p_season uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 select '{"premier1":120000000,"premier2":100000000,"premier3":85000000,"premier4":75000000,"premier5":65000000,"premier6":55000000,"premier7":45000000,"premier8":35000000,"premier9":25000000,
          "championship1":65000000,"championship2":55000000,"championship3":48000000,"championship4":42000000,"championship5":36000000,"championship6":30000000,"championship7":25000000,"championship8":20000000,"championship9":15000000,
          "cup1":80000000,"cup2":55000000,"cup_sf":40000000,"cup_qf":20000000,"cup_group":5000000,
          "supercup1":30000000,"supercup2":15000000,"golden_ball":15000000}'::jsonb
        || coalesce(config->'prizes','{}') from public.seasons where id=p_season
$$;

create or replace function public.validate_season_prizes()
returns trigger language plpgsql security definer set search_path=public as $$
declare field record;
begin
  if new.config->'prizes' is null then return new; end if;
  if jsonb_typeof(new.config->'prizes')<>'object' then raise exception 'Configuración de premios inválida.'; end if;
  for field in select * from jsonb_each(new.config->'prizes') loop
    if field.key !~ '^(premier[1-9]|championship[1-9]|cup(1|2|_sf|_qf|_group)|supercup[12]|golden_ball)$'
       or jsonb_typeof(field.value)<>'number' then raise exception 'Premio inválido.'; end if;
    if (field.value::text)::numeric not between 0 and 1000000000000
       or trunc((field.value::text)::numeric)<>(field.value::text)::numeric then raise exception 'Los premios deben ser montos enteros entre 0 y 1 billón.'; end if;
  end loop;
  return new;
end $$;
drop trigger if exists validate_season_prizes on public.seasons;
create trigger validate_season_prizes before insert or update of config on public.seasons for each row execute function public.validate_season_prizes();

create or replace function public.pay_season_prize_batch(p_batch uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare batch public.season_prize_batches; bank numeric; total numeric; entry record; dest uuid;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into strict batch from public.season_prize_batches where id=p_batch for update;
  if batch.paid_at is not null then return true; end if;
  select coalesce(sum(amount),0) into total from jsonb_to_recordset(batch.awards) as x(amount numeric);
  select (value->>'balance')::numeric into strict bank from public.settings where key='bank' for update;
  if bank<total then return false; end if;
  for entry in select * from jsonb_to_recordset(batch.awards) as x(club_id uuid, amount numeric, reason text) where amount>0 order by club_id loop
    -- If the next season has started, credit the current ledger for the same club.
    select s.id into dest from public.seasons s join public.season_teams t on t.season_id=s.id
    where t.club_id=entry.club_id and not s.historical and
      (s.id=batch.season_id or (s.status='active' and s.created_at>(select created_at from public.seasons where id=batch.season_id)))
    order by s.created_at desc limit 1;
    if dest is null then raise exception 'El club premiado no tiene libro de caja disponible.'; end if;
    perform public.money_move(dest,null,-entry.amount,'season_prize',batch.label||' · '||entry.reason||' · '||(select name from public.clubs where id=entry.club_id),batch.id);
    perform public.money_move(dest,entry.club_id,entry.amount,'season_prize',batch.label||' · '||entry.reason,batch.id);
  end loop;
  update public.season_prize_batches set paid_at=now() where id=batch.id;
  return true;
end $$;

create or replace function public.season_prize_finished()
returns trigger language plpgsql security definer set search_path=public as $$
declare config jsonb; awards jsonb; batch uuid;
begin
  if old.status='finished' or new.status<>'finished' or new.kind not in ('league','cup','supercup')
     or new.format->>'cancelled'='true' or new.champion_club_id is null then return new; end if;
  if not exists(select 1 from public.seasons where id=new.season_id and not historical and status<>'closed') then return new; end if;
  perform pg_advisory_xact_lock(13300013);
  config:=public.season_prize_config(new.season_id);
  if new.kind='league' then
    if not exists(select 1 from public.matches where competition_id=new.id)
       or exists(select 1 from public.matches where competition_id=new.id and status<>'played') then
      raise exception 'Completá todos los partidos antes de liquidar la liga.';
    end if;
    select jsonb_agg(jsonb_build_object('club_id',club_id,'reason','Puesto '||pos,
             'amount',coalesce((config->>(case when new.tier=1 then 'premier' else 'championship' end||pos))::numeric,0)))
      into awards from public.standings(new.id) where pos<=9;
  else
    if not exists(select 1 from public.matches where competition_id=new.id and stage='final' and status='played') then
      raise exception 'Falta el resultado de la final.';
    end if;
    with stages as (
      select ct.club_id,case
        when ct.club_id=new.champion_club_id then case when new.kind='cup' then 'cup1' else 'supercup1' end
        when exists(select 1 from public.matches m where m.competition_id=new.id and m.stage='final' and ct.club_id in (m.home_club_id,m.away_club_id))
          then case when new.kind='cup' then 'cup2' else 'supercup2' end
        when exists(select 1 from public.matches m where m.competition_id=new.id and m.stage='sf' and ct.club_id in (m.home_club_id,m.away_club_id)) then 'cup_sf'
        when exists(select 1 from public.matches m where m.competition_id=new.id and m.stage='qf' and ct.club_id in (m.home_club_id,m.away_club_id)) then 'cup_qf'
        when exists(select 1 from public.matches m where m.competition_id=new.id and m.stage='group' and ct.club_id in (m.home_club_id,m.away_club_id)) then 'cup_group'
        end prize
      from public.competition_teams ct where ct.competition_id=new.id
    )
    select jsonb_agg(jsonb_build_object('club_id',club_id,'amount',(config->>prize)::numeric,'reason',
      case prize when 'cup1' then 'Campeón' when 'supercup1' then 'Campeón' when 'cup2' then 'Subcampeón' when 'supercup2' then 'Subcampeón'
      when 'cup_sf' then 'Semifinales' when 'cup_qf' then 'Cuartos' else 'Fase de grupos' end))
    into awards from stages where prize is not null;
  end if;
  insert into public.season_prize_batches(season_id,competition_id,label,awards)
  values(new.season_id,new.id,'Premios · '||new.name,coalesce(awards,'[]')) on conflict(competition_id) do nothing returning id into batch;
  if batch is not null then perform public.pay_season_prize_batch(batch); end if;
  return new;
end $$;
drop trigger if exists season_prize_finished on public.competitions;
create trigger season_prize_finished after update of status on public.competitions for each row execute function public.season_prize_finished();

create or replace function public.protect_prize_results()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if (tg_op='DELETE' or (new.status,new.home_goals,new.away_goals,new.home_pens,new.away_pens)
       is distinct from (old.status,old.home_goals,old.away_goals,old.home_pens,old.away_pens))
     and exists(select 1 from public.season_prize_batches where competition_id=old.competition_id) then
    raise exception 'Esta competencia ya tiene premios liquidados o pendientes.';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists protect_prize_results on public.matches;
create trigger protect_prize_results before update or delete on public.matches for each row execute function public.protect_prize_results();

create or replace function public.golden_ball_prize(p_season uuid,p_player uuid,p_club uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare batch uuid; player_name text;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  perform pg_advisory_xact_lock(13300013);
  if not exists(select 1 from public.seasons where id=p_season and status in ('active','closed') and not historical)
     or not exists(select 1 from public.season_teams where season_id=p_season and club_id=p_club) then raise exception 'Seleccioná un club de la temporada.'; end if;
  select name into player_name from public.players where id=p_player;
  if player_name is null then raise exception 'Seleccioná al jugador ganador.'; end if;
  insert into public.season_prize_batches(season_id,label,awards)
  values(p_season,'Premio · Balón de Oro',jsonb_build_array(jsonb_build_object(
    'club_id',p_club,'amount',(public.season_prize_config(p_season)->>'golden_ball')::numeric,'reason',player_name)))
  on conflict(season_id) where competition_id is null do nothing returning id into batch;
  if batch is null then raise exception 'El Balón de Oro ya se registró para esta temporada.'; end if;
  return public.pay_season_prize_batch(batch);
end $$;

create or replace function public.retry_season_prize(p_batch uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  return public.pay_season_prize_batch(p_batch);
end $$;

-- Reserve current prizes not paid yet and arrears from prior seasons before approving credit.
create or replace function public.bank_prize_reserve(p_season uuid)
returns numeric language sql stable security definer set search_path=public as $$
 with config as (select public.season_prize_config(p_season) v), future as (
  select case when c.kind='league' then coalesce((
    select sum((config.v->>(case when c.tier=1 then 'premier' else 'championship' end||i))::numeric)
    from generate_series(1,least(9,(select count(*)::int from public.competition_teams where competition_id=c.id))) i
   ),0)
   when c.kind='cup' then (config.v->>'cup1')::numeric+(config.v->>'cup2')::numeric+2*(config.v->>'cup_sf')::numeric
      +4*(config.v->>'cup_qf')::numeric+greatest(0,(select count(*) from public.competition_teams where competition_id=c.id)-8)*(config.v->>'cup_group')::numeric
   else (config.v->>'supercup1')::numeric+(config.v->>'supercup2')::numeric end amount
  from public.competitions c cross join config where c.season_id=p_season and c.status<>'finished'
    and coalesce(c.format->>'cancelled','false')<>'true' and c.kind in ('league','cup','supercup')
  union all select (v->>'golden_ball')::numeric from config
    where not exists(select 1 from public.season_prize_batches where season_id=p_season and competition_id is null)
  union all select x.amount from public.season_prize_batches b
    cross join lateral jsonb_to_recordset(b.awards) x(amount numeric) where b.paid_at is null
 ) select coalesce(sum(amount),0) from future
$$;


create table if not exists public.bank_loan_terms (
  season_id uuid primary key references public.seasons(id) on delete cascade,
  midpoint_at timestamptz not null default now()
);
create table if not exists public.bank_loans (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons(id),
  club_id uuid not null references public.clubs(id),
  requested_by uuid references public.profiles(id) on delete set null,
  principal numeric not null check(principal between 1 and 85000000 and principal=trunc(principal)),
  phase text not null check(phase in ('opening','midpoint')),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null
);
create index if not exists bank_loans_club_season on public.bank_loans(club_id, season_id);
create table if not exists public.bank_loan_installments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.bank_loans(id),
  milestone text not null check(milestone in ('midpoint','closing')),
  amount numeric not null check(amount>0),
  paid numeric not null default 0 check(paid between 0 and amount),
  due_at timestamptz,
  unique(loan_id,milestone)
);
alter table public.bank_loan_terms enable row level security;
alter table public.bank_loans enable row level security;
alter table public.bank_loan_installments enable row level security;
revoke all on public.bank_loan_terms,public.bank_loans,public.bank_loan_installments from anon,authenticated;

create or replace function public.bank_overdue(p_club uuid)
returns numeric language sql stable security definer set search_path=public as $$
 select coalesce(sum(i.amount-i.paid),0) from public.bank_loan_installments i
 join public.bank_loans l on l.id=i.loan_id where l.club_id=p_club and i.due_at is not null
$$;

create or replace function public.bank_check_buyer(p_club uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if public.bank_overdue(p_club)>0 then
    raise exception 'El club tiene deuda vencida con UML Bank. Puede vender, pero tiene bloqueadas las compras.';
  end if;
end $$;

create or replace function public.bank_trade_check(p_buyer uuid,p_seller uuid,p_ask uuid[],p_give uuid[],p_money_give numeric,p_money_ask numeric)
returns void language plpgsql security definer set search_path=public as $$
begin
  if coalesce(cardinality(p_ask),0)>0 or p_money_give>0 then perform public.bank_check_buyer(p_buyer); end if;
  if coalesce(cardinality(p_give),0)>0 or p_money_ask>0 then perform public.bank_check_buyer(p_seller); end if;
end $$;

create or replace function public.bank_loan_request(p_season uuid,p_club uuid,p_amount numeric)
returns uuid language plpgsql security definer set search_path=public as $$
declare request_id uuid; phase_name text; requested numeric;
begin
  if auth.uid() is null or not coalesce(public.manages_club(p_club,p_season),false) then raise exception 'Solo el DT del club puede pedir un préstamo.'; end if;
  perform pg_advisory_xact_lock(13300013);
  perform public.bank_check_buyer(p_club);
  if not exists(select 1 from public.seasons where id=p_season and not historical and status in ('draft','active') and market_open) then
    raise exception 'La solicitud está disponible durante el mercado de inicio o de mitad de temporada.';
  end if;
  select coalesce(sum(principal),0) into requested from public.bank_loans where club_id=p_club and season_id=p_season and status in ('pending','approved');
  if p_amount is null or p_amount not between 1 and 85000000 or p_amount<>trunc(p_amount) or requested+p_amount>85000000 then
    raise exception 'El total de solicitudes pendientes y préstamos aprobados no puede superar 85.000.000 por club y temporada.';
  end if;
  phase_name:=case when exists(select 1 from public.bank_loan_terms where season_id=p_season) then 'midpoint' else 'opening' end;
  insert into public.bank_loans(season_id,club_id,requested_by,principal,phase) values(p_season,p_club,auth.uid(),p_amount,phase_name)
    returning bank_loans.id into request_id;
  perform public.community_notice(p.id,p_season,'bank_loan','Solicitud de préstamo · '||c.name,'#/s/'||p_season||'/banco','bank_request:'||request_id)
    from public.profiles p cross join public.clubs c where p.is_admin and c.id=p_club;
  return request_id;
end $$;

create or replace function public.bank_loan_review(p_loan uuid,p_approve boolean)
returns void language plpgsql security definer set search_path=public as $$
declare loan public.bank_loans; current_balance numeric; total numeric; mid numeric:=0; phase_name text; approved_total numeric;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  if p_approve is null then raise exception 'Indicá si aprobás o rechazás la solicitud.'; end if;
  perform pg_advisory_xact_lock(13300013);
  select * into strict loan from public.bank_loans where id=p_loan for update;
  if loan.status<>'pending' then raise exception 'La solicitud ya fue revisada.'; end if;
  if p_approve then
    if not exists(select 1 from public.seasons s join public.season_teams t on t.season_id=s.id
       where s.id=loan.season_id and t.club_id=loan.club_id and s.status in ('draft','active') and not s.historical) then
      raise exception 'La temporada o el equipo ya no admiten el desembolso.';
    end if;
    perform public.bank_check_buyer(loan.club_id);
    select coalesce(sum(principal),0) into approved_total from public.bank_loans
      where season_id=loan.season_id and club_id=loan.club_id and status='approved';
    if approved_total+loan.principal>85000000 then raise exception 'El club superaría su cupo de préstamos.'; end if;
    select (value->>'balance')::numeric into strict current_balance from public.settings where key='bank' for update;
    if current_balance-public.bank_prize_reserve(loan.season_id)<loan.principal then
      raise exception 'UML Bank no tiene saldo suficiente después de reservar los premios.';
    end if;
    phase_name:=case when exists(select 1 from public.bank_loan_terms where season_id=loan.season_id) then 'midpoint' else 'opening' end;
    if loan.phase<>phase_name then raise exception 'Cambió la etapa de la temporada. Rechazá esta solicitud y pedile al DT que solicite de nuevo con los plazos vigentes.'; end if;
    total:=round(loan.principal*1.30,2);
    if phase_name='opening' then
      mid:=round(total*0.40,2);
      insert into public.bank_loan_installments(loan_id,milestone,amount) values(loan.id,'midpoint',mid);
    end if;
    insert into public.bank_loan_installments(loan_id,milestone,amount) values(loan.id,'closing',total-mid);
    perform public.money_move(loan.season_id,null,-loan.principal,'bank_loan','Préstamo · '||(select name from public.clubs where id=loan.club_id),loan.id);
    perform public.money_move(loan.season_id,loan.club_id,loan.principal,'bank_loan','Préstamo de UML Bank',loan.id);
  end if;
  update public.bank_loans set status=case when p_approve then 'approved' else 'rejected' end,decided_at=now(),decided_by=auth.uid() where id=loan.id;
  perform public.community_notice(loan.requested_by,loan.season_id,'bank_loan',case when p_approve then 'Préstamo aprobado y acreditado' else 'Solicitud de préstamo rechazada' end,
    '#/s/'||loan.season_id||'/banco','bank_review:'||loan.id);
end $$;

create or replace function public.bank_collect(p_season uuid,p_club uuid,p_limit numeric default null)
returns numeric language plpgsql security definer set search_path=public as $$
declare available numeric; payment numeric; collected numeric:=0; quota record;
begin
  if public.bank_overdue(p_club)<=0 then return 0; end if;
  select greatest(0,budget-reserved) into available from public.season_teams where season_id=p_season and club_id=p_club for update;
  if available is null then return 0; end if;
  if p_limit is not null then available:=least(available,p_limit); end if;
  for quota in select i.* from public.bank_loan_installments i join public.bank_loans l on l.id=i.loan_id
      where l.club_id=p_club and i.due_at is not null and i.paid<i.amount order by i.due_at,i.id for update of i loop
    exit when available<=0;
    payment:=least(available,quota.amount-quota.paid);
    update public.bank_loan_installments set paid=paid+payment where id=quota.id;
    perform public.money_move(p_season,p_club,-payment,'bank_repayment','Cuota de préstamo UML Bank',quota.id);
    perform public.money_move(p_season,null,payment,'bank_repayment','Cuota de préstamo · '||(select name from public.clubs where id=p_club),quota.id);
    available:=available-payment;
    collected:=collected+payment;
  end loop;
  return collected;
end $$;

create or replace function public.bank_charge_milestone(p_season uuid,p_milestone text)
returns void language plpgsql security definer set search_path=public as $$
declare team record; outstanding numeric;
begin
  update public.bank_loan_installments i set due_at=now()
    from public.bank_loans l where l.id=i.loan_id and l.season_id=p_season and i.due_at is null
      and (i.milestone=p_milestone or p_milestone='closing');
  for team in select club_id,manager_id from public.season_teams where season_id=p_season order by club_id loop
    perform public.bank_collect(p_season,team.club_id);
    outstanding:=public.bank_overdue(team.club_id);
    if outstanding>0 then
      perform public.community_notice(team.manager_id,p_season,'bank_loan','Cuota vencida · compras bloqueadas',
        '#/s/'||p_season||'/mi-equipo','bank_due:'||p_season||':'||p_milestone||':'||team.club_id);
    end if;
  end loop;
end $$;

create or replace function public.bank_mark_midpoint(p_season uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  perform pg_advisory_xact_lock(13300013);
  if not exists(select 1 from public.seasons where id=p_season and status='active' and not historical) then raise exception 'La temporada debe estar activa.'; end if;
  insert into public.bank_loan_terms(season_id) values(p_season) on conflict do nothing;
  if found then perform public.bank_charge_milestone(p_season,'midpoint'); end if;
end $$;

create or replace function public.bank_season_closed()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if old.status<>'closed' and new.status='closed' and not new.historical then
    perform pg_advisory_xact_lock(13300013);
    perform public.bank_charge_milestone(new.id,'closing');
  end if;
  return new;
end $$;
drop trigger if exists bank_season_closed on public.seasons;
create trigger bank_season_closed after update of status on public.seasons for each row execute function public.bank_season_closed();

create or replace function public.bank_collect_sale()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.kind='transfer_in' and new.club_id is not null and new.amount>0 then
    perform public.bank_collect(new.season_id,new.club_id,new.amount);
  end if;
  return new;
end $$;
drop trigger if exists bank_collect_sale on public.transactions;
create trigger bank_collect_sale after insert on public.transactions for each row execute function public.bank_collect_sale();

create or replace function public.bank_retry_overdue(p_season uuid,p_club uuid)
returns numeric language plpgsql security definer set search_path=public as $$
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  perform pg_advisory_xact_lock(13300013);
  if not exists(select 1 from public.seasons where id=p_season and not historical)
     or exists(select 1 from public.seasons s join public.season_teams t on t.season_id=s.id
       where s.status='active' and t.club_id=p_club and s.created_at>(select created_at from public.seasons where id=p_season)) then
    raise exception 'Usá el libro de caja vigente para cobrar esta deuda.';
  end if;
  return public.bank_collect(p_season,p_club);
end $$;

create or replace function public.bank_view(p_season uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object(
   'midpoint_at',(select midpoint_at from public.bank_loan_terms where season_id=p_season),
   'prizes',public.season_prize_config(p_season),
   'reserve',public.bank_prize_reserve(p_season),
   'batches',coalesce((select jsonb_agg(to_jsonb(b) order by b.created_at desc) from public.season_prize_batches b
     where b.season_id=p_season or (coalesce(public.is_admin(),false) and b.paid_at is null)),'[]'),
   'loans',coalesce((select jsonb_agg(to_jsonb(l)||jsonb_build_object('club_name',c.name,'overdue',public.bank_overdue(l.club_id),
     'installments',coalesce((select jsonb_agg(to_jsonb(i) order by (i.milestone='closing')) from public.bank_loan_installments i where i.loan_id=l.id),'[]'))
     order by l.requested_at desc)
     from public.bank_loans l join public.clubs c on c.id=l.club_id
     where (l.season_id=p_season or (l.status='approved' and exists(select 1 from public.bank_loan_installments i where i.loan_id=l.id and i.paid<i.amount)))
       and (coalesce(public.is_admin(),false) or coalesce(public.manages_club(l.club_id,p_season),false))), '[]'))
$$;


create or replace function public.create_offer(p_season uuid, p_buyer uuid, p_seller uuid, p_ask uuid[], p_give uuid[], p_money_give numeric, p_money_ask numeric, p_is_loan boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(13300013);
  p_ask := coalesce(p_ask, '{}'); p_give := coalesce(p_give, '{}');
  if not (public.manages_club(p_buyer, p_season) or public.is_admin()) then raise exception 'No dirigís ese equipo.'; end if;
  if (select status from public.seasons where id = p_season) <> 'active' then raise exception 'La temporada no está activa.'; end if;
  perform public.bank_trade_check(p_buyer,p_seller,p_ask,p_give,p_money_give,p_money_ask);
  perform public.validate_offer(p_season, p_buyer, p_seller, p_ask, p_give, p_money_give, p_money_ask);
  if p_is_loan and (coalesce(array_length(p_give,1),0) > 0 or coalesce(array_length(p_ask,1),0) <> 1) then raise exception 'Una cesión es por un solo jugador y sin jugadores a cambio.'; end if;
  insert into public.offers (season_id, buyer_club_id, seller_club_id, players_ask, players_give, money_give, money_ask, is_loan, created_by, responder_turn)
  values (p_season, p_buyer, p_seller, p_ask, p_give, p_money_give, p_money_ask, p_is_loan, auth.uid(), p_seller) returning id into v_id;
  return v_id;
end $$;

create or replace function public.counter_offer(p_offer uuid, p_ask uuid[], p_give uuid[], p_money_give numeric, p_money_ask numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare o public.offers%rowtype; v_id uuid;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into o from public.offers where id = p_offer for update;
  if o.status <> 'pending' then raise exception 'La oferta ya fue resuelta.'; end if;
  if not (public.manages_club(o.responder_turn, o.season_id) or public.is_admin()) then raise exception 'No te toca responder esta oferta.'; end if;
  -- la contraoferta se expresa siempre desde el punto de vista del comprador original
  perform public.bank_trade_check(o.buyer_club_id,o.seller_club_id,p_ask,p_give,p_money_give,p_money_ask);
  perform public.validate_offer(o.season_id, o.buyer_club_id, o.seller_club_id, p_ask, p_give, p_money_give, p_money_ask);
  update public.offers set status = 'countered', resolved_at = now() where id = p_offer;
  insert into public.offers (season_id, buyer_club_id, seller_club_id, players_ask, players_give, money_give, money_ask, is_loan, created_by, parent_offer_id, responder_turn)
  values (o.season_id, o.buyer_club_id, o.seller_club_id, p_ask, p_give, p_money_give, p_money_ask, o.is_loan, auth.uid(), p_offer,
          case when o.responder_turn = o.seller_club_id then o.buyer_club_id else o.seller_club_id end)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.respond_offer(p_offer uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o public.offers%rowtype; open_mkt boolean;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into o from public.offers where id = p_offer for update;
  if o.status <> 'pending' then raise exception 'La oferta ya fue resuelta.'; end if;
  if not (public.manages_club(o.responder_turn, o.season_id) or public.is_admin()) then raise exception 'No te toca responder esta oferta.'; end if;
  if not p_accept then
    update public.offers set status = 'rejected', resolved_at = now() where id = p_offer; return;
  end if;
  perform public.bank_trade_check(o.buyer_club_id,o.seller_club_id,o.players_ask,o.players_give,o.money_give,o.money_ask);
  perform public.validate_offer(o.season_id, o.buyer_club_id, o.seller_club_id, o.players_ask, o.players_give, o.money_give, o.money_ask);
  update public.offers set status = 'accepted', resolved_at = now() where id = p_offer;
  update public.season_teams set reserved = reserved + o.money_give where season_id = o.season_id and club_id = o.buyer_club_id;
  update public.season_teams set reserved = reserved + o.money_ask where season_id = o.season_id and club_id = o.seller_club_id;
  select market_open into open_mkt from public.seasons where id = o.season_id;
  if open_mkt then perform public.execute_offer(p_offer);
  else insert into public.transfer_queue (season_id, kind, ref_id, club_id) values (o.season_id, 'offer', p_offer, o.buyer_club_id); end if;
  perform public.audit('accept_offer', 'offers', p_offer::text, null);
end $$;

create or replace function public.execute_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.offers%rowtype; pid uuid; bname text; sname text; pname text;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into o from public.offers where id = p_offer for update;
  if o.status <> 'accepted' then return; end if;
  perform public.bank_trade_check(o.buyer_club_id,o.seller_club_id,o.players_ask,o.players_give,o.money_give,o.money_ask);
  select name into bname from public.clubs where id = o.buyer_club_id;
  select name into sname from public.clubs where id = o.seller_club_id;
  -- liberar reservas
  update public.season_teams set reserved = reserved - o.money_give where season_id = o.season_id and club_id = o.buyer_club_id;
  update public.season_teams set reserved = reserved - o.money_ask where season_id = o.season_id and club_id = o.seller_club_id;
  foreach pid in array o.players_ask loop
    select name into pname from public.players where id = pid;
    if o.is_loan then update public.players set club_id = o.buyer_club_id, loan_from_club_id = o.seller_club_id, transfer_listed = false, loan_listed = false where id = pid;
    else update public.players set club_id = o.buyer_club_id, transfer_listed = false, loan_listed = false, price = null where id = pid; end if;
    update public.offers set status = 'cancelled', resolved_at = now() where status = 'pending' and id <> p_offer and (pid = any(players_ask) or pid = any(players_give));
  end loop;
  foreach pid in array o.players_give loop
    update public.players set club_id = o.seller_club_id, transfer_listed = false, loan_listed = false, price = null where id = pid;
    update public.offers set status = 'cancelled', resolved_at = now() where status = 'pending' and id <> p_offer and (pid = any(players_ask) or pid = any(players_give));
  end loop;
  if o.money_give > 0 then
    perform public.money_move(o.season_id, o.buyer_club_id, -o.money_give, 'transfer_out', (case when o.is_loan then 'Cesión' else 'Compra' end) || ' · ' || sname, p_offer);
    perform public.money_move(o.season_id, o.seller_club_id, o.money_give, 'transfer_in', (case when o.is_loan then 'Cesión' else 'Venta' end) || ' · ' || bname, p_offer);
  end if;
  if o.money_ask > 0 then
    perform public.money_move(o.season_id, o.seller_club_id, -o.money_ask, 'transfer_out', 'Intercambio · ' || bname, p_offer);
    perform public.money_move(o.season_id, o.buyer_club_id, o.money_ask, 'transfer_in', 'Intercambio · ' || sname, p_offer);
  end if;
  update public.offers set status = 'executed', executed_at = now() where id = p_offer;
end $$;

create or replace function public.sign_free_agent(p_season uuid, p_player uuid, p_club uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pl public.players%rowtype; cfg jsonb; open_mkt boolean;
begin
  perform pg_advisory_xact_lock(13300013);
  if not (public.manages_club(p_club, p_season) or public.is_admin()) then raise exception 'No dirigís ese equipo.'; end if;
  perform public.bank_check_buyer(p_club);
  select * into pl from public.players where id = p_player for update;
  if pl.club_id is not null or pl.retired then raise exception 'Ese jugador no es agente libre.'; end if;
  if exists (select 1 from public.transfer_queue where player_id = p_player and status = 'pending') then raise exception 'Ese jugador ya tiene un fichaje pendiente.'; end if;
  cfg := public.season_cfg(p_season);
  if public.squad_count(p_club, p_season) >= (cfg->>'squad_limit')::int then raise exception 'Plantel lleno (%/%). Liberá un cupo primero.', public.squad_count(p_club, p_season), cfg->>'squad_limit'; end if;
  select market_open into open_mkt from public.seasons where id = p_season;
  if open_mkt then
    update public.players set club_id = p_club where id = p_player;
    perform public.audit('sign_free_agent', 'players', p_player::text, jsonb_build_object('club', p_club));
  else
    insert into public.transfer_queue (season_id, kind, club_id, player_id) values (p_season, 'free_sign', p_club, p_player);
  end if;
end $$;

create or replace function public.set_market_before_auctions(p_season uuid, p_open boolean, p_label text default null) returns int
language plpgsql security definer set search_path = public as $$
declare q record; n int := 0;
begin
  perform pg_advisory_xact_lock(13300013);
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  update public.seasons set market_open = p_open, market_label = coalesce(p_label, market_label) where id = p_season;
  if p_open then
    for q in select * from public.transfer_queue where season_id = p_season and status = 'pending' order by created_at loop
      begin
        if q.kind = 'offer' then perform public.execute_offer(q.ref_id);
        elsif q.kind = 'release' then update public.players set club_id = null, transfer_listed = false, loan_listed = false, price = null, number = null where id = q.player_id;
        elsif q.kind = 'free_sign' then perform public.bank_check_buyer(q.club_id); update public.players set club_id = q.club_id where id = q.player_id and club_id is null;
        elsif q.kind in ('auction','raffle') then update public.players set club_id = q.club_id, pending_club_id = null where id = q.player_id;
        elsif q.kind = 'training' then
          update public.players set overall = coalesce(overall,0) + 1 where id = q.player_id;
          update public.player_training set applied = true where id = q.ref_id;
        end if;
        update public.transfer_queue set status = 'executed', executed_at = now() where id = q.id;
        n := n + 1;
      exception when others then
        perform public.audit('queue_error', 'transfer_queue', q.id::text, jsonb_build_object('error', sqlerrm));
      end;
    end loop;
  end if;
  perform public.audit(case when p_open then 'market_open' else 'market_close' end, 'seasons', p_season::text, jsonb_build_object('executed', n));
  return n;
end $$;

create or replace function public.auction_bid(p_auction uuid,p_club uuid,p_amount numeric) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a public.auctions; s public.seasons; st public.season_teams; v_now timestamptz; new_end timestamptz; minimum numeric;
begin
 if auth.uid() is null then raise exception 'Ingresá para pujar.'; end if;
 perform pg_advisory_xact_lock(13300013);
 select s1.* into s from public.seasons s1 join public.auctions a1 on a1.season_id=s1.id where a1.id=p_auction for update of s1;
 select * into a from public.auctions where id=p_auction for update;
 if not found or s.status<>'active' or s.historical then raise exception 'La subasta o temporada no está disponible.'; end if;
 if not public.manages_club(p_club,a.season_id) then raise exception 'Solo el DT asignado puede pujar por ese club.'; end if;
 perform public.bank_check_buyer(p_club);
 if not public.auction_scheduler_ready() then raise exception 'El cierre automático necesita revisión. Las nuevas pujas están pausadas.'; end if;
 -- Bloquear ambas reservas en orden estable antes de comprobar el dinero/cupo.
 perform 1 from public.season_teams where season_id=a.season_id and club_id in (p_club,a.top_club_id) order by club_id for update;
 select * into st from public.season_teams where season_id=a.season_id and club_id=p_club;
 v_now:=clock_timestamp();
 if a.status<>'open' or v_now<a.starts_at or v_now>=a.ends_at then raise exception 'La subasta no admite pujas en este momento.'; end if;
 minimum:=case when a.top_club_id is null then a.initial_amount else a.top_amount+a.min_increment end;
 if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<>trunc(p_amount) or p_amount<minimum or p_amount>1000000000000 then raise exception 'La oferta mínima actual es %.',minimum; end if;
 if st.budget-st.reserved+(case when a.top_club_id=p_club then a.top_amount else 0 end)<p_amount then raise exception 'Saldo disponible insuficiente.'; end if;
 if public.squad_count(p_club,a.season_id)+(case when a.top_club_id=p_club then 0 else 1 end)>coalesce((public.season_cfg(a.season_id)->>'squad_limit')::int,32) then raise exception 'No hay cupos para otra incorporación: revisá plantel, acuerdos y subastas ganadoras.'; end if;
 new_end:=case when a.ends_at-v_now<=interval '5 minutes' then v_now+interval '5 minutes' else a.ends_at end;
 update public.auctions set top_club_id=p_club,top_amount=p_amount,ends_at=new_end where id=a.id;
 if a.top_club_id is not null then update public.season_teams set reserved=reserved-a.top_amount where season_id=a.season_id and club_id=a.top_club_id; end if;
 update public.season_teams set reserved=reserved+p_amount where id=st.id;
 insert into public.auction_bids(auction_id,club_id,manager_id,club_name,manager_name,amount,placed_at,previous_end,resulting_end)
 values(a.id,p_club,auth.uid(),(select name from public.clubs where id=p_club),coalesce((select username from public.profiles where id=auth.uid()),'DT'),p_amount,v_now,a.ends_at,new_end);
 if new_end>a.ends_at then insert into public.auction_events(auction_id,kind,details) values(a.id,'extended',jsonb_build_object('previous_end',a.ends_at,'ends_at',new_end,'club_id',p_club)); end if;
 return jsonb_build_object('amount',p_amount,'ends_at',new_end,'extended',new_end>a.ends_at);
end $$;

revoke all on function public.season_prize_config(uuid), public.pay_season_prize_batch(uuid), public.bank_prize_reserve(uuid),
 public.validate_season_prizes(), public.season_prize_finished(), public.protect_prize_results(), public.bank_overdue(uuid),
 public.bank_check_buyer(uuid), public.bank_trade_check(uuid,uuid,uuid[],uuid[],numeric,numeric),
 public.bank_collect(uuid,uuid,numeric), public.bank_charge_milestone(uuid,text), public.bank_season_closed(), public.bank_collect_sale(),
 public.set_market_before_auctions(uuid,boolean,text), public.execute_offer(uuid), public.money_move(uuid,uuid,numeric,text,text,uuid)
 from public,anon,authenticated;
revoke all on function public.bank_loan_request(uuid,uuid,numeric), public.bank_loan_review(uuid,boolean), public.bank_mark_midpoint(uuid),
 public.golden_ball_prize(uuid,uuid,uuid), public.retry_season_prize(uuid),public.bank_retry_overdue(uuid,uuid) from public,anon;
grant execute on function public.bank_loan_request(uuid,uuid,numeric), public.bank_loan_review(uuid,boolean), public.bank_mark_midpoint(uuid),
 public.golden_ball_prize(uuid,uuid,uuid), public.retry_season_prize(uuid),public.bank_retry_overdue(uuid,uuid) to authenticated;
revoke all on function public.bank_view(uuid) from public;
grant execute on function public.bank_view(uuid) to anon,authenticated;

commit;
