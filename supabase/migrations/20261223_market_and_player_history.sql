begin;

alter table public.players add column if not exists release_clause numeric;
alter table public.players drop constraint if exists players_release_clause_check;
alter table public.players add constraint players_release_clause_check
  check (release_clause is null or (release_clause between 1 and 9999999999999 and release_clause = trunc(release_clause)));
alter table public.offers add column if not exists is_release_clause boolean not null default false;

create or replace function public.update_my_player(
  p_player uuid, p_season uuid, p_price numeric, p_number integer, p_transfer boolean, p_loan boolean, p_release_clause numeric
) returns void language plpgsql security definer set search_path=public as $$
begin
  perform pg_advisory_xact_lock(13300013);
  perform public.update_my_player(p_player,p_season,p_price,p_number,p_transfer,p_loan);
  update public.players set release_clause=p_release_clause where id=p_player and loan_from_club_id is null;
  if not found then raise exception 'Solo se puede fijar la cláusula de un jugador propio.'; end if;
end $$;

create or replace function public.pay_release_clause(p_season uuid,p_buyer uuid,p_player uuid,p_amount numeric)
returns uuid language plpgsql security definer set search_path=public as $$
declare s public.seasons; p public.players; offer_id uuid; funds numeric;
begin
  perform pg_advisory_xact_lock(13300013);
  if not coalesce(public.manages_club(p_buyer,p_season),false) then raise exception 'No dirigís ese equipo.'; end if;
  select * into s from public.seasons where id=p_season and status='active' and not historical for update;
  if not found then raise exception 'La temporada no está activa.'; end if;
  select * into p from public.players where id=p_player and not archived and not retired and loan_from_club_id is null for update;
  if not found or p.club_id is null or p.release_clause is null then raise exception 'Este jugador no tiene una cláusula disponible.'; end if;
  if p.release_clause is distinct from p_amount then raise exception 'El importe cambió. Volvé a abrir la cláusula.'; end if;
  if exists(select 1 from public.transfer_queue q where q.player_id=p.id and q.status='pending' and q.kind <> 'training')
    or exists(select 1 from public.auctions a where a.status='open' and (a.player_id=p.id or a.pes_id=p.option_file_id)) then
    raise exception 'El jugador ya está comprometido en otra operación.';
  end if;
  perform public.bank_check_buyer(p_buyer);
  if p_buyer=p.club_id then raise exception 'El jugador ya pertenece a tu club.'; end if;
  if not exists(select 1 from public.season_teams where season_id=p_season and club_id=p.club_id) then
    raise exception 'El club de origen no participa en esta temporada.';
  end if;
  select budget-reserved into funds from public.season_teams where season_id=p_season and club_id=p_buyer for update;
  if not found or funds<p.release_clause then raise exception 'No hay saldo disponible suficiente.'; end if;
  if public.squad_count(p_buyer,p_season)>=(public.season_cfg(p_season)->>'squad_limit')::int then
    raise exception 'No hay cupos disponibles, considerando acuerdos y subastas.';
  end if;
  insert into public.offers(season_id,buyer_club_id,seller_club_id,players_ask,money_give,status,created_by,resolved_at,is_release_clause)
  values(p_season,p_buyer,p.club_id,array[p.id],p.release_clause,'accepted',auth.uid(),now(),true)
  returning id into offer_id;
  update public.season_teams set reserved=reserved+p.release_clause where season_id=p_season and club_id=p_buyer;
  if s.market_open then
    perform public.execute_offer(offer_id);
  else
    insert into public.transfer_queue(season_id,kind,ref_id,club_id) values(p_season,'offer',offer_id,p_buyer);
  end if;
  perform public.community_notice(
    (select manager_id from public.season_teams where season_id=p_season and club_id=p.club_id),
    p_season,'clause',case when s.market_open then 'Cláusula pagada · ' else 'Cláusula en espera · ' end ||p.name,
    '#/s/'||p_season||'/mercado/oferta/'||offer_id,'clause:'||offer_id
  );
  perform public.audit('pay_release_clause','offers',offer_id::text,jsonb_build_object('player_id',p.id,'amount',p.release_clause,'queued',not s.market_open));
  return offer_id;
end $$;

-- Las reservas de cláusula comparten el mismo candado y la misma proyección de cupos que los acuerdos.
create or replace function public.guard_clause_offer() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status <> 'accepted' then return new; end if;
  if exists(select 1 from public.offers o where o.id<>new.id and o.status='accepted'
    and (new.is_release_clause or o.is_release_clause)
    and (o.players_ask||o.players_give) && (new.players_ask||new.players_give)) then
    raise exception 'El jugador ya está comprometido en otro acuerdo.';
  end if;
  return new;
end $$;
drop trigger if exists guard_clause_offer on public.offers;
create trigger guard_clause_offer before insert or update of status on public.offers
for each row execute function public.guard_clause_offer();

create or replace function public.reset_player_release_clause() returns trigger
language plpgsql set search_path=public as $$
begin
  if new.club_id is distinct from old.club_id and old.loan_from_club_id is null and new.loan_from_club_id is null then
    new.release_clause:=null;
  end if;
  return new;
end $$;
drop trigger if exists reset_player_release_clause on public.players;
create trigger reset_player_release_clause before update of club_id on public.players
for each row execute function public.reset_player_release_clause();

create or replace function public.guard_pending_clause_season_close() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if exists(select 1 from public.offers where season_id=old.id and is_release_clause and status='accepted') then
    raise exception 'Quedan cláusulas en espera. Abrí el mercado para ejecutarlas antes de cerrar la temporada.';
  end if;
  return new;
end $$;
drop trigger if exists guard_pending_clause_season_close on public.seasons;
create trigger guard_pending_clause_season_close before update of status on public.seasons
for each row when (old.status is distinct from new.status and new.status='closed')
execute function public.guard_pending_clause_season_close();

create or replace function public.community_offer_notice() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status='pending' then
    perform public.community_notice(
      (select manager_id from public.season_teams where season_id=new.season_id and club_id=new.responder_turn),
      new.season_id,'offer','Tenés una oferta por responder',
      '#/s/'||new.season_id||'/mercado/oferta/'||new.id,'offer:'||new.id
    );
  end if;
  return null;
end $$;

-- Registrar los clubes de cada temporada desde que están en el plantel activo.
create table if not exists public.player_club_history (
  player_id uuid not null references public.players(id) on delete cascade,
  season_id uuid not null references public.seasons(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade,
  last_joined_at timestamptz not null,
  primary key(player_id,season_id,club_id)
);
alter table public.player_club_history enable row level security;
drop policy if exists player_club_history_read on public.player_club_history;
create policy player_club_history_read on public.player_club_history for select using(true);
grant select on public.player_club_history to anon,authenticated;
revoke insert,update,delete,truncate on public.player_club_history from anon,authenticated;

create or replace function public.record_player_club_history() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  insert into public.player_club_history(player_id,season_id,club_id,last_joined_at)
  select new.id,s.id,new.club_id,clock_timestamp()
  from public.seasons s join public.season_teams t on t.season_id=s.id
  where s.status='active' and not s.historical and t.club_id=new.club_id and not new.archived and not new.retired
  on conflict(player_id,season_id,club_id) do update set last_joined_at=excluded.last_joined_at;
  return new;
end $$;
drop trigger if exists record_player_club_history on public.players;
create trigger record_player_club_history after insert or update of club_id on public.players
for each row execute function public.record_player_club_history();

create or replace function public.record_season_club_history() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  insert into public.player_club_history(player_id,season_id,club_id,last_joined_at)
  select p.id,new.id,p.club_id,clock_timestamp()
  from public.players p join public.season_teams t on p.club_id=t.club_id and t.season_id=new.id
  where not p.archived and not p.retired
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists record_season_club_history on public.seasons;
create trigger record_season_club_history after update of status on public.seasons
for each row when (new.status='active' and old.status is distinct from new.status and not new.historical)
execute function public.record_season_club_history();

-- Recuperar solo la evidencia de plantel actual, fotos de cierre y pases ejecutados.
with evidence as (
  select p.id as player_id,s.id as season_id,p.club_id,statement_timestamp() as joined
  from public.players p join public.season_teams t on t.club_id=p.club_id
  join public.seasons s on s.id=t.season_id where s.status='active' and not s.historical and not p.archived and not p.retired
  union all
  select p.id,s.id,(j->>'club_id')::uuid,coalesce(s.closed_at,s.created_at)
  from public.season_snapshots h join public.seasons s on s.id=h.season_id
  cross join lateral jsonb_array_elements(h.players) j join public.players p on p.id=(j->>'id')::uuid
  where j->>'club_id' is not null
  union all
  select p.id,o.season_id,v.club_id,v.joined from public.offers o
  cross join lateral (
    select unnest(o.players_ask) as pid,o.buyer_club_id as club_id,coalesce(o.executed_at,o.created_at) as joined
    union all select unnest(o.players_give),o.seller_club_id,coalesce(o.executed_at,o.created_at)
    union all select unnest(o.players_ask),o.seller_club_id,o.created_at
    union all select unnest(o.players_give),o.buyer_club_id,o.created_at
  ) v join public.players p on p.id=v.pid where o.status='executed'
)
insert into public.player_club_history(player_id,season_id,club_id,last_joined_at)
select e.player_id,e.season_id,e.club_id,max(e.joined)
from evidence e join public.season_teams t on t.season_id=e.season_id and t.club_id=e.club_id
group by e.player_id,e.season_id,e.club_id on conflict do nothing;

create or replace function public.execute_offer(p_offer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.offers%rowtype; pid uuid; bname text; sname text; pname text;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into o from public.offers where id = p_offer for update;
  if o.status <> 'accepted' then return; end if;
  if o.is_release_clause then
    if not exists(select 1 from public.seasons s where s.id=o.season_id and s.status='active' and s.market_open and not s.historical)
      or not exists(select 1 from public.players p where p.id=o.players_ask[1] and p.club_id=o.seller_club_id
        and not p.archived and not p.retired and p.loan_from_club_id is null) then
      raise exception 'La cláusula no se puede ejecutar en el estado actual.';
    end if;
  else
  perform public.bank_trade_check(o.buyer_club_id,o.seller_club_id,o.players_ask,o.players_give,o.money_give,o.money_ask);
  end if;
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
    perform public.money_move(o.season_id, o.buyer_club_id, -o.money_give, 'transfer_out', (case when o.is_release_clause then 'Cláusula' when o.is_loan then 'Cesión' else 'Compra' end) || ' · ' || sname, p_offer);
    perform public.money_move(o.season_id, o.seller_club_id, o.money_give, 'transfer_in', (case when o.is_release_clause then 'Cláusula' when o.is_loan then 'Cesión' else 'Venta' end) || ' · ' || bname, p_offer);
  end if;
  if o.money_ask > 0 then
    perform public.money_move(o.season_id, o.seller_club_id, -o.money_ask, 'transfer_out', 'Intercambio · ' || bname, p_offer);
    perform public.money_move(o.season_id, o.buyer_club_id, o.money_ask, 'transfer_in', 'Intercambio · ' || sname, p_offer);
  end if;
  update public.offers set status = 'executed', executed_at = now() where id = p_offer;
end $$;

revoke all on function public.update_my_player(uuid,uuid,numeric,integer,boolean,boolean,numeric),
  public.pay_release_clause(uuid,uuid,uuid,numeric) from public,anon;
grant execute on function public.update_my_player(uuid,uuid,numeric,integer,boolean,boolean,numeric),
  public.pay_release_clause(uuid,uuid,uuid,numeric) to authenticated;
revoke all on function public.execute_offer(uuid),public.guard_clause_offer(),public.reset_player_release_clause(),
  public.guard_pending_clause_season_close(),public.record_player_club_history(),public.record_season_club_history() from public,anon,authenticated;
do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
    and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='app_notifications') then
    alter publication supabase_realtime add table public.app_notifications;
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
