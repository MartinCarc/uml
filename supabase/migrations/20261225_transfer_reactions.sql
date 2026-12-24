-- Reacciones públicas en pases ejecutados. Cada DT puede mantener una por pase.
begin;

create table if not exists public.transfer_reactions (
  offer_id uuid not null references public.offers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('👍','👎','👏','🔥','💸','💨','😂','😭','😡')),
  primary key (offer_id, user_id)
);
alter table public.transfer_reactions enable row level security;
revoke all on public.transfer_reactions from public, anon, authenticated;

create or replace function public.transfer_reaction_totals(p_offers uuid[])
returns table (offer_id uuid, counts jsonb, mine text, can_react boolean)
language plpgsql security definer set search_path=public as $$
begin
  if cardinality(p_offers)>40 then raise exception 'Consultá hasta 40 pases por vez.';end if;
  return query
    select o.id, coalesce(totals.counts,'{}'::jsonb), totals.mine,
      exists (select 1 from public.season_teams st where st.season_id=o.season_id and st.manager_id=auth.uid())
    from public.offers o
    cross join lateral (
      select jsonb_object_agg(grouped.emoji,grouped.total) as counts,
             max(grouped.emoji) filter (where grouped.is_mine) as mine
      from (
        select r.emoji,count(*) as total,bool_or(r.user_id=auth.uid()) as is_mine
        from public.transfer_reactions r
        where r.offer_id=o.id group by r.emoji
      ) grouped
    ) totals
    where o.id=any(p_offers) and o.status='executed';
end $$;

create or replace function public.transfer_reaction_set(p_offer uuid,p_emoji text)
returns table (offer_id uuid, counts jsonb, mine text, can_react boolean)
language plpgsql security definer set search_path=public as $$
declare
  dt uuid:=auth.uid();
  season uuid;
begin
  if dt is null then raise exception 'Ingresá como DT para reaccionar.';end if;
  select o.season_id into season from public.offers o where o.id=p_offer and o.status='executed' for share;
  if not found then raise exception 'Solo podés reaccionar a pases concretados.';end if;
  perform 1 from public.season_teams st where st.season_id=season and st.manager_id=dt for share;
  if not found then raise exception 'Solo los DT de esta temporada pueden reaccionar.';end if;

  if p_emoji is null then
    delete from public.transfer_reactions r where r.offer_id=p_offer and r.user_id=dt;
  else
    if p_emoji not in ('👍','👎','👏','🔥','💸','💨','😂','😭','😡') then raise exception 'Reacción inválida.';end if;
    insert into public.transfer_reactions (offer_id,user_id,emoji) values (p_offer,dt,p_emoji)
    on conflict on constraint transfer_reactions_pkey do update set emoji=excluded.emoji;
  end if;
  return query select * from public.transfer_reaction_totals(array[p_offer]);
end $$;

revoke all on function public.transfer_reaction_totals(uuid[]),public.transfer_reaction_set(uuid,text)
  from public,anon,authenticated;
grant execute on function public.transfer_reaction_totals(uuid[]) to anon,authenticated;
grant execute on function public.transfer_reaction_set(uuid,text) to authenticated;

commit;
