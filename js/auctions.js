/* Subastas públicas: reloj del servidor, reservas y cierre automático en Supabase. */
(() => {
  const {$,S,esc,fmt,rating,positionBadge,pageHead,isAdmin,rpc,toast,err,modal,closeModal}=U;
  let view=null,poll=null,tick=null,busy=false,picker=null;
  const filters=new Map();
  const TZ='America/Argentina/Buenos_Aires';
  const date=value=>value?new Intl.DateTimeFormat('es-AR',{timeZone:TZ,dateStyle:'short',timeStyle:'medium'}).format(new Date(value)):'—';
  const localInput=value=>new Intl.DateTimeFormat('sv-SE',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)).replace(' ','T');
  const iso=value=>new Date(value+'-03:00').toISOString();
  const canSuggest=()=>!!S.myClub && !S.season.historical && ['draft','active'].includes(S.season.status);
  const route=id=>`#/s/${S.sid}/subastas${id?'/'+id:''}`;
  const alive=v=>view===v && location.hash===v.hash && S.sid===v.sid;
  const now=()=>Date.now()+(view?.offset||0);
  const get=id=>view?.lots.find(a=>a.id===id);
  const category=a=>a?.status==='open'?'open':'finished';
  const phase=a=>a.status!=='open'?a.status:now()<new Date(a.starts_at)?'scheduled':now()>=new Date(a.ends_at)?'closing':'live';
  const labels={scheduled:'Programada',live:'En curso',closing:'Plazo terminado · adjudicando',awarded:'Adjudicada',no_bids:'Sin ofertas',cancelled:'Cancelada'};
  U.register('subastas',async id=>{
    S.auctionsTouched=true;
    if(poll)clearInterval(poll);if(tick)clearInterval(tick);
    if(id==='pedidos'){
      view=null;
      return renderSuggestions();
    }
    const v=view={sid:S.sid,hash:location.hash,id:id||null,filter:filters.get(S.sid)||'open',lots:[],feed:{auctions:[],teams:[]},offset:0,loading:false};
    $('#app').innerHTML=pageHead('Subastas',esc(S.season.name),`${S.myClub||isAdmin()?`<a class="btn secondary" href="${route('pedidos')}">Pedidos de jugadores</a>`:''}${isAdmin()&&S.season.status==='active'?'<button id="auction-create">Nueva subasta</button>':''}`)+
      '<div id="auction-service"></div><p class="small muted">Pujas públicas · horarios de Argentina (UTC−3) · prórroga de 5 minutos. El ganador paga al UML Bank al adjudicar, incluso con el mercado cerrado.</p>'+
      '<div class="tabs" id="auction-tabs" aria-label="Estado de las subastas"><button data-au-filter="open">Activas</button><button data-au-filter="finished">Finalizadas</button><button data-au-filter="all">Todas</button></div><div id="auction-list" class="auction-lots"></div>';
    if($('#auction-create'))$('#auction-create').onclick=()=>openPicker();
    document.querySelectorAll('[data-au-filter]').forEach(button=>button.onclick=()=>{
      v.filter=button.dataset.auFilter;
      filters.set(v.sid,v.filter);
      if (v.id && v.filter!=='all' && v.filter!==category(get(v.id))) {
        location.hash=route();
        return;
      }
      renderList(v);
    });
    await refresh(v,true);
    if(!alive(v))return;
    poll=setInterval(()=>{if(!alive(v)){clearInterval(poll);clearInterval(tick);return;}if(!document.hidden)refresh(v);},4000);
    tick=setInterval(()=>{if(!alive(v))return;countdowns(v);updateBid(v);},1000);
  });
  async function refresh(v,initial=false){
    if(!alive(v)||v.loading)return;v.loading=true;
    try{
      const catalogue=await rpc('auction_feed',{p_season:v.sid,p_auction:null});
      if(!alive(v))return;
      const feed=v.id ? await rpc('auction_feed',{p_season:v.sid,p_auction:v.id}) : catalogue;
      if(!alive(v))return;
      v.feed=feed;
      const selected=v.id && feed.auctions[0];
      v.lots=catalogue.auctions.map(a=>selected?.id===a.id ? selected : a);
      if (selected && !v.lots.some(a=>a.id===selected.id)) v.lots.unshift(selected);
      if (selected && v.filter!=='all') {
        v.filter=category(selected);
        filters.set(v.sid,v.filter);
      }
      v.offset=new Date(feed.server_now)-Date.now();
      for(const row of feed.teams){const t=S.seasonTeams.find(t=>t.club_id===row.club_id);if(t){t.budget=row.budget;t.reserved=row.reserved;}}
      $('#auction-service').innerHTML=!feed.automatic_close_ready?'<div class="alert warn">El cierre automático necesita configuración. '+(isAdmin()?'Aplicá la segunda consulta SQL de subastas para activar Supabase Cron.':'Las nuevas pujas están pausadas hasta que el administrador lo habilite.')+'</div>':'';
      if($('#auction-create'))$('#auction-create').disabled=!feed.automatic_close_ready;
      renderList(v);
      countdowns(v);updateBid(v);
    }catch(e){if(alive(v)){const message=esc(e.message||'No se pudo actualizar.');if(initial)$('#auction-list').innerHTML=`<div class="card"><p>${message}</p><p class="small muted">El administrador debe aplicar las consultas nuevas de subastas antes de usar esta sección.</p></div>`;else $('#auction-service').innerHTML=`<div class="alert warn">No se pudo actualizar. Reintentando… ${message}</div>`;}}
    finally{v.loading=false;}
  }
  function status(a){const p=phase(a);return `<span class="badge ${p==='live'?'green':p==='awarded'?'blue':p==='cancelled'?'red':''}">${labels[p]}</span>`;}
  function clock(a){return `<span class="auction-countdown" data-au-clock="${a.id}"></span>`;}
  const player=a=>a.player||a.player_snapshot;
  function staff(a){return isAdmin()&&a.status==='open'?`<div class="row mt">${!a.bid_count&&phase(a)!=='closing'?`<button class="xs secondary" data-au-edit="${a.id}">Editar condiciones</button>`:''}<button class="xs danger" data-au-cancel="${a.id}">Cancelar con motivo</button></div>`:'';}
  function bindStaff(){
    document.querySelectorAll('[data-au-edit]').forEach(b=>b.onclick=()=>conditions(player(get(b.dataset.auEdit)),get(b.dataset.auEdit)));
    document.querySelectorAll('[data-au-cancel]').forEach(b=>b.onclick=()=>cancelModal(get(b.dataset.auCancel)));
  }
  function renderList(v){
    const list=$('#auction-list');
    document.querySelectorAll('[data-au-filter]').forEach(button=>{
      const active=button.dataset.auFilter===v.filter;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    const rows=v.lots.filter(a=>v.filter==='all'||v.filter===category(a));
    const layout=rows.map(a=>a.id).join(',');
    if (list.dataset.layout!==layout) {
      const existingDetail=$('#auction-detail');
      list.dataset.layout=layout;
      list.innerHTML=rows.map(a=>`<article class="auction-lot" data-au-lot="${a.id}"><a class="auction-lot-row" href="${route(a.id===v.id?null:a.id)}" aria-expanded="${a.id===v.id}" ${a.id===v.id?'aria-controls="auction-detail"':''}></a>${a.id===v.id?'<section id="auction-detail" class="auction-expanded"></section>':''}</article>`).join('');
      if (existingDetail && $('#auction-detail')) $('#auction-detail').replaceWith(existingDetail);
      if (!rows.length) list.innerHTML='<div class="empty">No hay subastas en esta lista.</div>';
      if (v.id && !get(v.id)) list.insertAdjacentHTML('afterbegin','<div class="alert warn">Subasta inexistente en esta temporada.</div>');
    }
    [...list.querySelectorAll('.auction-lot-row')].forEach((row,i)=>{
      const a=rows[i], p=player(a);
      const markup=`<span class="auction-lot-player">${U.playerFace(p,36)}<span><strong>${esc(p.name)}</strong><small>${positionBadge(p.position)} ${rating(p.overall,true)} ${status(a)}</small></span></span>
        <span class="auction-lot-price"><small>${a.top_club_id ? 'Mayor oferta' : 'Precio inicial'}</small><strong>${fmt(a.top_club_id ? a.top_amount : a.initial_amount)}</strong></span>
        <span class="auction-lot-leader"><small>Líder</small>${a.top_club_id ? U.clubLabel(a.top_club_id,false) : 'Sin pujas'}</span>
        <span class="auction-lot-time">${clock(a)}<small>${a.bid_count} ${Number(a.bid_count)===1?'puja':'pujas'}</small></span>
        <span class="auction-lot-chevron" aria-hidden="true">⌄</span>`;
      if (row.auctionMarkup!==markup) {
        row.auctionMarkup=markup;
        row.innerHTML=markup;
      }
    });
    if ($('#auction-detail')) renderDetail(v);
    countdowns(v);
  }
  function renderDetail(v){
    const a=v.feed.auctions[0];if(!a){v.profileData=null;$('#auction-detail').innerHTML='<div class="card empty">Subasta inexistente en esta temporada.</div>';return;}
    const p=player(a);
    if(!$('#auction-summary')){
      $('#auction-detail').innerHTML=`
        <div class="auction-fold"><div class="auction-fold-history">
          <div class="tabs auction-detail-tabs" aria-label="Información de la subasta">
            ${[['bids','Pujas públicas'],['events','Historial'],['player','Jugador']].map(([key,label])=>`<button type="button" class="sm${key==='bids'?' active':''}" data-au-detail-tab="${key}" aria-pressed="${key==='bids'}">${label}</button>`).join('')}
          </div>
          <section data-au-detail="bids"><div id="auction-public-bids"></div></section>
          <section data-au-detail="events" hidden><div id="auction-events"></div><div id="auction-summary"></div></section>
          <section data-au-detail="player" hidden><div id="auction-player-profile"></div></section>
        </div><aside class="auction-fold-side"><div id="auction-result"></div><div class="card" id="auction-bidding"></div><div id="auction-staff"></div></aside></div>`;
      const tabs=$('#auction-detail').querySelectorAll('[data-au-detail-tab]');
      const panels=$('#auction-detail').querySelectorAll('[data-au-detail]');
      tabs.forEach(button=>button.onclick=()=>{
        tabs.forEach(tab=>{
          tab.classList.toggle('active',tab===button);
          tab.setAttribute('aria-pressed',String(tab===button));
        });
        panels.forEach(panel=>panel.hidden=panel.dataset.auDetail!==button.dataset.auDetailTab);
      });
      $('#auction-player-profile').innerHTML=U.playerProfile({...p, pes_id:a.pes_id});
      const managed=v.feed.teams.filter(t=>S.user&&t.manager_id===S.user.id);
      $('#auction-bidding').innerHTML=managed.length?`<h3>Presentar una puja</h3><form id="auction-bid-form"><div class="field" ${managed.length===1?'hidden':''}>
        <label for="auction-bid-club">Tu equipo</label><select id="auction-bid-club">${managed.map(t=>U.opt(t.club_id,U.club(t.club_id)?.name||t.name||'Equipo',S.myClub)).join('')}</select></div>
        <p id="auction-minimum" class="small muted"></p>
        <label for="auction-bid-amount">Tu importe</label><div class="auction-bid-fields">${U.numberInput({ id:'auction-bid-amount', step:'1', max:'1000000000000', required:true })}<button id="auction-bid-submit">Confirmar puja</button></div>
        <p id="auction-available" class="auction-wallet small"></p><p id="auction-close-note" class="small muted"></p>
        <p class="small muted">La puja es vinculante. Si vas ganando, se reserva el dinero y un cupo. Al adjudicar se cobra de inmediato.</p>
        <p id="auction-bid-state" class="small muted mt" role="status"></p></form>`:'<h3>Participar</h3><p class="muted">'+(!S.user?'<a href="#/login">Ingresá</a> con la cuenta del DT para pujar.':'Solo el DT asignado a un equipo en esta temporada puede pujar.')+'</p>';
      if($('#auction-bid-form')){
        $('#auction-bid-club').onchange=()=>updateBid(v);
        $('#auction-bid-form').onsubmit=e=>submitBid(e,v);
      }
    }
    const profileData = JSON.stringify(p);
    if(v.profileData && v.profileData!==profileData){
      const host=$('#auction-player-profile');
      const selected=host.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
      const updated=document.createElement('div');
      updated.innerHTML=U.playerProfile({...p, pes_id:a.pes_id});
      for(const selector of ['.player-profile-header','.player-profile-layout']){
        host.querySelector(selector).replaceWith(updated.querySelector(selector));
      }
      [...host.querySelectorAll('[role="tab"]')].find(tab=>tab.textContent===selected)?.click();
    }
    v.profileData=profileData;
    $('#auction-summary').innerHTML=`<div class="card mt"><div class="row between mb"><h3>Estado de la subasta</h3>${status(a)}</div>
      <div class="grid auction-terms"><div><b>Inicio</b><p class="small">${date(a.starts_at)}</p></div><div><b>Cierre actual</b><p class="small">${date(a.ends_at)}</p></div><div><b>Incremento mínimo</b><p>${fmt(a.min_increment)}</p></div></div>
      <p class="small muted">Cada oferta válida en los últimos 5 minutos deja nuevamente 5 minutos para responder. Horarios de Argentina.</p></div>`;
    $('#auction-result').innerHTML=a.status==='awarded'? `<div class="alert ok">Adjudicada a <b>${esc(a.top_club)}</b> por ${fmt(a.top_amount)}. El pago al UML Bank ya fue registrado. ${a.queue_pending?'La incorporación espera la apertura del mercado; no se volverá a cobrar.':a.delivered?'El jugador ya se incorporó al equipo.':'La incorporación ya fue procesada.'}</div>` :
      a.status==='no_bids'?'<p>Finalizó sin ofertas. No hubo cobros ni incorporación.</p>' :
      a.status==='cancelled'?`<p>Motivo de cancelación: ${esc(a.cancel_reason)}</p>` :
      a.closing_error?`<div class="alert warn">El cierre requiere revisión administrativa.${isAdmin()?'<br>'+esc(a.closing_error):''}</div>`:'';
    $('#auction-staff').innerHTML=staff(a);
    if ($('#auction-close-note')) $('#auction-close-note').textContent='Cierre: '+date(a.ends_at)+'. Si hay una puja válida en los últimos 5 minutos, el reloj vuelve a 5:00.';
    const active = a.status==='open';
    const publicBids = active ? v.feed.bids.slice(0,5) : v.feed.bids;
    $('#auction-public-bids').innerHTML=`<div class="row between mb"><strong>${active?'Últimas 5 pujas':'Historial completo de pujas'}</strong><span class="small muted">${active?`${publicBids.length} de ` : ''}${v.feed.bids.length} pujas</span></div>`+
      (publicBids.length ? `<ol class="auction-bid-history">${publicBids.map(b=>`<li><div><b>${esc(b.club_name)}</b><small>${esc(b.manager_name)} · ${date(b.placed_at)}</small></div><strong class="money">${fmt(b.amount)}</strong></li>`).join('')}</ol>` : '<p class="muted">Todavía no hay ofertas.</p>');
    $('#auction-bidding').hidden=!active;
    const events={created:'Publicación',edited:'Condiciones editadas',extended:'Prórroga de 5 minutos',cancelled:'Cancelación',awarded:'Adjudicación y pago al UML Bank',no_bids:'Cierre sin ofertas',close_error:'Cierre en revisión'};
    $('#auction-events').innerHTML=v.feed.events.map(e=>`<div class="list-item"><div><b>${events[e.kind]||esc(e.kind)}</b>${e.kind==='extended'?'<div class="small">Nuevo cierre: '+date(e.details.ends_at)+'</div>':''}${e.kind==='cancelled'?'<div class="small">'+esc(e.details.reason)+'</div>':''}</div><span class="tiny muted">${date(e.created_at)}</span></div>`).join('');
    bindStaff();
  }
  function countdowns(v){
    document.querySelectorAll('[data-au-clock]').forEach(el=>{
      const a=get(el.dataset.auClock);if(!a)return;
      const p=phase(a);if(!['scheduled','live'].includes(p)){el.classList.remove('is-urgent');el.textContent=labels[p];return;}
      let seconds=Math.max(0,Math.ceil((new Date(p==='scheduled'?a.starts_at:a.ends_at)-now())/1000));
      const days=Math.floor(seconds/86400);seconds%=86400;const hours=Math.floor(seconds/3600);seconds%=3600;const minutes=Math.floor(seconds/60);seconds%=60;
      el.classList.toggle('is-urgent',p==='live'&&new Date(a.ends_at)-now()<=300000);
      el.textContent=(p==='scheduled'?'Comienza en ':'Cierra en ')+(days?days+' d ':'')+[hours,minutes,seconds].map(n=>String(n).padStart(2,'0')).join(':');
    });
  }
  function updateBid(v){
    const button=$('#auction-bid-submit');if(!button||!alive(v))return;
    const a=v.feed.auctions[0],team=v.feed.teams.find(t=>t.club_id===$('#auction-bid-club').value);if(!a||!team)return;
    const minimum=a.top_club_id?Number(a.top_amount)+Number(a.min_increment):Number(a.initial_amount);
    const amount = $('#auction-bid-amount');
    if (amount.min !== String(minimum)) {
      amount.min = String(minimum);
      amount.placeholder = minimum.toLocaleString('es-AR', { useGrouping: 'always' });
      U.validateNumberInput(amount);
    }
    $('#auction-minimum').textContent='Mínimo '+fmt(minimum)+' · Incremento '+fmt(a.min_increment);
    $('#auction-available').textContent='Saldo libre: '+fmt(Number(team.budget)-Number(team.reserved))+(a.top_club_id===team.club_id?' · Tu reserva en esta subasta: '+fmt(a.top_amount):'')+' · Cupos libres: '+Math.max(0,Number(team.limit)-Number(team.count));
    button.disabled=busy||phase(a)!=='live'||!v.feed.automatic_close_ready;
    $('#auction-bid-state').textContent=phase(a)==='live'?'':labels[phase(a)];
  }
  async function submitBid(event,v){
    event.preventDefault();if(busy||!alive(v))return;busy=true;updateBid(v);
    try{
      const result=await rpc('auction_bid',{p_auction:v.id,p_club:$('#auction-bid-club').value,p_amount:Number(U.numberValue($('#auction-bid-amount')))});
      if(!alive(v))return;
      $('#auction-bid-amount').value='';U.validateNumberInput($('#auction-bid-amount'));toast(result.extended?'Puja registrada · prórroga de 5 minutos':'Puja registrada','ok');await refresh(v);
    }catch(e){err(e);if(alive(v))await refresh(v);}finally{busy=false;if(alive(v))updateBid(v);}
  }
  async function renderSuggestions(){
    const sid=S.sid, hash=location.hash;
    const current=()=>S.sid===sid && location.hash===hash;
    const back=`<a class="btn secondary" href="${route()}">Volver a Subastas</a>`;
    $('#app').innerHTML=pageHead('Pedidos de jugadores',esc(S.season.name),back)+
      `<div class="card"><p>Proponé un jugador del Option File vigente para que los administradores lo consideren en una futura subasta. Enviar un pedido no cuesta dinero ni reserva un cupo.</p>
        ${canSuggest()?'<button id="auction-suggest-open">Sugerir jugador</button>':''}<div class="loading" id="auction-suggestion-list">Cargando pedidos…</div></div>`;
    const suggest=$('#auction-suggest-open');
    if(suggest)suggest.onclick=()=>openPicker(true);
    const host=$('#auction-suggestion-list');
    if(!S.myClub&&!isAdmin()){
      host.className='muted';
      host.textContent='Los DT asignados pueden consultar los pedidos de su club.';
      return;
    }
    try{
      const rows=await rpc('auction_suggestion_list',{p_season:sid});
      if(!current()||!host.isConnected)return;
      const canReview=isAdmin()&&!S.season.historical&&S.season.status!=='closed';
      const canPublish=canReview&&S.season.status==='active';
      const stateLabel={pending:'Pendiente',dismissed:'Descartado',published:'Subasta publicada'};
      host.className='';
      host.innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>Jugador</th><th>Club</th><th>Fecha</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${rows.map(r=>`<tr><td><b>${esc(r.player_name)}</b><div class="small muted">ID: ${esc(r.pes_id)}</div></td>
        <td>${esc(r.club_name)}</td><td>${date(r.requested_at)}</td><td>${stateLabel[r.status]}${r.status==='pending'&&r.unavailable?`<div class="small muted">${esc(r.unavailable)}</div>`:''}</td>
        <td><div class="row">${r.auction_id?`<a href="${route(r.auction_id)}">Ver subasta</a>`:
          r.status==='pending'&&canReview?`${canPublish&&!r.unavailable?`<button type="button" class="sm" data-au-suggestion-publish="${esc(r.id)}">Preparar subasta</button>`:''}
          <button type="button" class="sm secondary" data-au-suggestion-dismiss="${esc(r.id)}">Descartar</button>`:''}</div></td></tr>`).join('')}</tbody></table></div>`:
        '<p class="muted mt">Todavía no hay pedidos.</p>';
      host.querySelectorAll('[data-au-suggestion-publish]').forEach(button=>button.onclick=()=>{
        const row=rows.find(r=>r.id===button.dataset.auSuggestionPublish);
        conditions({pes_id:row.pes_id,name:row.player_name});
      });
      host.querySelectorAll('[data-au-suggestion-dismiss]').forEach(button=>button.onclick=()=>U.confirmDo('¿Descartar este pedido?',async()=>{
        button.disabled=true;
        try{
          await rpc('auction_suggestion_dismiss',{p_season:sid,p_id:button.dataset.auSuggestionDismiss});
          toast('Pedido descartado','ok');
          if(current())await renderSuggestions();
        }finally{button.disabled=false;}
      }));
    }catch(e){
      if(current()&&host.isConnected){
        host.className='alert warn';
        host.textContent=e.message||'No se pudieron cargar los pedidos.';
      }
    }
  }
  async function openPicker(suggestion=false){
    try{
      if(suggestion?!canSuggest():!isAdmin())return;
      const state=picker={page:0,request:0,rows:[],suggestion,sid:S.sid,club:S.myClub,hash:location.hash};
      const facets=await rpc('of_facets',{});
      if(picker!==state||location.hash!==state.hash)return;
      modal(`<h2>${suggestion?'Sugerir jugador para subasta':'Seleccionar jugador del Option File'}</h2><form id="auction-search" class="of-filters mb"><div class="field"><label for="auction-search-name">Nombre o ID</label><input id="auction-search-name"></div><div class="field"><label for="auction-search-team">Equipo del EDIT</label><select id="auction-search-team"><option value="">Todos</option>${(facets.teams||[]).filter(Boolean).map(t=>U.opt(t,t,'')).join('')}</select></div><button class="secondary">Buscar</button></form><div id="auction-candidates"></div>`,true);
      $('#auction-search').onsubmit=e=>{e.preventDefault();state.page=0;searchCandidates();};await searchCandidates();
    }catch(e){err(e);}
  }
  async function sendSuggestion(button,state,player){
    if(button.disabled||location.hash!==state.hash)return;
    button.disabled=true;
    try{
      const created=await rpc('auction_suggest',{p_season:state.sid,p_club:state.club,p_pes_id:player.pes_id});
      toast(created?'Pedido enviado a los administradores':'Tu club ya sugirió a este jugador',created?'ok':'');
      if(location.hash===state.hash){
        if(document.contains(button))closeModal();
        await renderSuggestions();
      }
    }catch(e){err(e);}
    finally{button.disabled=false;}
  }
  async function searchCandidates(){
    const state=picker,host=$('#auction-candidates');if(!state||!host)return;
    const id=++state.request;host.innerHTML='<div class="loading">Buscando jugadores…</div>';
    try{
      const search={p_search:$('#auction-search-name').value.trim(),p_team:$('#auction-search-team').value,p_page:state.page};
      const data=state.suggestion
        ? await rpc('auction_suggestion_candidates',{p_season:state.sid,...search})
        : await rpc('auction_candidates',search);
      if(picker!==state||id!==state.request||!document.contains(host))return;
      state.rows=data.players;
      host.innerHTML=data.version_id?`<div class="table-wrap"><table><thead><tr><th>Jugador / ID</th><th>Pos</th><th>Media</th><th></th></tr></thead><tbody>${data.players.map(p=>`<tr><td><b>${U.playerLabel(p)}</b><div class="tiny muted">ID: ${p.pes_id} · ${esc(p.edit_team)||'Sin equipo en EDIT'}</div>${p.unavailable?'<div class="small muted">'+esc(p.unavailable)+'</div>':''}</td><td>${positionBadge(p.position)}</td><td>${rating(p.overall,true)}</td><td><button class="sm" data-au-pick="${p.pes_id}" ${p.unavailable?'disabled':''}>${state.suggestion?'Enviar pedido':'Elegir'}</button></td></tr>`).join('')}</tbody></table></div><div class="of-pagination"><button id="auction-pick-prev" class="secondary sm" ${state.page?'':'disabled'}>Anterior</button><span class="small">Página ${state.page+1}</span><button id="auction-pick-next" class="secondary sm" ${data.players.length===20?'':'disabled'}>Siguiente</button></div>`:'<p class="empty">Primero cargá una versión del Option File.</p>';
      if($('#auction-pick-prev')){$('#auction-pick-prev').onclick=()=>{state.page--;searchCandidates();};$('#auction-pick-next').onclick=()=>{state.page++;searchCandidates();};}
      host.querySelectorAll('[data-au-pick]').forEach(button=>button.onclick=()=>{
        const picked=state.rows.find(p=>Number(p.pes_id)===Number(button.dataset.auPick));
        if(!picked)return;
        if(state.suggestion)sendSuggestion(button,state,picked);
        else conditions(picked);
      });
    }catch(e){if(document.contains(host))host.innerHTML='<p class="alert warn">'+esc(e.message)+'</p>';}
  }
  function conditions(p,a=null){
    if(!isAdmin())return;
    const serverNow=now(),sid=S.sid,hash=location.hash;
    modal(`<h2>${a?'Editar condiciones':'Nueva subasta'}</h2><p><b>${U.playerLabel(p)}</b> · ID: ${p.pes_id||a?.pes_id}</p><form id="auction-save-form"><div class="fields"><div><label>Precio inicial</label>${U.numberInput({ name: 'initial', min: '1', max: '1000000000000', step: '1', required: true, value: a?a.initial_amount:'' })}</div><div><label>Incremento mínimo</label>${U.numberInput({ name: 'increment', min: '1', max: '1000000000000', step: '1', required: true, value: a?a.min_increment:'' })}</div></div><div class="fields"><div><label>Inicio · hora de Argentina</label><input name="starts" type="datetime-local" required value="${localInput(a?a.starts_at:serverNow+60000)}"></div><div><label>Cierre · hora de Argentina</label><input name="ends" type="datetime-local" required value="${localInput(a?a.ends_at:serverNow+3600000)}"></div></div><p class="small muted">El cierre se prorroga hasta 5 minutos después de cada puja válida en los últimos 5 minutos. Las condiciones no se pueden editar después de la primera oferta.</p><div class="row"><button>${a?'Guardar condiciones':'Publicar subasta'}</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div></form>`);
    $('#auction-save-form').onsubmit=async e=>{
      e.preventDefault();if(location.hash!==hash)return;const button=e.submitter;button.disabled=true;
      try{
        const data=U.numericFormData(e.target),id=await rpc('auction_save',{p_season:sid,p_pes_id:p.pes_id||a.pes_id,p_initial:Number(data.get('initial')),p_increment:Number(data.get('increment')),p_starts:iso(data.get('starts')),p_ends:iso(data.get('ends')),p_id:a?.id||null});
        closeModal();toast(a?'Condiciones guardadas':'Subasta publicada','ok');if(location.hash===route(id))await refresh(view);else location.hash=route(id);
      }catch(x){err(x);if(document.contains(button))button.disabled=false;}
    };
  }
  function cancelModal(a){
    if(!isAdmin()||!a)return;
    modal(`<h2>Cancelar subasta</h2><p>${U.playerLabel(player(a))}. Se liberará la reserva del líder y el historial se conservará.</p><form id="auction-cancel-form"><div class="field"><label>Motivo de la cancelación</label><textarea name="reason" required minlength="3" maxlength="500"></textarea></div><div class="row"><button class="danger">Confirmar cancelación</button><button type="button" class="secondary" onclick="U.closeModal()">Volver</button></div></form>`);
    $('#auction-cancel-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{await rpc('auction_cancel',{p_auction:a.id,p_reason:new FormData(e.target).get('reason')});closeModal();toast('Subasta cancelada y reserva liberada','ok');if(view&&alive(view))await refresh(view);}catch(x){err(x);if(document.contains(b))b.disabled=false;}};
  }
})();
