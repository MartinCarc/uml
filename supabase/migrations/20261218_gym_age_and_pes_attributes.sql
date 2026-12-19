begin;

create or replace function public.apply_edit_benefit(p_season uuid,p_player uuid,p_kind text,p_boost int,p_card text,p_source text,p_award uuid default null) returns uuid language plpgsql security definer set search_path=public as $$
declare pl public.players;a jsonb;cards jsonb;d jsonb;before_d jsonb;after_d jsonb;pos text;v_overall int;grp text;log_id uuid;begin
 select * into pl from public.players where id=p_player and not archived and not retired for update;if not found then raise exception 'Jugador no disponible.';end if;
 perform set_config('uml.benefit_write','true',true);
 before_d:=jsonb_build_object('stats',pl.stats,'overall',pl.overall,'cards',pl.pes2013_cards);
 d:=coalesce(pl.option_file_data,'{}');a:=public.community_abilities(pl.stats);cards:=coalesce(pl.pes2013_cards,'{"playing_styles":[],"special_skills":[]}');v_overall:=pl.overall;
 if p_kind='gym' then
  if pl.position <> 'ARQ' then a := jsonb_set(a, '{GoalKeepingSkill}', '50'::jsonb); end if;
  if p_boost not between 1 and 99 or p_boost is null or exists(select 1 from jsonb_each(a) where value='null'::jsonb or jsonb_typeof(value)<>'number' or ((value#>>'{}')::numeric not between 0 and 99 or (value#>>'{}')::numeric<>trunc((value#>>'{}')::numeric))) then raise exception 'El jugador necesita sus 23 habilidades PES completas.';end if;
  -- Portería forma parte del EDIT, pero solo los arqueros la entrenan.
  select jsonb_object_agg(key, to_jsonb(case
    when key = 'GoalKeepingSkill' and pl.position <> 'ARQ' then (value#>>'{}')::int
    else least(99, (value#>>'{}')::int + p_boost)
  end)) into a from jsonb_each(a);
  pos:=case pl.position when 'ARQ' then 'GK' when 'DFC' then 'CB' when 'LI' then 'LB' when 'LD' then 'RB' when 'MCD' then 'DMF' when 'MC' then 'CMF' when 'MI' then 'LMF' when 'MD' then 'RMF' when 'MCO' then 'AMF' when 'EI' then 'LWF' when 'ED' then 'RWF' when 'SD' then 'SS' when 'DC' then 'CF' end;
  if d->>'position'=pl.position and d->>'source_position' is not null then pos:=d->>'source_position';end if;
  v_overall:=public.of_rating(a,pos);d:=d||jsonb_build_object('abilities',a,'overall',v_overall);
  update public.players set stats=public.of_stats(a),overall=v_overall,option_file_data=case when option_file_data is null then null else d end where id=pl.id;
 elsif p_kind='card' then
  if p_card is null or p_card !~ '^(P(0[1-9]|1[0-8])|S(0[1-9]|1[0-9]|2[0-6]))$' then raise exception 'Tarjeta inválida.';end if;
  grp:=case when left(p_card,1)='P' then 'playing_styles' else 'special_skills' end;
  if cards->grp ? p_card then raise exception 'El jugador ya tiene esa tarjeta.';end if;
  cards:=jsonb_set(cards,array[grp],(select jsonb_agg(c order by c) from(select jsonb_array_elements_text(cards->grp)c union select p_card)c));
  update public.players set pes2013_cards=cards,option_file_data=case when option_file_data is null then null else jsonb_set(option_file_data,'{cards}',cards) end where id=pl.id;
 else raise exception 'Beneficio inválido.';end if;
 select jsonb_build_object('stats',stats,'overall',players.overall,'cards',pes2013_cards) into after_d from public.players where id=pl.id;
 insert into public.edit_changes(season_id,player_id,pes_id,player_name,club_id,club_name,actor_id,actor_name,kind,source,award_id,before_data,after_data,details)
 values(p_season,pl.id,pl.option_file_id,pl.name,pl.club_id,(select name from public.clubs where id=pl.club_id),auth.uid(),(select username from public.profiles where id=auth.uid()),p_kind,p_source,p_award,before_d,after_d,jsonb_build_object('boost',p_boost,'card',p_card,'player_age',pl.age,'max_age',case when p_kind='gym' then case when p_award is null then 26 else (select (p.config->>'max_age')::int from public.raffle_prizes p join public.raffle_awards a on a.prize_id=p.id where a.id=p_award) end else null end)) returning id into log_id;
 perform set_config('uml.benefit_write','',true);return log_id;
end $$;

create or replace function public.train_player(p_season uuid,p_player uuid,p_use_voucher boolean default false) returns void language plpgsql security definer set search_path=public as $$
declare pl public.players;st public.season_teams;used int;lim int;tid uuid;cfg jsonb;begin
 perform pg_advisory_xact_lock(13300013);perform public.community_active(p_season);
 select * into pl from public.players where id=p_player and not archived and not retired for update;
 if not found or pl.club_id is null or pl.loan_from_club_id is not null or not (public.manages_club(pl.club_id,p_season) or public.is_admin()) then raise exception 'Solo podés entrenar jugadores propios.';end if;
 if pl.age is null or pl.age not between 16 and 26 then
  raise exception 'El gimnasio habitual es para jugadores de 16 a 26 años.';
 end if;
 lim := case when pl.age <= 20 then 3 when pl.age <= 23 then 2 else 1 end;
 select count(*) into used from public.player_training where player_id=p_player and season_id=p_season;
 if used>=lim then raise exception 'El jugador alcanzó su límite de entrenamientos.';end if;
 cfg:=public.season_cfg(p_season);select * into st from public.season_teams where season_id=p_season and club_id=pl.club_id for update;
 -- Validar antes de cobrar, incluso con mercado cerrado.
 if exists(select 1 from jsonb_each(public.community_abilities(pl.stats)) where value='null'::jsonb and (key <> 'GoalKeepingSkill' or pl.position = 'ARQ')) then raise exception 'Faltan habilidades PES completas.';end if;
 if p_use_voucher then if st.gym_vouchers<1 then raise exception 'No tenés vales de gimnasio.';end if;update public.season_teams set gym_vouchers=gym_vouchers-1 where id=st.id;
 else
  if st.budget-st.reserved<(cfg->>'gym_cost')::numeric then raise exception 'Saldo insuficiente.';end if;
  perform public.money_move(p_season,pl.club_id,-(cfg->>'gym_cost')::numeric,'gym','Gimnasio · '||pl.name);
  perform public.money_move(p_season,null,(cfg->>'gym_cost')::numeric,'gym','Gimnasio · '||pl.name);
 end if;
 insert into public.player_training(player_id,season_id,club_id,paid_with_voucher,requested_by,requested_name) values(pl.id,p_season,pl.club_id,p_use_voucher,auth.uid(),(select username from public.profiles where id=auth.uid())) returning id into tid;
 if (select market_open from public.seasons where id=p_season) then
  perform public.apply_edit_benefit(p_season,pl.id,'gym',1,null,'Gimnasio habitual');update public.player_training set applied=true where id=tid;
 else insert into public.transfer_queue(season_id,kind,ref_id,club_id,player_id) values(p_season,'training',tid,pl.club_id,pl.id);end if;
end $$;

commit;
