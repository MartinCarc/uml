-- Ejecutar después de la migración de Comunidad. Activar luego el planificador de sorteos.
begin;

alter table public.raffles
 add column if not exists scheduled_at timestamptz,
 add column if not exists schedule_failed_at timestamptz,
 add column if not exists required_prizes integer check (required_prizes = 18);
create index if not exists raffles_schedule_due on public.raffles(scheduled_at)
 where status='draft' and scheduled_at is not null and schedule_failed_at is null;

create or replace function public.raffle_save_internal(p_season uuid,p_name text,p_prizes jsonb,p_id uuid default null) returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;item jsonb;conf jsonb;idx int:=0;pes bigint;amount numeric;description text;code text;entry public.option_file_entries;pl public.players;begin
 perform pg_advisory_xact_lock(13300013);perform public.community_active(p_season);
 if jsonb_typeof(p_prizes) is distinct from 'array' then raise exception 'Forma de premios inválida.';end if;
 if p_id is null then insert into public.raffles(season_id,name,created_by) values(p_season,btrim(p_name),auth.uid()) returning id into rid;
 else select id into rid from public.raffles where id=p_id and season_id=p_season and status='draft' for update;if not found then raise exception 'Solo se edita un sorteo sin ejecutar.';end if;update public.raffles set name=btrim(p_name) where id=rid;delete from public.raffle_prizes where raffle_id=rid;end if;
 for item in select value from jsonb_array_elements(p_prizes) loop
  idx:=idx+1;
  if item='null'::jsonb then continue;end if;
  conf:=item->'config';
  amount:=null;
  if item->>'kind'='money' or (item->>'kind' in ('gym','player') and conf ? 'amount') then
   amount:=(conf->>'amount')::numeric;
   if amount is null or amount not between 1 and 1000000000000 or amount<>trunc(amount) then
    raise exception 'Monto de premio inválido.';
   end if;
  end if;
  case item->>'kind'
  when 'money' then
   conf:='{}'::jsonb;
  when 'gym' then
   if (conf->>'max_age') is null or (conf->>'boost') is null or (conf->>'max_age')::numeric not between 15 and 65 or (conf->>'boost')::numeric not between 1 and 99 or (conf->>'max_age')::numeric<>trunc((conf->>'max_age')::numeric) or (conf->>'boost')::numeric<>trunc((conf->>'boost')::numeric) then raise exception 'Edad máxima o aumento de gimnasio inválidos.';end if;
   conf:=jsonb_build_object('max_age',(conf->>'max_age')::int,'boost',(conf->>'boost')::int);
  when 'card' then
   code:=conf->>'code';if coalesce(conf->>'mode','') not in ('fixed','choice') then raise exception 'Modalidad de tarjeta inválida.';end if;
   if conf->>'mode'='fixed' and (code is null or code !~ '^(P(0[1-9]|1[0-8])|S(0[1-9]|1[0-9]|2[0-6]))$') then raise exception 'Tarjeta inválida.';end if;
   conf:=jsonb_build_object('mode',conf->>'mode','code',case when conf->>'mode'='fixed' then code else null end);
  when 'player' then
   if conf ? 'description' then
    description:=btrim(conf->>'description');
    if coalesce(char_length(description),0) not between 1 and 160 then
     raise exception 'Escribí una descripción del jugador a elección de hasta 160 caracteres.';
    end if;
    conf:=jsonb_build_object('description',description);
   else
    pes:=(conf->>'pes_id')::bigint;
    select e.* into entry from public.option_file_entries e join public.option_file_versions v on v.id=e.version_id where v.status='active' and e.pes_id=pes;
    if not found then raise exception 'Elegí un jugador del Option File vigente.';end if;
    select * into pl from public.players where option_file_id=pes and not archived;
    if pl.id is not null and (pl.club_id is not null or pl.pending_club_id is not null or pl.loan_from_club_id is not null or pl.retired or exists(select 1 from public.transfer_queue where player_id=pl.id and status='pending') or exists(select 1 from public.offers where status in ('pending','accepted') and (pl.id=any(players_ask) or pl.id=any(players_give)))) or exists(select 1 from public.auctions where pes_id=pes and status='open') then raise exception 'El jugador ya pertenece a UML o tiene una operación pendiente.';end if;
    if exists(select 1 from public.players where not archived and option_file_id is null and public.of_normalize(name)=public.of_normalize(entry.name)) then raise exception 'Vinculá primero el jugador manual al Option File.';end if;
    if (conf->>'value') is null or (conf->>'value')::numeric not between 0 and 1000000000000 or (conf->>'value')::numeric<>trunc((conf->>'value')::numeric) then raise exception 'Indicá el valor inicial de Transfermarkt.';end if;
    if exists(select 1 from public.raffle_prizes where raffle_id=rid and kind='player' and (config->>'pes_id')::bigint=pes) then raise exception 'No repitas un jugador dentro del sorteo.';end if;
    conf:=jsonb_build_object('pes_id',pes,'value',(conf->>'value')::numeric,'player',entry.data);
   end if;
  else raise exception 'Tipo de premio desconocido.';end case;
  if amount is not null then conf:=conf||jsonb_build_object('amount',amount);end if;
  insert into public.raffle_prizes(raffle_id,sort_order,kind,config) values(rid,idx,item->>'kind',conf);
 end loop;return rid;
end $$;
create or replace function public.raffle_draw_internal(p_id uuid,p_automatic boolean) returns uuid language plpgsql security definer set search_path=public as $$
declare r public.raffles;pr record;winner uuid;team_ids uuid[];idx int:=0;award uuid;pl public.players;d jsonb;version uuid;total numeric;bank numeric;prize_count int;begin
 perform pg_advisory_xact_lock(13300013);
 select * into r from public.raffles where id=p_id for update;
 if not found or r.status<>'draft' then raise exception 'El sorteo ya se ejecutó o no existe.';end if;perform public.community_active(r.season_id);
 perform 1 from public.seasons where id=r.season_id for update;
 if p_automatic and (r.scheduled_at is null or r.scheduled_at>clock_timestamp() or r.schedule_failed_at is not null) then
  raise exception 'El sorteo no está listo para ejecución automática.';
 elsif not p_automatic and r.scheduled_at is not null and r.scheduled_at>clock_timestamp() then
  raise exception 'Pasá el sorteo a ejecución manual antes de adelantarlo.';
 end if;
 perform 1 from public.season_teams where season_id=r.season_id order by club_id for update;
 select array_agg(club_id order by gen_random_uuid()) into team_ids from public.season_teams where season_id=r.season_id;
 select count(*) into prize_count from public.raffle_prizes where raffle_id=r.id;
 if r.required_prizes is not null and (prize_count<>r.required_prizes or cardinality(team_ids) is distinct from r.required_prizes) then
  raise exception 'Se necesitan exactamente 18 premios y 18 equipos participantes.';
 end if;
 if prize_count=0 or prize_count>coalesce(cardinality(team_ids),0) then
  raise exception 'La cantidad de premios debe estar entre uno y el total de equipos participantes.';
 end if;
 -- Revalidar disponibilidad de jugadores y montos al momento de la ejecución.
 perform public.raffle_save_internal(r.season_id,r.name,
  (select jsonb_agg(jsonb_build_object('kind',kind,'config',config) order by sort_order)
   from public.raffle_prizes where raffle_id=r.id),r.id);
 select coalesce(sum((config->>'amount')::numeric),0) into total from public.raffle_prizes where raffle_id=r.id;
 select (value->>'balance')::numeric into bank from public.settings where key='bank' for update;
 if total>0 and (bank is null or bank<total or bank::text in ('NaN','Infinity','-Infinity')) then raise exception 'UML Bank no tiene saldo suficiente para los premios.';end if;
 update public.raffles set participants=(select jsonb_agg(jsonb_build_object('club_id',t.club_id,'club_name',c.name,'manager_id',t.manager_id) order by c.name) from public.season_teams t join public.clubs c on c.id=t.club_id where t.season_id=r.season_id),status='drawn',schedule_failed_at=null,drawn_at=clock_timestamp(),draw_method='Orden aleatorio UUIDv4 de PostgreSQL; sin reemplazo' where id=r.id;
 for pr in select * from public.raffle_prizes where raffle_id=r.id order by sort_order loop
  idx:=idx+1;winner:=team_ids[idx];
  insert into public.raffle_awards(prize_id,raffle_id,season_id,club_id) values(pr.id,r.id,r.season_id,winner) returning id into award;
  if pr.config ? 'amount' then
   perform public.money_move(r.season_id,null,-(pr.config->>'amount')::numeric,'raffle','Sorteo · '||r.name,award);
   perform public.money_move(r.season_id,winner,(pr.config->>'amount')::numeric,'raffle','Sorteo · '||r.name,award);
  end if;
  if pr.kind='player' and pr.config ? 'pes_id' then
   select e.data,e.version_id into d,version from public.option_file_entries e join public.option_file_versions v on v.id=e.version_id where v.status='active' and e.pes_id=(pr.config->>'pes_id')::bigint;
   select * into pl from public.players where option_file_id=(pr.config->>'pes_id')::bigint and not archived for update;
   if pl.id is null then
    insert into public.players(name,position,age,overall,value,pending_club_id,stats,pes2013_cards,option_file_id,option_file_data,option_file_version_id)
    values(d->>'name',d->>'position',(d->>'age')::int,(d->>'overall')::int,(pr.config->>'value')::numeric,winner,public.of_stats(d->'abilities'),d->'cards',(pr.config->>'pes_id')::bigint,d,version) returning * into pl;
   else update public.players set value=(pr.config->>'value')::numeric,number=null,pending_club_id=winner,transfer_listed=false,loan_listed=false where id=pl.id returning * into pl;end if;
   update public.raffle_awards set player_id=pl.id where id=award;
   insert into public.raffle_reserves(award_id,season_id,club_id,player_id) values(award,r.season_id,winner,pl.id);
  end if;
  perform public.community_notice((select manager_id from public.season_teams where season_id=r.season_id and club_id=winner),r.season_id,'prize','Ganaste un premio en '||r.name,'#/s/'||r.season_id||'/premios','prize:'||award);
 end loop;
 perform public.raffle_deliver(r.season_id);return r.id;
end $$;

create or replace function public.raffle_scheduler_ready() returns boolean
language plpgsql stable security definer set search_path=public as $$
declare ready boolean;
begin
 if to_regclass('cron.job') is null then return false;end if;
 select exists(select 1 from cron.job where jobname='uml-raffles-draw' and active
  and schedule='* * * * *' and command='select public.raffle_run_due();') into ready;
 return ready;
end $$;

-- Permitir que se sigan editando los borradores anteriores al requisito de 18 premios.
create or replace function public.raffle_save(p_season uuid,p_name text,p_prizes jsonb,p_id uuid default null)
returns uuid language plpgsql security definer set search_path=public as $$
begin
 if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.';end if;
 perform pg_advisory_xact_lock(13300013);
 if p_id is null or exists(select 1 from public.raffles where id=p_id and required_prizes is not null) then
  raise exception 'Recargá UML para configurar sorteos con 18 premios.';
 end if;
 if jsonb_typeof(p_prizes) is distinct from 'array' or jsonb_array_length(p_prizes)<1
  or jsonb_array_length(p_prizes)>(select count(*) from public.season_teams where season_id=p_season)
  or exists(select 1 from jsonb_array_elements(p_prizes) where value='null'::jsonb) then
  raise exception 'Debe haber entre uno y tantos premios como equipos participantes.';
 end if;
 return public.raffle_save_internal(p_season,p_name,p_prizes,p_id);
end $$;

create or replace function public.raffle_configure(p_season uuid,p_name text,p_prizes jsonb,p_id uuid,p_scheduled_at timestamptz)
returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid;
begin
 if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.';end if;
 perform pg_advisory_xact_lock(13300013);
 if jsonb_typeof(p_prizes) is distinct from 'array' or jsonb_array_length(p_prizes)<>18 then
  raise exception 'El sorteo debe tener 18 lugares para premios.';
 end if;
 if p_scheduled_at is not null then
  if not isfinite(p_scheduled_at) or p_scheduled_at<=clock_timestamp() then
   raise exception 'Elegí una fecha y hora futuras.';
  end if;
  if not public.raffle_scheduler_ready() then raise exception 'Falta habilitar el planificador de sorteos en Supabase.';end if;
  if exists(select 1 from jsonb_array_elements(p_prizes) where value='null'::jsonb)
   or (select count(*) from public.season_teams where season_id=p_season)<>18 then
   raise exception 'Completá los 18 premios y verificá que participen 18 equipos.';
  end if;
 end if;
 rid:=public.raffle_save_internal(p_season,p_name,p_prizes,p_id);
 update public.raffles set scheduled_at=p_scheduled_at,schedule_failed_at=null,required_prizes=18 where id=rid;
 return rid;
end $$;

create or replace function public.raffle_draw(p_id uuid) returns uuid
language plpgsql security definer set search_path=public as $$
begin
 if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.';end if;
 return public.raffle_draw_internal(p_id,false);
end $$;

create or replace function public.raffle_run_due() returns integer
language plpgsql security definer set search_path=public as $$
declare rid uuid; completed integer:=0;
begin
 perform pg_advisory_xact_lock(13300013);
 for rid in select id from public.raffles
  where status='draft' and scheduled_at<=clock_timestamp() and schedule_failed_at is null
  order by scheduled_at,id
 loop
  begin
   perform public.raffle_draw_internal(rid,true);
   completed:=completed+1;
  exception when others then
   update public.raffles set schedule_failed_at=clock_timestamp() where id=rid;
   raise log 'El sorteo programado % requiere revisión: %',rid,sqlerrm;
  end;
 end loop;
 return completed;
end $$;

revoke all on function public.raffle_save_internal(uuid,text,jsonb,uuid),public.raffle_draw_internal(uuid,boolean),
 public.raffle_scheduler_ready(),public.raffle_run_due(),public.raffle_configure(uuid,text,jsonb,uuid,timestamptz)
 from public,anon,authenticated;
grant execute on function public.raffle_configure(uuid,text,jsonb,uuid,timestamptz) to authenticated;

commit;
