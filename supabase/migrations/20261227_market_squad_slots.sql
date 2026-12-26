-- Permitir negociar y controlar los cupos al confirmar el acuerdo.
begin;

alter table public.offers add column if not exists wait_for_squad_slot boolean not null default false;

create or replace function public.market_missing_slots(p_season uuid,p_club uuid,p_net int) returns int
language sql stable security definer set search_path=public as $$
  select greatest(0,
    greatest(public.squad_count(p_club,p_season),(
      select count(*)::int from public.players where club_id=p_club and not archived and not retired
    )) + p_net - coalesce((public.season_cfg(p_season)->>'squad_limit')::int,32)
  )
$$;

create or replace function public.validate_offer_assets(p_season uuid, p_buyer uuid, p_seller uuid, p_ask uuid[], p_give uuid[], p_money_give numeric, p_money_ask numeric)
returns void language plpgsql security definer set search_path = public as $$
declare pid uuid; bt public.season_teams%rowtype; stt public.season_teams%rowtype;
begin
  if p_buyer = p_seller then raise exception 'No podés negociar con tu propio equipo.'; end if;
  if coalesce(array_length(p_ask,1),0) = 0 and coalesce(array_length(p_give,1),0) = 0 then raise exception 'La oferta tiene que incluir al menos un jugador.'; end if;
  if p_money_give < 0 or p_money_ask < 0 then raise exception 'Monto inválido.'; end if;
  if p_money_give > 0 and p_money_ask > 0 then raise exception 'El dinero va en un solo sentido.'; end if;
  select * into bt from public.season_teams where season_id = p_season and club_id = p_buyer;
  select * into stt from public.season_teams where season_id = p_season and club_id = p_seller;
  if bt.id is null or stt.id is null then raise exception 'Equipo fuera de la temporada.'; end if;
  foreach pid in array p_ask loop
    if not exists (select 1 from public.players where id = pid and club_id = p_seller and not retired and not archived and loan_from_club_id is null) then raise exception 'Un jugador pedido no pertenece al otro equipo (o está cedido).'; end if;
  end loop;
  foreach pid in array p_give loop
    if not exists (select 1 from public.players where id = pid and club_id = p_buyer and not retired and not archived and loan_from_club_id is null) then raise exception 'Un jugador ofrecido no pertenece a tu equipo (o está cedido).'; end if;
  end loop;
  if cardinality(p_ask||p_give)<>(select count(distinct id) from unnest(p_ask||p_give) as selected(id)) then
    raise exception 'No se puede repetir un jugador en la oferta.';
  end if;
  if exists(select 1 from public.offers o where o.season_id=p_season and o.status='accepted'
    and (o.players_ask||o.players_give) && (p_ask||p_give))
    or exists(select 1 from public.transfer_queue q where q.season_id=p_season and q.status='pending'
      and q.kind<>'training' and q.player_id=any(p_ask||p_give))
    or exists(select 1 from public.auctions a where a.status='open' and
      (a.player_id=any(p_ask||p_give) or exists(select 1 from public.players p
        where p.id=any(p_ask||p_give) and p.option_file_id=a.pes_id))) then
    raise exception 'Un jugador ya está comprometido en otra operación.';
  end if;
  if bt.budget - bt.reserved < p_money_give then raise exception 'El comprador no tiene saldo disponible suficiente (%).', bt.budget - bt.reserved; end if;
  if stt.budget - stt.reserved < p_money_ask then raise exception 'El vendedor no tiene saldo disponible suficiente.'; end if;
end $$;

create or replace function public.market_make_offer(
  p_season uuid,p_buyer uuid,p_seller uuid,p_ask uuid[],p_give uuid[],
  p_money_give numeric,p_money_ask numeric,p_is_loan boolean,p_from_seller boolean,
  p_loan_terms text default null,p_loan_half_seasons integer default null
) returns uuid language plpgsql security definer set search_path=public as $$
declare initiator uuid; recipient uuid; offer_id uuid;
begin
  perform pg_advisory_xact_lock(13300013);
  initiator:=case when p_from_seller then p_seller else p_buyer end;
  recipient:=case when p_from_seller then p_buyer else p_seller end;
  if not (public.manages_club(initiator,p_season) or public.is_admin()) then raise exception 'No dirigís ese equipo.'; end if;
  if not exists(select 1 from public.seasons where id=p_season and status='active' and not historical) then
    raise exception 'La temporada no está activa.';
  end if;
  p_ask:=coalesce(p_ask,'{}'); p_give:=coalesce(p_give,'{}');
  p_money_give:=coalesce(p_money_give,0); p_money_ask:=coalesce(p_money_ask,0);
  if p_is_loan and (cardinality(p_ask)<>1 or cardinality(p_give)<>0) then
    raise exception 'Una cesión es por un solo jugador y sin jugadores a cambio.';
  end if;
  perform public.bank_trade_check(p_buyer,p_seller,p_ask,p_give,p_money_give,p_money_ask);
  perform public.validate_offer_assets(p_season,p_buyer,p_seller,p_ask,p_give,p_money_give,p_money_ask);
  insert into public.offers(season_id,buyer_club_id,seller_club_id,players_ask,players_give,money_give,money_ask,
    is_loan,created_by,responder_turn,loan_terms,loan_half_seasons)
  values(p_season,p_buyer,p_seller,p_ask,p_give,p_money_give,p_money_ask,
    p_is_loan,auth.uid(),recipient,nullif(btrim(p_loan_terms),''),p_loan_half_seasons)
  returning id into offer_id;
  return offer_id;
end $$;

create or replace function public.create_offer(p_season uuid,p_buyer uuid,p_seller uuid,p_ask uuid[],p_give uuid[],p_money_give numeric,p_money_ask numeric,p_is_loan boolean default false)
returns uuid language sql security definer set search_path=public as $$
  select public.market_make_offer(p_season,p_buyer,p_seller,p_ask,p_give,p_money_give,p_money_ask,p_is_loan,false)
$$;

create or replace function public.counter_offer(p_offer uuid, p_ask uuid[], p_give uuid[], p_money_give numeric, p_money_ask numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare o public.offers%rowtype; v_id uuid;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into o from public.offers where id = p_offer for update;
  if not found or o.status <> 'pending' then raise exception 'La oferta ya fue resuelta.'; end if;
  if not (public.manages_club(o.responder_turn, o.season_id) or public.is_admin()) then raise exception 'No te toca responder esta oferta.'; end if;
  if not exists(select 1 from public.seasons where id=o.season_id and status='active' and not historical) then
    raise exception 'La temporada no está activa.';
  end if;
  p_ask:=coalesce(p_ask,'{}'); p_give:=coalesce(p_give,'{}');
  p_money_give:=coalesce(p_money_give,0); p_money_ask:=coalesce(p_money_ask,0);
  if o.is_loan and (cardinality(p_ask)<>1 or cardinality(p_give)<>0) then
    raise exception 'Una cesión es por un solo jugador y sin jugadores a cambio.';
  end if;
  -- la contraoferta se expresa siempre desde el punto de vista del comprador original
  perform public.bank_trade_check(o.buyer_club_id,o.seller_club_id,p_ask,p_give,p_money_give,p_money_ask);
  perform public.validate_offer_assets(o.season_id, o.buyer_club_id, o.seller_club_id, p_ask, p_give, p_money_give, p_money_ask);
  update public.offers set status = 'countered', resolved_at = now() where id = p_offer;
  insert into public.offers (season_id, buyer_club_id, seller_club_id, players_ask, players_give, money_give, money_ask, is_loan, created_by, parent_offer_id, responder_turn)
  values (o.season_id, o.buyer_club_id, o.seller_club_id, p_ask, p_give, p_money_give, p_money_ask, o.is_loan, auth.uid(), p_offer,
          case when o.responder_turn = o.seller_club_id then o.buyer_club_id else o.seller_club_id end)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.respond_offer(p_offer uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o public.offers%rowtype; open_mkt boolean; buyer_missing int; seller_missing int;
begin
  perform pg_advisory_xact_lock(13300013);
  select * into o from public.offers where id = p_offer for update;
  if not found or o.status <> 'pending' then raise exception 'La oferta ya fue resuelta.'; end if;
  if not (public.manages_club(o.responder_turn, o.season_id) or public.is_admin()) then raise exception 'No te toca responder esta oferta.'; end if;
  if not p_accept then
    update public.offers set status = 'rejected', resolved_at = now() where id = p_offer; return;
  end if;
  select market_open into open_mkt from public.seasons where id=o.season_id and status='active' and not historical;
  if not found then raise exception 'La temporada no está activa.'; end if;
  perform public.bank_trade_check(o.buyer_club_id,o.seller_club_id,o.players_ask,o.players_give,o.money_give,o.money_ask);
  perform public.validate_offer_assets(o.season_id, o.buyer_club_id, o.seller_club_id, o.players_ask, o.players_give, o.money_give, o.money_ask);
  buyer_missing:=public.market_missing_slots(o.season_id,o.buyer_club_id,cardinality(o.players_ask)-cardinality(o.players_give));
  seller_missing:=public.market_missing_slots(o.season_id,o.seller_club_id,case when o.is_loan then 0 else cardinality(o.players_give)-cardinality(o.players_ask) end);
  if buyer_missing>0 or seller_missing>0 then
    raise exception 'El plantel de % necesita liberar % cupo(s) para confirmar la oferta.',
      (select name from public.clubs where id=case when buyer_missing>0 then o.buyer_club_id else o.seller_club_id end),
      greatest(case when buyer_missing>0 then buyer_missing else seller_missing end,1);
  end if;
  if o.wait_for_squad_slot and not open_mkt then
    raise exception 'La oferta se puede confirmar cuando vuelva a abrir el mercado.';
  end if;
  update public.offers set status = 'accepted', resolved_at = now() where id = p_offer;
  update public.season_teams set reserved = reserved + o.money_give where season_id = o.season_id and club_id = o.buyer_club_id;
  update public.season_teams set reserved = reserved + o.money_ask where season_id = o.season_id and club_id = o.seller_club_id;
  if open_mkt then perform public.execute_offer(p_offer);
  else insert into public.transfer_queue (season_id, kind, ref_id, club_id) values (o.season_id, 'offer', p_offer, o.buyer_club_id); end if;
  perform public.audit('accept_offer', 'offers', p_offer::text, null);
end $$;


-- Las nuevas propuestas guardan si necesitaron cupo al enviarse. No reservan jugadores ni saldo.
create or replace function public.market_mark_offer_slot() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if new.status='pending' then
    new.wait_for_squad_slot:=public.market_missing_slots(new.season_id,new.buyer_club_id,cardinality(new.players_ask)-cardinality(new.players_give))>0
      or public.market_missing_slots(new.season_id,new.seller_club_id,case when new.is_loan then 0 else cardinality(new.players_give)-cardinality(new.players_ask) end)>0;
  end if;
  return new;
end $$;
drop trigger if exists market_mark_offer_slot on public.offers;
create trigger market_mark_offer_slot before insert on public.offers
for each row execute function public.market_mark_offer_slot();

create or replace function public.market_offer_slots(p_offers uuid[])
returns table(offer_id uuid,buyer_missing int,seller_missing int)
language sql stable security definer set search_path=public as $$
  select o.id,public.market_missing_slots(o.season_id,o.buyer_club_id,cardinality(o.players_ask)-cardinality(o.players_give)),
    public.market_missing_slots(o.season_id,o.seller_club_id,case when o.is_loan then 0 else cardinality(o.players_give)-cardinality(o.players_ask) end)
  from public.offers o where o.id=any(p_offers) and o.status='pending' and
    (public.manages_club(o.buyer_club_id,o.season_id) or public.manages_club(o.seller_club_id,o.season_id) or public.is_admin())
$$;

create or replace function public.community_offer_notice() returns trigger
language plpgsql security definer set search_path=public as $$
declare incoming uuid[]; needed int; headline text; player_name text;
begin
  if new.status<>'pending' then return null; end if;
  if new.responder_turn=new.buyer_club_id then
    incoming:=new.players_ask;
    needed:=public.market_missing_slots(new.season_id,new.buyer_club_id,cardinality(new.players_ask)-cardinality(new.players_give));
  else
    incoming:=new.players_give;
    needed:=public.market_missing_slots(new.season_id,new.seller_club_id,case when new.is_loan then 0 else cardinality(new.players_give)-cardinality(new.players_ask) end);
  end if;
  headline:='Tenés una oferta por responder';
  if needed>0 then
    select name into player_name from public.players where id=incoming[1];
    if cardinality(incoming)=1 and player_name is not null then
      headline:='Tenés una oferta para incorporar a '||player_name;
    end if;
    headline:=headline||format('. Liberá %s %s para confirmar.',needed,case when needed=1 then 'cupo' else 'cupos' end);
  end if;
  perform public.community_notice(
    (select manager_id from public.season_teams where season_id=new.season_id and club_id=new.responder_turn),
    new.season_id,'offer',headline,'#/s/'||new.season_id||'/mercado/oferta/'||new.id,'offer:'||new.id
  );
  return null;
end $$;

revoke all on function public.validate_offer_assets(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric),
  public.market_missing_slots(uuid,uuid,int),public.market_mark_offer_slot() from public,anon,authenticated;
revoke all on function public.market_make_offer(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric,boolean,boolean,text,integer),
  public.market_offer_slots(uuid[]) from public,anon;
grant execute on function public.market_make_offer(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric,boolean,boolean,text,integer),
  public.market_offer_slots(uuid[]) to authenticated;

notify pgrst,'reload schema';
commit;
