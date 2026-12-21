begin;

alter table public.seasons add column if not exists loan_midpoint_opened_at timestamptz;
alter table public.offers
  add column if not exists loan_half_seasons integer,
  add column if not exists loan_return_phase text,
  add column if not exists loan_returned_at timestamptz;
alter table public.players
  add column if not exists loan_offer_id uuid references public.offers(id) on delete set null;
alter table public.offers drop constraint if exists offers_loan_duration_check;
alter table public.offers add constraint offers_loan_duration_check check (
  (loan_half_seasons is null or (is_loan and loan_half_seasons in (1, 2)))
  and (loan_return_phase is null or (loan_half_seasons is not null and loan_return_phase in ('midpoint', 'closing', 'next_midpoint')))
);
create index if not exists players_loan_offer_idx on public.players(loan_offer_id) where loan_offer_id is not null;

-- Un cliente anterior puede contraofertar sin borrar el plazo acordado.
create or replace function public.inherit_offer_loan_terms() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.is_loan and new.parent_offer_id is not null then
    select coalesce(new.loan_terms, loan_terms), coalesce(new.loan_half_seasons, loan_half_seasons)
      into new.loan_terms, new.loan_half_seasons
    from public.offers where id = new.parent_offer_id;
  end if;
  return new;
end $$;

create or replace function public.create_offer(
  p_season uuid, p_buyer uuid, p_seller uuid, p_ask uuid[], p_give uuid[],
  p_money_give numeric, p_money_ask numeric, p_is_loan boolean, p_loan_terms text, p_loan_half_seasons integer
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_is_loan is distinct from true or p_loan_half_seasons is null or p_loan_half_seasons not in (1, 2) then
    raise exception 'Elegí una duración de media temporada o una temporada.';
  end if;
  v_id := public.create_offer(p_season, p_buyer, p_seller, p_ask, p_give, p_money_give, p_money_ask, p_is_loan, p_loan_terms);
  update public.offers set loan_half_seasons = p_loan_half_seasons where id = v_id;
  return v_id;
end $$;

create or replace function public.counter_offer(
  p_offer uuid, p_ask uuid[], p_give uuid[], p_money_give numeric, p_money_ask numeric,
  p_loan_terms text, p_loan_half_seasons integer
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_loan_half_seasons is null or p_loan_half_seasons not in (1, 2) then
    raise exception 'Elegí una duración de media temporada o una temporada.';
  end if;
  if cardinality(p_ask) is distinct from 1 or coalesce(cardinality(p_give),0) <> 0 then
    raise exception 'Una cesión es por un solo jugador y sin jugadores a cambio.';
  end if;
  v_id := public.counter_offer(p_offer, p_ask, p_give, p_money_give, p_money_ask, p_loan_terms);
  update public.offers set loan_half_seasons = p_loan_half_seasons where id = v_id;
  return v_id;
end $$;

-- Fijar el vencimiento al ejecutar el acuerdo, incluida la cola del mercado.
create or replace function public.schedule_player_loan() returns trigger
language plpgsql security definer set search_path = public as $$
declare at_midpoint boolean;
begin
  if cardinality(new.players_ask) <> 1 or cardinality(new.players_give) <> 0 then
    raise exception 'Una cesión es por un solo jugador y sin jugadores a cambio.';
  end if;
  select loan_midpoint_opened_at is not null into at_midpoint from public.seasons where id = new.season_id;
  new.loan_return_phase := case
    when not at_midpoint and new.loan_half_seasons = 1 then 'midpoint'
    when at_midpoint and new.loan_half_seasons = 2 then 'next_midpoint'
    else 'closing'
  end;
  update public.players set loan_offer_id = new.id
  where id = new.players_ask[1] and club_id = new.buyer_club_id and loan_from_club_id = new.seller_club_id;
  if not found then raise exception 'No se pudo registrar la devolución del jugador cedido.'; end if;
  return new;
end $$;

drop trigger if exists schedule_player_loan on public.offers;
create trigger schedule_player_loan before update of status on public.offers
for each row when (old.status='accepted' and new.status='executed' and new.loan_half_seasons is not null)
execute function public.schedule_player_loan();

-- El dueño conserva el lugar del jugador que deberá recibir de vuelta.
create or replace function public.squad_count(p_club uuid,p_season uuid) returns int
language sql stable security definer set search_path=public as $$
 select (select count(*) from public.players p where not p.archived and not p.retired and (
    public.auction_projected_owner(p.id,p_season)=p_club
    or (p.loan_from_club_id=p_club and p.loan_offer_id is not null)
    or exists(select 1 from public.offers o where o.season_id=p_season and o.status='accepted'
      and o.seller_club_id=p_club and o.loan_half_seasons is not null and p.id=any(o.players_ask))
  ))::int
  +(select count(*) from public.auctions a where a.season_id=p_season and a.status='open' and a.top_club_id=p_club)::int
$$;

create or replace function public.return_player_loans(p_season uuid, p_closing boolean)
returns integer language plpgsql security definer set search_path=public as $$
declare loan record; returned integer:=0;
begin
  for loan in
    select p.id as player_id, p.loan_from_club_id as owner_id, o.id as offer_id
    from public.players p join public.offers o on o.id=p.loan_offer_id
    join public.seasons origin on origin.id=o.season_id
    where not p.archived and not p.retired and p.loan_from_club_id is not null
      and o.status='executed' and o.loan_returned_at is null and not origin.historical
      and (
        (o.season_id=p_season and (o.loan_return_phase='midpoint' or (p_closing and o.loan_return_phase='closing')))
        or (o.season_id<>p_season and origin.status='closed' and o.loan_return_phase='next_midpoint')
      )
    order by p.id for update of p, o
  loop
    -- Liberar la reserva contractual antes de que el control de cupo cuente la vuelta.
    update public.players set loan_offer_id=null where id=loan.player_id;
    update public.players set club_id=loan.owner_id, loan_from_club_id=null where id=loan.player_id;
    update public.offers set loan_returned_at=now() where id=loan.offer_id;
    returned:=returned+1;
  end loop;
  return returned;
end $$;

create or replace function public.open_player_midseason_market(p_season uuid, p_label text)
returns integer language plpgsql security definer set search_path=public as $$
declare returned integer;
begin
  if not coalesce(public.is_admin(),false) then raise exception 'Solo administradores.'; end if;
  perform pg_advisory_xact_lock(13300013);
  update public.seasons set loan_midpoint_opened_at=clock_timestamp()
  where id=p_season and status='active' and not historical and loan_midpoint_opened_at is null;
  if not found then raise exception 'La temporada debe estar activa y la mitad de temporada se registra una sola vez.'; end if;
  returned:=public.return_player_loans(p_season,false);
  perform public.audit('loan_midpoint_market','seasons',p_season::text,jsonb_build_object('returned',returned));
  return public.set_market(p_season,true,p_label);
end $$;

-- Proteger el acuerdo si se intenta borrar la temporada donde nació la cesión.
create or replace function public.guard_player_loan_season_delete() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if exists(select 1 from public.players p join public.offers o on o.id=p.loan_offer_id
    where o.season_id=old.id and p.loan_from_club_id is not null and not p.archived and not p.retired) then
    raise exception 'La temporada tiene cesiones vigentes.';
  end if;
  return old;
end $$;
drop trigger if exists guard_player_loan_season_delete on public.seasons;
create trigger guard_player_loan_season_delete before delete on public.seasons
for each row execute function public.guard_player_loan_season_delete();

create or replace function public.close_season_before_auctions(p_season uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg jsonb; worst record; fine numeric; v_retired int; result jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  perform 1 from public.seasons where id = p_season for update;
  if (select status from public.seasons where id = p_season) <> 'active' then raise exception 'La temporada no está activa.'; end if;
  perform public.capture_season_snapshot(p_season);
  cfg := public.season_cfg(p_season);
  -- Multa de fair play: equipo(s) con más puntos de tarjetas
  fine := (cfg->>'fairplay_fine')::numeric;
  for worst in
    with pts as (
      select e.club_id, sum(case when e.type = 'yellow' then (cfg->>'yellow_points')::int when e.type in ('red','second_yellow') then (cfg->>'red_points')::int else 0 end) p
      from public.match_events e join public.matches m on m.id = e.match_id join public.competitions c on c.id = m.competition_id
      where c.season_id = p_season group by e.club_id)
    select * from pts where p = (select max(p) from pts) and p > 0
  loop
    perform public.money_move(p_season, worst.club_id, -fine, 'fine', 'Multa de fair play (' || worst.p || ' puntos de tarjetas)');
    perform public.money_move(p_season, null, fine, 'fine', 'Multa de fair play · ' || (select name from public.clubs where id = worst.club_id));
    result := result || jsonb_build_object('fairplay_fined', (select name from public.clubs where id = worst.club_id));
  end loop;
  -- La foto histórica refleja el plantel anterior a las devoluciones.
  result := result || jsonb_build_object('loans_returned', public.return_player_loans(p_season,true));
  -- Las cesiones de clientes anteriores conservan su vencimiento original.
  update public.players set club_id = loan_from_club_id, loan_from_club_id = null where loan_from_club_id is not null and loan_offer_id is null and not archived;
  -- Edad +1 y retiros
  update public.players set age = age + 1 where not archived and not retired;
  update public.players set retired = true, retired_season_id = p_season, club_id = null, number = null, loan_offer_id = null, loan_from_club_id = null where not archived and not retired and age >= (cfg->>'retire_age')::int;
  get diagnostics v_retired = row_count;
  result := result || jsonb_build_object('retired', v_retired);
  update public.seasons set status = 'closed', closed_at = now(), market_open = false where id = p_season;
  perform public.audit('close_season', 'seasons', p_season::text, result);
  return result;
end $$;

revoke all on function public.schedule_player_loan(), public.return_player_loans(uuid,boolean),
  public.guard_player_loan_season_delete(), public.close_season_before_auctions(uuid)
  from public,anon,authenticated;
revoke all on function public.create_offer(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric,boolean,text,integer),
  public.counter_offer(uuid,uuid[],uuid[],numeric,numeric,text,integer), public.open_player_midseason_market(uuid,text)
  from public,anon;
grant execute on function public.create_offer(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric,boolean,text,integer),
  public.counter_offer(uuid,uuid[],uuid[],numeric,numeric,text,integer), public.open_player_midseason_market(uuid,text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
