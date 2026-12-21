begin;

alter table public.offers
  add column if not exists loan_terms text;

alter table public.offers drop constraint if exists offers_loan_terms_check;
alter table public.offers add constraint offers_loan_terms_check
  check (loan_terms is null or (is_loan is true and char_length(loan_terms) <= 1000));

-- Un cliente anterior conserva las condiciones al enviar una contraoferta.
create or replace function public.inherit_offer_loan_terms() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.is_loan and new.parent_offer_id is not null and new.loan_terms is null then
    select loan_terms into new.loan_terms from public.offers where id = new.parent_offer_id;
  end if;
  return new;
end $$;
revoke all on function public.inherit_offer_loan_terms() from public, anon, authenticated;

drop trigger if exists inherit_offer_loan_terms on public.offers;
create trigger inherit_offer_loan_terms before insert on public.offers
for each row execute function public.inherit_offer_loan_terms();

-- Las firmas anteriores siguen disponibles y conservan todas sus validaciones.
create or replace function public.create_offer(
  p_season uuid, p_buyer uuid, p_seller uuid, p_ask uuid[], p_give uuid[],
  p_money_give numeric, p_money_ask numeric, p_is_loan boolean, p_loan_terms text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := public.create_offer(p_season, p_buyer, p_seller, p_ask, p_give, p_money_give, p_money_ask, p_is_loan);
  update public.offers set loan_terms = nullif(btrim(p_loan_terms), '') where id = v_id;
  return v_id;
end $$;

create or replace function public.counter_offer(
  p_offer uuid, p_ask uuid[], p_give uuid[], p_money_give numeric, p_money_ask numeric, p_loan_terms text
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := public.counter_offer(p_offer, p_ask, p_give, p_money_give, p_money_ask);
  update public.offers set loan_terms = nullif(btrim(p_loan_terms), '') where id = v_id;
  return v_id;
end $$;

revoke all on function public.create_offer(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric,boolean,text),
  public.counter_offer(uuid,uuid[],uuid[],numeric,numeric,text) from public, anon;
grant execute on function public.create_offer(uuid,uuid,uuid,uuid[],uuid[],numeric,numeric,boolean,text),
  public.counter_offer(uuid,uuid[],uuid[],numeric,numeric,text) to authenticated;

notify pgrst, 'reload schema';
commit;
