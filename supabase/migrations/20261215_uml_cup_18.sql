-- UML Cup de 18 clubes. Mantiene las copas de 16 y sus fixtures.
begin;

create or replace function public.cup_group_table(p_competition uuid)
returns table(club_id uuid, group_name text, pos int, pj int, g int, e int, p int, gf int, gc int, dif int, pts int)
language sql stable security definer set search_path=public as $$
 select r.club_id, ct.group_name,
 (row_number() over(partition by ct.group_name order by r.pts desc, r.dif desc, r.gf desc,
   case when co.format->>'group_size'='3' then ct.seed end, c.name, r.club_id))::int,
 r.pj,r.g,r.e,r.p,r.gf,r.gc,r.dif,r.pts
 from public.standings(p_competition) r
 join public.competition_teams ct on ct.competition_id=p_competition and ct.club_id=r.club_id
 join public.competitions co on co.id=ct.competition_id
 join public.clubs c on c.id=r.club_id where ct.group_name is not null
$$;

-- El mismo orden se consulta en Fixture y se usa para generar cuartos.
create or replace function public.cup_group_qualification(p_competition uuid)
returns table(club_id uuid, group_name text, pos int, pts int, dif int, gf int, rank int)
language sql stable security definer set search_path=public as $$
 select r.club_id,r.group_name,r.pos,r.pts,r.dif,r.gf,
   row_number() over(partition by r.pos order by r.pts desc,r.dif desc,r.gf desc,ct.seed,r.club_id)::int
 from public.cup_group_table(p_competition) r
 join public.competition_teams ct on ct.competition_id=p_competition and ct.club_id=r.club_id
 join public.competitions c on c.id=ct.competition_id
 where c.kind='cup' and c.format->>'group_size'='3' and r.pos in (1,2)
$$;
revoke all on function public.cup_group_qualification(uuid) from public;
grant execute on function public.cup_group_qualification(uuid) to anon,authenticated;

create or replace function public.generate_cup_groups(p_competition uuid) returns int
language plpgsql security definer set search_path=public as $$
declare c public.competitions; ids uuid[]; premier uuid[]; championship uuid[]; part uuid[]; k int; group_label text;
        small_groups boolean; group_count int;
begin
 if not public.is_admin() then raise exception 'Solo administradores.'; end if;
 select * into c from public.competitions where id=p_competition for update;
 if not found or c.kind<>'cup' then raise exception 'Seleccioná la UML Cup.'; end if;
 if c.status='finished' or coalesce((c.format->>'cancelled')::boolean,false) then raise exception 'La copa está cerrada.'; end if;
 if exists(select 1 from public.seasons where id=c.season_id and (status='closed' or historical)) then raise exception 'La temporada está cerrada.'; end if;
 if exists(select 1 from public.matches where competition_id=c.id) then raise exception 'La copa ya tiene partidos. El fixture existente se conserva.'; end if;
 small_groups:=coalesce(c.format->>'group_size'='3',false);
 if small_groups then
  select array_agg(ct.club_id order by random()) filter(where st.tier=1),
         array_agg(ct.club_id order by random()) filter(where st.tier=2),count(*)
    into premier,championship,k
  from public.competition_teams ct
  left join public.season_teams st on st.season_id=c.season_id and st.club_id=ct.club_id
  where ct.competition_id=c.id;
  if k<>18 or cardinality(premier) is distinct from 9 or cardinality(championship) is distinct from 9 then
   raise exception 'La UML Cup de 18 equipos necesita 9 clubes de Premier y 9 de Championship.';
  end if;
  -- Número único y persistente para resolver empates exactos por sorteo.
  with draw as (
   select club_id,row_number() over(order by random())::int as draw_order
   from public.competition_teams where competition_id=c.id
  )
  update public.competition_teams ct set seed=draw.draw_order
  from draw where ct.competition_id=c.id and ct.club_id=draw.club_id;
  group_count:=6;
 else
  select array_agg(club_id order by random()) into ids from public.competition_teams where competition_id=c.id;
  if cardinality(ids) is distinct from 16 then raise exception 'La UML Cup necesita exactamente 16 equipos.'; end if;
  update public.competition_teams set seed=null where competition_id=c.id;
  group_count:=4;
 end if;

 for k in 0..group_count-1 loop
  group_label:=chr(65+k);
  if small_groups then
   if k<3 then
    part:=array[premier[k*2+1],championship[k+1],premier[k*2+2]];
   else
    part:=array[championship[(k-3)*2+4],premier[k+4],championship[(k-3)*2+5]];
   end if;
   insert into public.matches(competition_id,round,stage,home_club_id,away_club_id) values
   (c.id,1,'group',part[1],part[2]),(c.id,2,'group',part[2],part[3]),(c.id,3,'group',part[3],part[1]);
  else
   part:=ids[(k*4+1):(k*4+4)];
   insert into public.matches(competition_id,round,stage,home_club_id,away_club_id) values
   (c.id,1,'group',part[1],part[4]),(c.id,1,'group',part[2],part[3]),
   (c.id,2,'group',part[3],part[1]),(c.id,2,'group',part[4],part[2]),
   (c.id,3,'group',part[1],part[2]),(c.id,3,'group',part[3],part[4]);
  end if;
  update public.competition_teams set group_name=group_label where competition_id=c.id and club_id=any(part);
 end loop;
 update public.competitions set status='active',format=format||'{"groups":true,"legs":1,"penalties":true,"extra_time":true,"neutral_knockout":true}'::jsonb where id=c.id;
 perform public.audit('generate_cup_groups','competitions',c.id::text,null);
 return case when small_groups then 18 else 24 end;
end $$;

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
   if coalesce((c.format->>'neutral_capacity')::int,0)<=0 then raise exception 'Configurá la capacidad del estadio neutral antes de generar cuartos.'; end if;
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

create or replace function public.sim_turn_data(p_season uuid) returns jsonb language sql volatile security definer set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_order,x.id),'[]') from(
 select t.*,case when t.kind='league' then 'Premier + Championship' else c.name end competition_name,
 coalesce(m.items,'[]') matches,m.total,m.played,
 required.expected,
 case when m.total>0 and m.played=m.total and m.total>=required.expected then 'completed'
 when coalesce(m.total,0)=0 then 'undefined' when m.played>0 then 'in_progress' else 'pending' end state
 from public.sim_turns t left join public.competitions c on c.id=t.competition_id
 left join lateral(select count(*)::int total,count(*) filter(where ma.status='played')::int played,jsonb_agg(to_jsonb(ma) order by ma.id) items from public.matches ma join public.competitions co on co.id=ma.competition_id where co.season_id=t.season_id and ((t.kind='league' and co.kind='league') or (t.kind='competition' and co.id=t.competition_id)) and ma.stage=t.stage and (t.stage not in ('league','group') or ma.round=t.round))m on true
 cross join lateral (
  select greatest(1,case
   when t.kind='league' then (select coalesce(sum(n/2),0) from (
    select count(*)::int n from public.competition_teams ct join public.competitions co on co.id=ct.competition_id
    where co.season_id=t.season_id and co.kind='league' group by co.id
   ) league_sizes)
   when t.stage='group' and c.format->>'group_size'='3' then 6
   when t.stage='group' then (select count(*)::int/2 from public.competition_teams where competition_id=t.competition_id)
   when t.stage='qf' then 4 when t.stage='sf' then 2 when t.stage='final' then 1 else coalesce(m.total,1)
  end) expected
 ) required
 where t.season_id=p_season
 )x
$$;

commit;
