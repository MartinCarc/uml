/* Comunidad UML: Inicio, presencia, avisos, sorteos/vales, EDIT y calendario. */
(() => {
 const {S,$,esc,fmt,toast,err,rpc,modal,closeModal,isAdmin}=U;
 const sb=()=>U.client(),q=async x=>{const r=await x;if(r.error)throw r.error;return r.data;};
 const link=(page,id='')=>`#/s/${S.sid}/${page}${id?'/'+id:''}`;
 const date=x=>x?new Date(x).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'}):'—';
 const empty=text=>`<p class="muted small">${text}</p>`;
 const editable=()=>isAdmin()&&S.season&&!S.season.historical&&S.season.status!=='closed';
 const cardNames={playing_styles:Array.from({length:18},(_,i)=>'P'+String(i+1).padStart(2,'0')),special_skills:Array.from({length:26},(_,i)=>'S'+String(i+1).padStart(2,'0'))};
 // Reutiliza el mismo traductor visible de la ficha, evitando una segunda taxonomía.
 const cardLabel=code=>{const el=document.createElement('div');el.innerHTML=U.playerCards({playing_styles:code?.[0]==='P'?[code]:[],special_skills:code?.[0]==='S'?[code]:[]});const item=el.querySelector('li');return item?item.textContent.trim():code;};
 const cardOptions=selected=>Object.entries(cardNames).map(([key,names])=>`<optgroup label="${key==='playing_styles'?'Estilos de juego':'Habilidades especiales'}">${names.map(code=>U.opt(code,cardLabel(code),selected)).join('')}</optgroup>`).join('');
 let context=null,homeToken=0,runtimeUser=null,sessionId=null,channel=null,heartbeat=null,online=[],present=null,onlineBusy=false;
 const feed=async()=>context=await rpc('community_feed',{p_season:S.sid||null});
 function liveHome(){return location.hash==='#/'||location.hash===''||/^#\/s\/[^/]+\/?$/.test(location.hash)||location.hash.endsWith('/inicio');}
 async function updateOnline(){
  if(onlineBusy)return;onlineBusy=true;
  try{online=await rpc('community_online',{});renderOnline();}catch(_){}finally{onlineBusy=false;}
 }
 function renderOnline(){
  const host=$('#home-online');if(!host)return;
  const rows=online.filter(p=>present===null||present.has(p.id));
  host.innerHTML=`<h3>Usuarios online <span class="badge">${rows.length}</span></h3>`+(rows.length?rows.map(p=>{const t=S.seasonTeams.find(t=>t.manager_id===p.id);return `<div class="list-item"><span class="club"><span class="online-dot"></span><span class="avatar">${p.avatar_url?`<img src="${esc(p.avatar_url)}" alt="" onerror="this.remove()">`:esc((p.username||'?')[0])}</span><span><a href="#/perfil/${p.id}"><b>${esc(p.username)}</b></a>${t?`<span class="small muted" style="display:block">${esc(U.club(t.club_id)?.name)}</span>`:''}</span></span></div>`;}).join(''):empty('No hay usuarios conectados en este momento.'));
 }
 let noticeCount=0, noticeOwner=null, noticeRequest=0;
 U.paintNoticeBadge=()=>{
  const link=document.querySelector('[data-community-notices]');
  if(!link)return;
  const count=noticeOwner===S.user?.id?noticeCount:0;
  link.innerHTML='Avisos'+(count?` <span class="notice-count" aria-hidden="true">${count}</span>`:'');
  link.setAttribute('aria-label',count?`Avisos. ${count} sin leer`:'Avisos');
 };
 async function refreshNoticeBadge(uid=S.user?.id){
  if(!uid)return;
  const request=++noticeRequest;
  try{
   const r=await sb().from('app_notifications').select('id',{count:'exact',head:true}).is('read_at',null);
   if(r.error || uid!==S.user?.id || request!==noticeRequest)return;
   noticeOwner=uid;noticeCount=r.count||0;U.paintNoticeBadge();
  }catch(_){}
 }
 U.communityRuntime=async()=>{
  const uid=S.user?.id||null;
  if(runtimeUser===uid&&heartbeat)return;
  if(heartbeat)clearInterval(heartbeat);
  if(channel)await sb().removeChannel(channel).catch(()=>{});
  if(runtimeUser&&sessionId)rpc('online_ping',{p_session:sessionId,p_leave:true}).catch(()=>{});
  runtimeUser=uid;sessionId=uid?crypto.randomUUID():null;present=null;
  if(typeof sb()?.channel==='function'){
   channel=sb().channel('uml-online',{config:{presence:{key:uid||'visitor-'+crypto.randomUUID()}}});
   channel.on('presence',{event:'sync'},()=>{present=new Set(Object.values(channel.presenceState()).flat().map(p=>p.user_id).filter(Boolean));updateOnline();});
   if(uid)channel.on('postgres_changes',{event:'*',schema:'public',table:'app_notifications',filter:'user_id=eq.'+uid},()=>refreshNoticeBadge(uid));
   channel.subscribe(async status=>{if(status==='SUBSCRIBED'&&uid&&runtimeUser===uid){await rpc('online_ping',{p_session:sessionId,p_leave:false}).catch(()=>{});await channel.track({user_id:uid}).catch(()=>{});}if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status)){present=null;renderOnline();}});
  }
  async function beat(){if(uid&&runtimeUser===uid)await rpc('online_ping',{p_session:sessionId,p_leave:false}).catch(()=>{});if(liveHome()){updateOnline();if(context&&$('#home-tools')){const hash=location.hash;try{const pulse=await rpc('community_pulse',{p_season:S.sid});if(location.hash===hash&&liveHome()){context.turns=pulse.turns;await renderHomeTools(context);}}catch(_){}}}if(uid)await refreshNoticeBadge(uid);}
  await beat();heartbeat=setInterval(beat,30000);
 };
 window.addEventListener('pagehide',()=>{if(runtimeUser&&sessionId)rpc('online_ping',{p_session:sessionId,p_leave:true}).catch(()=>{});if(channel)channel.untrack().catch(()=>{});});
 window.addEventListener('pageshow',()=>{if(runtimeUser&&sessionId){rpc('online_ping',{p_session:sessionId,p_leave:false}).catch(()=>{});channel?.track({user_id:runtimeUser}).catch(()=>{});}});
 U.mountCommunityHome=async()=>{
  const token=++homeToken,hash=location.hash;
  const app = $('#app');
  const heading = app.querySelector('.home-heading') || app.querySelector('.hero');
  const history = app.querySelector('.home-history');
  const original = [...app.childNodes].filter(node => node !== heading && node !== history);
  app.innerHTML = `<div class="home-community home-dt">
    <div class="home-dt-column"><div id="home-team"></div><div id="home-tools"></div><div id="home-original"></div></div>
    <aside class="home-dt-column"><div id="home-pending"></div><div id="home-news"></div><div id="home-market"></div>
      <div id="home-presence"><div class="card" id="home-online"><h3>Usuarios online</h3><p class="small muted">Conectando…</p></div></div>
    </aside>
  </div>`;
  $('#home-original').append(...original);
  if (heading) app.prepend(heading);
  if (history) app.append(history);
  if (!renderHomeTeam()) app.querySelector(".home-dt").classList.add("home-dt-public");
  try{
   const f=await feed();if(token!==homeToken||location.hash!==hash)return;
   online=f.online;renderOnline();renderAnnouncements(f.announcements);await renderHomeTools(f);
  }catch(_){if($('#home-news'))$('#home-news').innerHTML='<div class="alert warn">Los paneles nuevos necesitan la consulta SQL de Comunidad.</div>';}
 };
 function renderAnnouncements(rows){
  const host=$('#home-news');if(!host)return;
  const admin = isAdmin();
  const articles = rows.map(a => `<article class="official-news"${a.pinned ? ' data-pinned' : ''}>
    ${a.pinned ? '<span class="badge news-pin">Fijado</span>' : ''}
    <h3>${esc(a.title)}</h3>
    <div class="community-prose">${esc(a.body)}</div>
    <footer class="news-footer">
      <div class="news-byline"><b>${esc(a.author_name || 'Administración')}</b>
        <time datetime="${esc(a.created_at)}">${date(a.created_at)}</time>${a.updated_at !== a.created_at ? '<span>Editado</span>' : ''}
      </div>
      ${admin ? `<div class="news-actions"><button type="button" class="xs secondary" data-news-edit="${a.id}">Editar</button>
        <button type="button" class="xs news-delete" data-news-delete="${a.id}">Eliminar</button></div>` : ''}
    </footer>
  </article>`).join('');
  host.innerHTML = `<section class="card news-panel" aria-labelledby="news-title">
    <header class="news-header"><h3 id="news-title">Comunicados oficiales</h3>
      ${admin ? '<button type="button" class="sm secondary" id="news-new">Nuevo comunicado</button>' : ''}
    </header>
    <div class="news-list">${articles || empty('Todavía no hay comunicados oficiales.')}</div>
  </section>`;
  if($('#news-new'))$('#news-new').onclick=()=>announcementModal();
  host.querySelectorAll('[data-news-edit]').forEach(b=>b.onclick=()=>announcementModal(rows.find(a=>a.id===b.dataset.newsEdit)));
  host.querySelectorAll('[data-news-delete]').forEach(b=>b.onclick=()=>U.confirmDo('¿Eliminar este comunicado?',async()=>{await rpc('announcement_delete',{p_id:b.dataset.newsDelete});renderAnnouncements((await feed()).announcements);}));
 }
 function announcementModal(a=null){
  modal(`<h2>${a?'Editar':'Nuevo'} comunicado</h2><form id="news-form"><div class="field"><label>Título</label><input name="title" required maxlength="160" value="${esc(a?.title||'')}"></div><div class="field"><label>Contenido</label><textarea name="body" required maxlength="20000" rows="7">${esc(a?.body||'')}</textarea></div><label class="check mb"><input name="pinned" type="checkbox" ${a?.pinned?'checked':''}> Fijar comunicado</label><button>Guardar comunicado</button></form>`);
  $('#news-form').onsubmit=e=>saveForm(e,'announcement_save',f=>({p_title:f.get('title'),p_body:f.get('body'),p_pinned:f.has('pinned'),p_id:a?.id||null}),async()=>{renderAnnouncements((await feed()).announcements);});
 }
 function renderHomeTeam() {
  const host = $('#home-team');
  const club = U.club(S.myClub);
  const team = U.st(S.myClub);
  if (!club || !team) return;

  const league = S.competitions.find(competition => competition.kind === 'league' && U.compClubs(competition.id).includes(club.id));
  const position = league && S.matches.some(match => match.competition_id === league.id && match.status === 'played')
    ? U.standings(league.id).find(row => row.club_id === club.id)?.pos : null;
  const available = Number(team.budget || 0) - Number(team.reserved || 0);
  host.innerHTML = `<section class="card navy home-team-summary">
    <div class="row">${U.crest(club, 'lg')}<div><div class="kicker">Mi equipo${league ? ' · ' + esc(league.name) : ''}</div><h2>${esc(club.name)}</h2></div></div>
    <div class="row between home-team-footer">
      <dl class="home-team-metrics"><div><dt>Disponible</dt><dd>${U.fmtM(available)}</dd></div><div><dt>Plantel</dt><dd>${U.squad(club.id).length}/${U.cfg().squad_limit}</dd></div><div><dt>Posición</dt><dd>${position ? position + '.º' : '—'}</dd></div></dl>
      <div class="row"><a class="btn sm" href="${link('pizarra', club.id)}">Formación</a><a class="btn secondary sm" href="${link('mi-equipo')}">Mi equipo</a></div>
    </div>
  </section>`;
  return true;
 }

 async function renderHomeTools(feedData) {
  const host = $('#home-tools');
  if (!host || !S.season) return;
  const current = feedData.turns.find(turn => turn.state !== 'completed');
  const pause = current?.kind === 'pause';
  const pendingMatches = pause ? [] : S.matches.filter(match => match.status === 'pending');
  const belongsToMyClub = match => S.myClub && [match.home_club_id, match.away_club_id].includes(S.myClub);
  const myMatch = current?.matches?.find(match => match.status === 'pending' && belongsToMyClub(match))
    || pendingMatches.find(belongsToMyClub);
  const turnMatches = (current?.matches || pendingMatches).filter(match => match.status === 'pending');
  const next = myMatch ? [myMatch] : turnMatches.slice(0, 3);
  const team = U.st(S.myClub);
  const pending = [];
  if (team && S.season.status !== 'closed' && !S.season.historical) {
    const offers = S.offers.filter(offer => offer.status === 'pending' && offer.responder_turn === S.myClub).length;
    if (offers) pending.push(`<a href="${link('mercado')}" onclick="event.preventDefault();A.myNegotiations()">${offers} oferta(s) por responder</a>`);
    if ((team.tactics?.lineup || []).length < 11) pending.push(`<a href="${link('pizarra', S.myClub)}">Completar Formación</a>`);
    if ((team.tactics?.bench || []).length < 12) pending.push(`<a href="${link('pizarra', S.myClub)}">Revisar banco de suplentes</a>`);
    if (S.season.status === 'draft' && !team.sponsor_id) pending.push(`<a href="${link('equipo', S.myClub)}">Elegir sponsor</a>`);
    const prizes = feedData.awards.filter(award => award.club_id === S.myClub && !award.used_at && ['gym', 'card'].includes(feedData.prizes.find(prize => prize.id === award.prize_id)?.kind)).length;
    const reserves = feedData.reserves.filter(reserve => reserve.club_id === S.myClub && reserve.status === 'pending').length;
    if (prizes) pending.push(`<a href="${link('premios')}">${prizes} premio(s) por utilizar</a>`);
    if (reserves) pending.push(`<a href="${link('premios')}">${reserves} jugador(es) en reserva pendiente</a>`);
  }
  if (team) {
    $('#home-pending').innerHTML = `<section class="card"><div class="row between"><h3>Por resolver</h3><span class="badge">${pending.length}</span></div>
      ${pending.length ? '<ul class="home-task-list">' + pending.map(task => '<li>' + task + '</li>').join('') + '</ul>' : empty('No tenés pendientes.')}
      <div class="row"><a class="btn secondary sm" href="${link('premios')}">Mis premios</a><a class="btn secondary sm" href="${link('avisos')}">Avisos</a></div>
    </section>`;
  }
  host.innerHTML = `<section class="card"><div class="row between"><h3>Próximo turno de simulación</h3>${current?.kind === 'league' ? '<span class="badge">Fecha compartida</span>' : ''}</div>
    ${current ? `<p><b>${turnTitle(current)}</b></p><p class="small muted">${pause ? 'Sin partidos' : `${current.played}/${current.expected} partidos · ${turnState(current)}`}${current.scheduled_at ? ' · ' + date(current.scheduled_at) : ''}</p>
      ${current.expected > 0 ? `<progress class="home-turn-progress" value="${Math.min(current.played, current.expected)}" max="${current.expected}" aria-label="Partidos completados"></progress>` : ''}` : empty('No hay turnos pendientes en el calendario.')}
    ${pause ? '' : `<h4>${myMatch ? 'Tu próximo partido' : 'Próximos partidos'}</h4>
    ${next.length ? next.map(match => U.matchRow(match, { sub: item => esc(U.comp(item.competition_id)?.name) + ' · ' + esc(U.STAGE[item.stage] || item.stage) + ' ' + item.round })).join('') : empty('No hay partidos pendientes para mostrar.')}`}
    <div class="row mt"><a class="btn secondary sm" href="${link('calendario')}">Ver calendario</a><a href="${link('fixture')}">Ver fixture →</a></div>
  </section>`;
  const marketStatus = S.season.market_open ? 'Mercado abierto' : 'Mercado cerrado';
  const marketLabel = (S.season.market_label || '').trim();
  $('#home-market').innerHTML = `<section class="card"><h3>Mercado y subastas</h3>
    <p><span class="badge ${S.season.market_open ? 'green' : 'red'}">${marketStatus}</span>${marketLabel && marketLabel.toLowerCase() !== marketStatus.toLowerCase() ? ' ' + esc(marketLabel) : ''}</p>
    ${S.season.market_opens_at ? `<p>Apertura: ${date(S.season.market_opens_at)}</p>` : ''}
    ${S.season.market_closes_at ? `<p>Cierre: ${date(S.season.market_closes_at)}</p>` : ''}
    <div id="home-auctions">Cargando subastas…</div>
    <div class="row mt"><a href="${link('mercado')}" ${team ? 'onclick="event.preventDefault();A.myNegotiations()"' : ''}>${team ? 'Mis negociaciones' : 'Ver mercado'}</a><a href="${link('sorteos')}">Sorteos</a></div>
  </section>`;
  const auctionsHost = $('#home-auctions');
  try {
    const auctions = await q(sb().from('auctions').select('*').eq('season_id', S.sid).eq('status', 'open').order('ends_at').limit(4));
    if (!auctionsHost.isConnected) return;
    auctionsHost.innerHTML = auctions.length ? auctions.map(auction => `<p><a href="${link('subastas', auction.id)}">${U.playerLabel(auction.player_snapshot)}</a><br><span class="small">${auction.top_amount ? 'Mayor oferta: ' + fmt(auction.top_amount) : 'Inicial: ' + fmt(auction.initial_amount)} · <span data-home-auction="${esc(auction.ends_at)}"></span></span></p>`).join('') : empty('No hay subastas activas.');
    homeClocks();
  } catch (_) {
    if (auctionsHost.isConnected) auctionsHost.innerHTML = empty('No se pudieron consultar las subastas.');
  }
 }
 function homeClocks(){document.querySelectorAll('[data-home-auction]').forEach(e=>{const seconds=Math.max(0,Math.ceil((new Date(e.dataset.homeAuction)-Date.now())/1000));e.textContent=seconds?'Restan '+Math.floor(seconds/3600)+' h '+Math.floor(seconds%3600/60)+' min':'Plazo terminado';});}
 setInterval(()=>{if(liveHome())homeClocks();},1000);
 const gymPrize=p=>p?.kind==='gym';
 const catalogPrize=p=>p?.kind==='player'&&!!p.config.player;
 const manualPrize=p=>p?.kind==='player'&&!!p.config.description;
 function prizeTitle(p){
  if(!p)return 'Premio';
  const c=p.config;
  const name=gymPrize(p)?`Gimnasio +${c.boost??'—'} · hasta ${c.max_age??'—'} años inclusive`:
   p.kind==='card'?`Tarjeta · ${c.mode==='fixed'?cardLabel(c.code):'a elección del DT'}`:
   p.kind==='player'?(c.description||c.player?.name||'Jugador por elegir'):'';
  return [name,c.amount!=null?fmt(c.amount):''].filter(Boolean).join(' + ')||'Dinero por definir';
 }
 function prizeLabel(p){
  return catalogPrize(p)?prizePlayerButton(p)+' · Valor '+fmt(p.config.value)+
   (p.config.amount!=null?' + '+fmt(p.config.amount):''):esc(prizeTitle(p));
 }
 const raffleStatus=r=>r.status==='drawn'?'Realizado · '+date(r.drawn_at):
  r.schedule_failed_at?'Requiere revisión':r.scheduled_at?'Programado · '+date(r.scheduled_at)+' (Argentina)':'En preparación';
 function prizePlayerButton(prize, player=prize.config.player){
  return `<button type="button" class="player-profile-link" data-prize-player="${esc(prize.id)}">${U.playerLabel(player)}</button>`;
 }
 function bindPrizePlayers(host, feed){
  host.querySelectorAll('[data-prize-player]').forEach(button=>button.onclick=()=>{
   const prize=feed.prizes.find(p=>p.id===button.dataset.prizePlayer);
   const snapshot=prize?.config.player;
   if(!snapshot)return;
   const award=feed.awards.find(a=>a.prize_id===prize.id);
   const reserve=feed.reserves.find(r=>r.award_id===award?.id);
   const playerLink=award?.player_id && reserve?.status!=='pending'
    ? `<a class="btn secondary sm" href="${link('jugador',award.player_id)}" onclick="U.closeModal()">Ver ficha UML</a>` : '';
   modal(U.playerProfile({...snapshot, pes_id:prize.config.pes_id || snapshot.pes_id, value:prize.config.value}, {
    left:playerLink ? U.playerProfileCard('Plantel UML',playerLink) : '',
   }),true);
  });
 }
 async function pageFeed(title,host=$('#app')){
  const hash=location.hash;
  const current=()=>host.isConnected&&location.hash===hash;
  host.innerHTML=U.pageHead(title,esc(S.season.name))+'<div class="loading">Cargando…</div>';
  try{const result=await feed();return current()?result:null;}
  catch(e){if(current())host.innerHTML=U.pageHead(title)+`<div class="alert warn">${esc(e.message)}. Revisá la consulta SQL de Comunidad.</div>`;return null;}
 }
 async function saveForm(e,fn,args,done){e.preventDefault();const b=e.submitter;b.disabled=true;try{await rpc(fn,args(U.numericFormData(e.target)));closeModal();toast('Guardado','ok');await done();}catch(x){err(x);if(document.contains(b))b.disabled=false;}}
 U.register('sorteos',async()=>{
  const f=await pageFeed('Sorteos');if(!f)return;const raffles=f.raffles.filter(r=>r.season_id===S.sid);
  $('#app').innerHTML=U.pageHead('Sorteos',esc(S.season.name),`${S.myClub?`<a class="btn secondary" href="${link('premios')}">Mis premios</a>`:''}${editable()?'<button id="raffle-new">Nuevo sorteo</button>':''}`)+empty('Participan todos los equipos de la temporada. Cada equipo gana como máximo un premio por sorteo.')+raffles.map(r=>`<div class="card"><div class="row between"><h3>${esc(r.name)}</h3><span class="badge">${raffleStatus(r)}</span></div>${r.status==='drawn'?`<p class="small muted">${r.participants.length} equipos participaron · sin repetición de ganadores</p>`:r.schedule_failed_at&&editable()?'<p class="alert warn">El sorteo automático se detuvo. Revisá los premios y la disponibilidad antes de reprogramarlo o ejecutarlo manualmente.</p>':''}<div class="table-wrap"><table><thead><tr><th>Premio</th><th>Ganador</th></tr></thead><tbody>${f.prizes.filter(p=>p.raffle_id===r.id).sort((a,b)=>a.sort_order-b.sort_order).map(p=>{const a=f.awards.find(a=>a.prize_id===p.id);return `<tr><td>${prizeLabel(p)}${a&&manualPrize(p)?'<br><small>Entrega manual del jugador</small>':''}</td><td>${a?U.clubLabel(a.club_id):'Pendiente de sorteo'}</td></tr>`;}).join('')}</tbody></table></div>${editable()&&r.status==='draft'?`<div class="row mt"><button class="secondary sm" data-raffle-edit="${r.id}">Editar sorteo</button>${!r.scheduled_at||r.schedule_failed_at?`<button class="sm" data-raffle-draw="${r.id}">Revisar y sortear</button>`: ''}</div>`:''}</div>`).join('')+(raffles.length?'':empty('Todavía no hay sorteos.'));
  bindPrizePlayers($('#app'),f);
  if($('#raffle-new'))$('#raffle-new').onclick=()=>raffleEditor();
  document.querySelectorAll('[data-raffle-edit]').forEach(b=>b.onclick=()=>raffleEditor(f.raffles.find(r=>r.id===b.dataset.raffleEdit),f.prizes.filter(p=>p.raffle_id===b.dataset.raffleEdit)));
  document.querySelectorAll('[data-raffle-draw]').forEach(b=>b.onclick=()=>reviewDraw(b.dataset.raffleDraw));
 });
 const raffleSlotCount=18;
 const raffleTypes=[
  ['', 'Elegí un tipo'],['player','Jugador'],['gym','Gimnasio'],['money','Dinero'],
  ['player-money','Jugador + dinero'],['gym-money','Gimnasio + dinero'],['card','Tarjeta especial']
 ];
 let draft=[], prizeIndex=0;
 function raffleEditor(r=null,prizes=[]){
  draft=Array.from({length:raffleSlotCount},()=>({kind:'',config:{}}));
  prizes.forEach(p=>{draft[p.sort_order-1]={kind:p.kind,config:{...p.config}};});
  prizeIndex=0;
  const scheduled=r?.scheduled_at;
  const local=scheduled?new Intl.DateTimeFormat('sv-SE',{
   timeZone:'America/Argentina/Buenos_Aires',dateStyle:'short',timeStyle:'short'
  }).format(new Date(scheduled)).replace(' ','T'):'';
  modal(`<h2>${r?'Editar':'Nuevo'} sorteo</h2>
   <form id="raffle-form"><div class="team-overview"><div>
    <div class="field"><label for="raffle-name">Nombre del sorteo</label><input id="raffle-name" value="${esc(r?.name||'')}" maxlength="160" required></div>
    <section class="card"><h3>Ejecución</h3><div class="field"><label for="raffle-execution">Modalidad</label>
     <select id="raffle-execution">${U.opt('manual','Manual',scheduled?'':'manual')}${U.opt('scheduled','Programar',scheduled?'scheduled':'')}</select></div>
     <div class="field" id="raffle-schedule"><label for="raffle-time">Fecha y hora de Argentina</label>
      <input id="raffle-time" type="datetime-local" value="${esc(local)}"></div>
    </section>
    <section class="card"><div class="row between"><h3>Premios</h3><span class="small muted" id="raffle-prize-count"></span></div>
     <div class="field"><label for="raffle-prize-slot">Premio a editar</label>
      <select id="raffle-prize-slot">${draft.map((_,i)=>U.opt(i,`Premio ${i+1}`,prizeIndex)).join('')}</select></div>
     <div id="raffle-prizes"></div>
    </section>
    <div class="row"><button id="raffle-save-button">Guardar borrador</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div>
    </div><aside class="card tint"><h3>Vista previa</h3><p id="raffle-time-preview" class="small muted"></p>
     <p id="raffle-prize-preview" aria-live="polite"></p></aside></div>
   </form>`,true);
  const execution=$('#raffle-execution'), time=$('#raffle-time');
  const updateSchedule=()=>{
   const schedule=execution.value==='scheduled';
   $('#raffle-schedule').hidden=!schedule;
   time.disabled=!schedule;
   time.required=schedule;
   $('#raffle-save-button').textContent=schedule?'Programar sorteo':'Guardar borrador';
   $('#raffle-time-preview').textContent=schedule?(time.value?date(time.value+':00-03:00')+' (Argentina)':'Elegí fecha y hora'):'Ejecución manual';
  };
  execution.onchange=updateSchedule;
  time.oninput=updateSchedule;
  $('#raffle-prize-slot').onchange=e=>{
   readPrizeRows();
   prizeIndex=Number(e.target.value);
   $('.raffle-picker')?.remove();
   renderPrizeRows();
  };
  $('#raffle-form').onsubmit=e=>{
   e.preventDefault();
   readPrizeRows();
   const scheduledAt=execution.value==='scheduled'?new Date(time.value+':00-03:00').toISOString():null;
   saveForm(e,'raffle_configure',()=>({
    p_season:S.sid,p_name:$('#raffle-name').value,p_prizes:draft.map(p=>p.kind?p:null),
    p_id:r?.id||null,p_scheduled_at:scheduledAt
   }),U.route);
  };
  updateSchedule();
  renderPrizeRows();
 }
 function readPrizeRows(){
  const row=$('#raffle-prizes [data-prize-index]');
  if (!row) return;
  const p=draft[prizeIndex];
  const v=name=>row.querySelector(`[name=${name}]`)?.value;
  const numeric=name=>{const value=U.numberValue(row.querySelector(`[name=${name}]`));return value===''?null:Number(value);};
  if(p.kind==='gym')Object.assign(p.config,{max_age:numeric('age'),boost:numeric('boost')});
  if(p.kind==='card')p.config={mode:v('mode'),code:v('card')||null};
  if(p.kind==='player'){
   if (Object.hasOwn(p.config,'description')) p.config.description=v('description');
   else p.config.value=numeric('value');
  }
  if(row.querySelector('[name=amount]'))p.config.amount=numeric('amount');
 }
 function renderPrizeRows(){
  const p=draft[prizeIndex], manual=Object.hasOwn(p.config,'description');
  const money=p.kind==='money'||Object.hasOwn(p.config,'amount');
  const type=money&&['gym','player'].includes(p.kind)?p.kind+'-money':p.kind;
  const amount=money?`<div class="field"><label for="raffle-amount">Monto (sale del UML Bank)</label>${U.numberInput({id:'raffle-amount',name:'amount',min:1,max:1000000000000,step:1,required:true,value:p.config.amount??''})}</div>`:'';
  const playerFields=`<div class="field"><label for="raffle-player-source">Selección del jugador</label>
   <select id="raffle-player-source">${U.opt('catalog','Jugador específico del OF',manual?'':'catalog')}${U.opt('manual','A elección del DT',manual?'manual':'')}</select></div>
   ${manual?`<div class="field"><label for="raffle-description">Descripción del premio</label>
    <input id="raffle-description" name="description" maxlength="160" required placeholder="Ej. Jugador de la Premier League" value="${esc(p.config.description)}">
    <p class="help">El DT ganador elige al jugador. El administrador lo agrega manualmente al plantel.</p></div>`:
    `<p>${p.config.player?U.playerLabel(p.config.player):'Jugador no seleccionado'}</p>
    <button type="button" class="sm secondary" data-prize-pick>Elegir del Option File</button>
    <div class="field mt"><label for="raffle-value">Valor inicial (referencia Transfermarkt)</label>
    ${U.numberInput({id:'raffle-value',name:'value',min:0,max:1000000000000,step:1,required:true,value:p.config.value??''})}</div>`}`;
  const gymFields=`<div class="fields"><div class="field"><label for="raffle-max-age">Edad máxima inclusive</label>${U.numberInput({id:'raffle-max-age',name:'age',min:15,max:65,step:1,required:true,value:p.config.max_age??''})}</div>
   <div class="field"><label for="raffle-boost">Aumento en habilidades</label>${U.numberInput({id:'raffle-boost',name:'boost',min:1,max:99,step:1,required:true,value:p.config.boost??''})}</div></div>`;
  const cardFields=`<div class="field"><label for="raffle-card-mode">Quién elige la tarjeta</label><select id="raffle-card-mode" name="mode">${U.opt('fixed','La define el administrador',p.config.mode||'fixed')}${U.opt('choice','La elige el DT ganador',p.config.mode)}</select></div>
   ${p.config.mode!=='choice'?`<div class="field"><label for="raffle-card">Tarjeta</label><select id="raffle-card" name="card">${cardOptions(p.config.code)}</select></div>`:''}`;
  $('#raffle-prizes').innerHTML=`<div class="card tint" data-prize-index="${prizeIndex}">
   <div class="field"><label for="raffle-type">Tipo de premio</label><select id="raffle-type">${raffleTypes.map(([key,label])=>U.opt(key,label,type)).join('')}</select></div>
   ${p.kind==='player'?playerFields:p.kind==='gym'?gymFields:p.kind==='card'?cardFields:''}
   ${amount}${type.endsWith('-money')?'<p class="help">El mismo club recibe los dos componentes. Cuentan como un solo premio.</p>':''}</div>`;
  const updatePreview=()=>{
   $('#raffle-prize-count').textContent=`${draft.filter(prize=>prize.kind).length} de ${raffleSlotCount} con tipo elegido`;
   $('#raffle-prize-preview').textContent=p.kind?prizeTitle(p):'Premio por configurar';
  };
  $('#raffle-prizes').oninput=()=>{readPrizeRows();updatePreview();};
  $('#raffle-type').onchange=e=>{
   const [kind,extra]=e.target.value.split('-');
   $('.raffle-picker')?.remove();
   if(p.kind!==kind)p.config={};
   p.kind=kind;
   if(extra==='money'||kind==='money')p.config.amount??=null;
   else delete p.config.amount;
   renderPrizeRows();
  };
  const source=$('#raffle-player-source');
  if(source)source.onchange=()=>{
   $('.raffle-picker')?.remove();
   if(source.value==='manual'){
    delete p.config.value;
    delete p.config.player;
    delete p.config.pes_id;
    p.config.description='';
   }else delete p.config.description;
   renderPrizeRows();
  };
  const mode=$('#raffle-card-mode');
  if(mode)mode.onchange=()=>renderPrizeRows();
  const pick=$('#raffle-prizes [data-prize-pick]');
  if(pick)pick.onclick=()=>{
   readPrizeRows();
   $('.raffle-picker')?.remove();
   pickPlayer(prizeIndex);
  };
  updatePreview();
 }
 async function pickPlayer(index){
  const host=document.createElement('div');host.className='raffle-picker card';host.innerHTML='<h3>Buscar en Option File</h3><div id="raffle-search" class="row"><input name="search" placeholder="Nombre o ID"><button type="button" id="rp-search">Buscar</button><button type="button" id="raffle-search-close" class="secondary">Cerrar buscador</button></div><div id="raffle-search-results"></div>';
  $('#raffle-prizes').before(host);$('#raffle-search-close').onclick=()=>host.remove();
  let page=0;async function search(){try{const r=await rpc('auction_candidates',{p_search:host.querySelector('input').value.trim(),p_team:'',p_page:page});host.querySelector('#raffle-search-results').innerHTML=r.players.map(p=>`<div class="list-item"><span>${U.playerLabel(p)} ${U.positionBadge(p.position)} ${U.rating(p.overall,true)}${p.unavailable?'<br>'+esc(p.unavailable):''}</span><button type="button" class="sm" data-raffle-pick="${p.pes_id}" ${p.unavailable?'disabled':''}>Elegir</button></div>`).join('')+`<div class="row mt"><button type="button" id="rp-prev" ${page?'':'disabled'}>Anterior</button><button type="button" id="rp-next" ${r.players.length===20?'':'disabled'}>Siguiente</button></div>`;
   if(!host.isConnected)return;
   host.querySelectorAll('[data-raffle-pick]').forEach(b=>b.onclick=()=>{const p=r.players.find(p=>p.pes_id===+b.dataset.rafflePick);draft[index].config={...draft[index].config,pes_id:p.pes_id,player:p};host.remove();renderPrizeRows();});host.querySelector('#rp-prev').onclick=()=>{page--;search();};host.querySelector('#rp-next').onclick=()=>{page++;search();};}catch(e){err(e);}}
  host.querySelector('#rp-search').onclick=()=>{page=0;search();};host.querySelector('input').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();page=0;search();}};await search();
 }
 async function reviewDraw(id){
  try{const f=await feed(),r=f.raffles.find(r=>r.id===id),prizes=f.prizes.filter(p=>p.raffle_id===id);const counts=await Promise.all(S.seasonTeams.map(async t=>({t,n:await rpc('squad_count',{p_club:t.club_id,p_season:S.sid})})));const full=counts.filter(x=>x.n>=U.cfg().squad_limit);
   modal(`<h2>Revisar sorteo: ${esc(r.name)}</h2><p>${S.seasonTeams.length} equipos participan. ${prizes.length} premios, sin repetir ganadores.</p><ul>${prizes.map(p=>'<li>'+esc(prizeTitle(p))+'</li>').join('')}</ul>${prizes.some(catalogPrize)?`<div class="alert info">${full.length?'Sin cupo: '+full.map(x=>esc(U.club(x.t.club_id)?.name)).join(', ')+'. ':''}Los jugadores esperan en reserva hasta que haya mercado abierto y cupo.</div>`:''}<p>El dinero se debita del UML Bank al ejecutar. La adjudicación es definitiva.</p><button id="raffle-confirm">Ejecutar sorteo</button>`);
   $('#raffle-confirm').onclick=async e=>{e.target.disabled=true;try{await rpc('raffle_draw',{p_id:id});closeModal();toast('Sorteo realizado','ok');await U.refresh();}catch(x){err(x);if(document.contains(e.target))e.target.disabled=false;}};
  }catch(e){err(e);}
 }
 U.renderMyPrizes=async(host)=>{
  const f=await pageFeed('Mis premios',host);if(!f)return;const mine=f.awards.filter(a=>a.club_id===S.myClub);
  host.innerHTML=U.pageHead('Mis premios',esc(U.club(S.myClub)?.name||'Ingresá como DT'),`<a class="btn secondary" href="${link('sorteos')}">Ver sorteos</a>`)+mine.map(a=>{const p=f.prizes.find(p=>p.id===a.prize_id),r=f.raffles.find(r=>r.id===a.raffle_id),res=f.reserves.find(r=>r.award_id===a.id);return `<div class="card"><h3>${prizeLabel(p)}</h3><p class="small muted">${esc(r?.name||'Sorteo')} · ${date(a.created_at)}</p>${p?.config.amount!=null?'<p>Dinero acreditado al ganar.</p>':''}${manualPrize(p)?'<p>Elegí un jugador según la descripción y avisale al administrador para incorporarlo a tu plantel.</p>':res?`<p>${res.status==='pending'?'Reserva pendiente: se incorpora al abrir el mercado cuando haya cupo.':'Jugador incorporado al plantel.'}</p>`:a.used_at?`<p>Utilizado: ${date(a.used_at)} · ${U.playerLabel(U.player(a.used_player_id)||{name:a.used_player_name||'Jugador',pes_id:a.used_player_pes_id})}${a.chosen_card?' · '+esc(cardLabel(a.chosen_card)):''}</p>`:p?.kind==='money'?'':S.user&&S.myClub&&S.season.status!=='closed'&&!S.season.historical?`<button class="sm" data-prize-use="${a.id}">Usar premio</button>`:''}</div>`;}).join('')+(mine.length?'':empty('No tenés premios para mostrar.'));
  bindPrizePlayers(host,f);
  host.querySelectorAll('[data-prize-use]').forEach(b=>b.onclick=()=>{const award=mine.find(a=>a.id===b.dataset.prizeUse);usePrize(award,f.prizes.find(p=>p.id===award.prize_id));});
 };
 U.register('premios',()=>U.renderMyPrizes($('#app')));
 function usePrize(a,p){
  const players=U.squad(S.myClub).filter(pl=>!pl.loan_from_club_id&&(p.kind!=='gym'||pl.age<=p.config.max_age));
  modal(`<h2>Usar premio</h2><p>${esc(prizeTitle(p))}</p>${p.kind==='gym'?`<p class="muted small">Portería sube en arqueros y queda en 50 en jugadores de campo. La media se recalcula con PES.</p>`:''}<form id="prize-use-form"><div class="field"><label>Jugador</label><select name="player" required><option value="">Elegí un jugador de tu plantel</option>${players.map(pl=>U.opt(pl.id,`${pl.name} · ${pl.age} años`,'')).join('')}</select></div>${p.kind==='card'&&p.config.mode==='choice'?`<div class="field"><label>Tarjeta</label><select name="card">${cardOptions('')}</select></div>`:''}<p class="small muted">${p.kind==='gym'?'Se suma a las 23 habilidades, con tope 99. La media se recalcula con la fórmula PES.':'No se puede asignar una tarjeta que el jugador ya tiene.'} La aplicación consume el vale.</p><button>Aplicar premio</button></form>`);
  $('#prize-use-form').onsubmit=e=>saveForm(e,'prize_use',f=>({p_season:S.sid,p_award:a.id,p_player:f.get('player'),p_card:f.get('card')||null}),U.refresh);
 }
 const turnPhase = t => t.kind==='league' ? 'Fecha '+t.round : t.kind==='promotion' ? (t.leg===1?'Ida':'Vuelta')
  : (U.STAGE[t.stage] || t.stage)+(t.stage==='group'?' · Fecha '+t.round:'');
 const turnTitle = t => esc(t.competition_name)+(t.kind==='pause'?'':' · '+esc(turnPhase(t)));
 const turnState = t => ({completed:'Completado',undefined:'Partidos por definir',in_progress:'En curso',pending:'Pendiente',pause:'Sin partidos'}[t.state]);
 const calendarLeagues = () => S.competitions.filter(c=>c.kind==='league').sort((a,b)=>a.tier-b.tier);
 const promotion = () => S.competitions.find(c=>c.kind==='promotion') || {kind:'promotion',name:'UML Promociones'};
 const turnCompetitions = t => t.kind==='league' ? calendarLeagues() : t.kind==='promotion' ? [promotion()]
  : [U.comp(t.competition_id)].filter(Boolean);
 const calendarCrest = c => U.competitionMark(c,'calendar-competition-mark');
 let calendarSeason, expandedTurns=new Set(), editingTurn=null;
 function showTurnFixtures(t) {
  if(!t.matches.length) return '<p class="muted small">Los partidos de este turno todavía no están definidos.</p>';
  const groups = new Map();
  for(const match of t.matches) {
   if(!groups.has(match.competition_id))groups.set(match.competition_id,[]);
   groups.get(match.competition_id).push(match);
  }
  return [...groups].sort(([a],[b])=>(U.comp(a)?.sort_order||0)-(U.comp(b)?.sort_order||0)).map(([id,matches])=>`
   <section><h4 class="row">${calendarCrest(U.comp(id))}${esc(U.comp(id)?.name||t.competition_name)}</h4>
   ${matches.map(m=>`<div class="calendar-game">${U.matchRow(m,{scorers:false})}
    <div class="row calendar-game-links small"><span class="muted">Simulador: ${esc(U.profile(m.simulator_id)?.username||'Sin asignar')}</span>
    <a href="${link('pizarra',m.home_club_id)}">Formación local</a><a href="${link('pizarra',m.away_club_id)}">Formación visitante</a></div></div>`).join('')}</section>`).join('');
 }
 U.register('calendario',async()=>{
  const f=await pageFeed('Calendario de simulación');if(!f)return;
  if(calendarSeason!==S.sid){calendarSeason=S.sid;expandedTurns.clear();editingTurn=null;}
  const turns=f.turns, current=turns.find(t=>t.state!=='completed'), admin=editable();
  const turnRows=turns.map((t,i)=>{
   const pause=t.kind==='pause', active=current?.id===t.id;
   const isOpen=expandedTurns.has(t.id);
   return `<li class="calendar-turn ${pause?'calendar-pause':''} ${active?'calendar-current':''}">
    <span class="calendar-turn-order" aria-label="Turno ${i+1}">${i+1}</span>
    <div class="calendar-turn-body"><div class="row calendar-turn-title">
      <span class="calendar-crests">${turnCompetitions(t).map(calendarCrest).join('')}</span>
      <div><strong>${esc(t.competition_name)}</strong>${pause?'':`<div class="small muted">${esc(turnPhase(t))}</div>`}</div>
    </div><div class="row calendar-turn-meta small">
      ${active?'<span class="badge blue">Turno actual</span>':''}
      ${!pause||t.break_completed?`<span class="badge ${t.state==='completed'?'green':''}">${turnState(t)}</span>`:''}
      ${pause?'<b>Sin partidos</b>':`<span class="muted">${t.played}/${t.expected} partidos completados</span>`}
      <span class="muted">${t.scheduled_at?date(t.scheduled_at):'Sin horario'}</span>
    </div>${pause?'':`<button type="button" class="xs ghost" data-turn-expand="${t.id}" aria-controls="turn-fixtures-${t.id}" aria-expanded="${isOpen}">${isOpen?'Ocultar partidos ▴':'Ver partidos ▾'}</button>`}</div>
    ${admin?`<div class="row calendar-turn-actions">
      <button class="xs secondary" data-turn-id="${t.id}" data-turn-action="up" aria-label="Subir turno ${i+1}" ${i===0?'disabled':''}>↑</button>
      <button class="xs secondary" data-turn-id="${t.id}" data-turn-action="down" aria-label="Bajar turno ${i+1}" ${i===turns.length-1?'disabled':''}>↓</button>
      <button class="xs secondary" data-turn-edit="${t.id}">Editar</button>
      ${pause&&active?`<button class="xs" data-turn-id="${t.id}" data-turn-action="complete_pause">Finalizar pausa</button>`:''}
    </div>`:''}
    ${t.state==='completed'&&!pause?`<a class="btn xs secondary" href="${link('cronicas',t.id)}">Ver crónica</a>`:''}
    ${pause?'':`<div class="calendar-fixtures" id="turn-fixtures-${t.id}" ${isOpen?'':'hidden'}>${showTurnFixtures(t)}</div>`}
   </li>`;
  }).join('');
  $('#app').innerHTML=U.pageHead('Calendario de simulación',esc(S.season.name),admin?
     '<button id="turn-new">Agregar turno</button><button class="secondary" id="turn-publish">Publicar / avisar próximo turno</button>':'')+
   `<div class="calendar-layout"><section class="card calendar-sequence"><div class="row between"><h3>Secuencia</h3><span class="muted small">${turns.length} turnos</span></div>
    ${turnRows?`<ol>${turnRows}</ol>`:empty('Todavía no hay turnos.')}</section>
    <aside class="card calendar-editor" id="turn-editor" hidden></aside></div>`;
  $('#turn-new')?.addEventListener('click',()=>renderTurnEditor(turns));
  $('#turn-publish')?.addEventListener('click',async()=>{try{await rpc('sim_publish',{p_season:S.sid});toast('Calendario publicado','ok');}catch(e){err(e);}});
  document.querySelectorAll('[data-turn-expand]').forEach(button=>button.onclick=()=>{
   const id=button.dataset.turnExpand,open=!expandedTurns.has(id);
   if(open)expandedTurns.add(id);else expandedTurns.delete(id);
   button.setAttribute('aria-expanded',String(open));button.textContent=open?'Ocultar partidos ▴':'Ver partidos ▾';
   document.getElementById(button.getAttribute('aria-controls')).hidden=!open;
  });
  document.querySelectorAll('[data-turn-edit]').forEach(button=>button.onclick=()=>renderTurnEditor(turns,turns.find(t=>t.id===button.dataset.turnEdit)));
  document.querySelectorAll('[data-turn-action]').forEach(button=>button.onclick=()=>runTurnAction(button.dataset.turnId,button.dataset.turnAction,button));
  if(admin&&editingTurn) renderTurnEditor(turns,turns.find(t=>t.id===editingTurn));
 });
 async function runTurnAction(id,action,button) {
  if(action==='delete'&&!confirm('¿Quitar este turno del calendario? Los partidos se conservan.'))return;
  if(action==='complete_pause'&&!confirm('¿Finalizar el turno de mitad de temporada y avanzar al siguiente?'))return;
  button.disabled=true;
  try {
   await rpc('sim_turn_action',{p_id:id,p_action:action});
   if(action==='delete'){expandedTurns.delete(id);editingTurn=null;}
   await U.route();
  }catch(e){err(e);}finally{if(button.isConnected)button.disabled=false;}
 }
 function turnDateInput(value) {
  return value?new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value)).replace(' ','T'):'';
 }
 function renderTurnEditor(turns,t=null) {
  const aside=$('#turn-editor');if(!aside?.isConnected||!editable())return;
  const choices=[...calendarLeagues().slice(0,1).map(()=>({id:'league',name:'Ligas'})),
   ...S.competitions.filter(c=>['cup','supercup'].includes(c.kind) && (!c.format?.cancelled||c.id===t?.competition_id))
    .map(c=>({id:c.id,name:c.name,mark:c})),{id:'pause',name:'Mitad de temporada'},{id:'promotion',name:'UML Promociones',mark:promotion()}];
  const initial=t?.stage==='promotion'?'promotion':t?.kind==='competition'?t.competition_id:t?.kind||choices[0].id;
  editingTurn=t?.id||null;
  aside.hidden=false;
  aside.innerHTML=`<div class="row between"><h3>${t?'Editar':'Agregar'} turno</h3><button type="button" class="xs secondary" id="turn-close" aria-label="Cerrar editor">×</button></div>
   <form id="turn-form"><fieldset><legend>Tipo de turno</legend>
    <div class="calendar-turn-types">${choices.map(c=>`<label class="check"><input type="radio" name="kind" value="${esc(c.id)}" ${c.id===initial?'checked':''}>${c.mark?calendarCrest(c.mark):''}${esc(c.name)}</label>`).join('')}</div></fieldset>
    <div class="field" data-turn-stage><label for="turn-stage">Fase</label><select name="stage" id="turn-stage"></select></div>
    <div class="field" data-turn-round><label for="turn-round">Fecha</label>${U.numberInput({ id:'turn-round',name:'round', min:1,max:100,value:t?.round||1,required:true })}</div>
    <div class="field" data-turn-leg><label for="turn-leg">Tramo</label><select name="leg" id="turn-leg">
      ${t?'':'<option value="0">Ida y vuelta · 2 turnos</option>'}<option value="1">Ida</option><option value="2">Vuelta</option></select></div>
    <p class="alert info small" data-turn-note hidden></p>
    <div class="fields"><div class="field"><label for="turn-scheduled" data-turn-first-label>Día y hora</label><input id="turn-scheduled" name="scheduled" type="datetime-local" value="${esc(turnDateInput(t?.scheduled_at))}"></div>
      <div class="field" data-turn-second hidden><label for="turn-second">Vuelta · Día y hora</label><input id="turn-second" name="second" type="datetime-local"></div></div>
    <p class="muted small">Horario de Argentina · Opcional</p>
    ${t?'':`<div class="field"><label for="turn-before">Ubicar en el calendario</label><select id="turn-before" name="before"><option value="">Al final de la secuencia</option>
     ${turns.map((turn,i)=>`<option value="${turn.id}">Antes del turno ${i+1} · ${turnTitle(turn)}</option>`).join('')}</select></div>`}
    <div class="row"><button type="submit">Guardar turno</button><button type="button" class="secondary" id="turn-cancel">Cancelar</button>
      ${t?'<button type="button" class="danger" id="turn-delete">Quitar turno</button>':''}</div>
   </form>`;
  const form=$('#turn-form'), fields=form.elements;
  fields.leg.value=String(t?.leg || (t?1:0));
  function sync(resetStage=false){
   const kind=fields.kind.value, c=U.comp(kind), cup=c?.kind==='cup', leg=Number(fields.leg.value);
   if(resetStage&&cup){
    const stages=['group','r64','r32','r16','qf','sf','final'].filter(stage=>stage!=='group'||c.format?.groups||t?.stage==='group');
    fields.stage.innerHTML=stages.map(stage=>U.opt(stage,U.STAGE[stage],t?.competition_id===c.id?t.stage:'')).join('');
   }
   const round=kind==='league'||(cup&&fields.stage.value==='group');
   const pair=kind==='promotion'&&leg===0;
   for(const [field,selector,visible] of [[fields.stage,'stage',cup],[fields.round,'round',round],[fields.leg,'leg',kind==='promotion'],[fields.second,'second',pair]]){
    form.querySelector('[data-turn-'+selector+']').hidden=!visible;field.disabled=!visible;
   }
   const note=form.querySelector('[data-turn-note]');
   note.hidden=kind!=='pause'&&kind!=='promotion';
   note.textContent=kind==='pause'?'1 turno · Sin partidos':pair?'2 turnos consecutivos · Ida y vuelta':'1 turno · '+(leg===1?'Ida':'Vuelta');
   form.querySelector('[data-turn-first-label]').textContent=kind==='promotion'?(leg===2?'Vuelta':'Ida')+' · Día y hora':'Día y hora';
   form.querySelector('[type=submit]').textContent=t?'Guardar cambios':pair?'Agregar 2 turnos':'Agregar turno';
  }
  form.onchange=event=>sync(event.target.name==='kind');
  sync(true);
  function close(){editingTurn=null;aside.hidden=true;$('#turn-new')?.focus();}
  $('#turn-close').onclick=$('#turn-cancel').onclick=close;
  $('#turn-delete')?.addEventListener('click',event=>runTurnAction(t.id,'delete',event.currentTarget));
  aside.querySelector('h3').scrollIntoView({block:'nearest'});
  form.onsubmit=async event=>{
   event.preventDefault();
   const button=event.submitter, f=U.numericFormData(form),kind=f.get('kind'),competition=U.comp(kind);
   const scheduled=value=>value?new Date(value+'-03:00').toISOString():null;
   button.disabled=true;
   try {
    await rpc('sim_turn_save_v2',{p_season:S.sid,p_kind:competition?'competition':kind,p_competition:competition?.id||null,
     p_stage:competition?.kind==='supercup'?'final':f.get('stage'),p_round:Number(f.get('round')||1),
     p_scheduled:scheduled(f.get('scheduled')),p_id:t?.id||null,p_before:f.get('before')||null,
     p_leg:Number(f.get('leg')||0),p_second:scheduled(f.get('second'))});
    editingTurn=null;toast('Calendario actualizado','ok');await U.route();
   }catch(error){err(error);}finally{if(button.isConnected)button.disabled=false;}
  };
 }
 U.register('avisos',async()=>{
  if(!S.user){$('#app').innerHTML=U.pageHead('Avisos')+empty('Ingresá a tu cuenta para consultar tus avisos.');return;}
  try{
   const hash=location.hash;
   const rows=await q(sb().from('app_notifications').select('*').order('created_at',{ascending:false}).limit(100));
   if(location.hash!==hash)return;
   const links=rows.map(n=>{
    const id=n.kind==='offer' && /^offer:[a-f0-9-]{36}$/i.test(n.event_key||'') ? n.event_key.slice(6) : null;
    const href=id?`#/s/${n.season_id}/mercado/oferta/${id}`:n.link;
    return `<div class="card"><div class="row"><a class="row" href="${esc(href)}" data-notice="${n.id}"><b>${esc(n.title)}</b>${id?'<span class="btn xs secondary">Ver oferta</span>':''}</a> ${n.read_at?'':'<span class="badge blue">Nuevo</span>'}</div><p class="tiny muted">${date(n.created_at)}</p></div>`;
   });
   $('#app').innerHTML=U.pageHead('Avisos','Ofertas, premios y turnos de simulación','<button class="secondary" id="notices-read">Marcar todos como leídos</button>')+links.join('')+(rows.length?'':empty('No hay avisos.'));
   refreshNoticeBadge();
   $('#notices-read').onclick=async()=>{try{await rpc('notifications_read',{p_id:null});await refreshNoticeBadge();if(location.hash===hash)await U.route();}catch(e){err(e);}};
   document.querySelectorAll('[data-notice]').forEach(a=>a.onclick=e=>{
    rpc('notifications_read',{p_id:a.dataset.notice}).then(()=>refreshNoticeBadge()).catch(()=>{});
    const notice=rows.find(n=>n.id===a.dataset.notice);
    if(notice?.kind==='offer' && !a.hash.includes('/oferta/') && notice.season_id===S.sid){e.preventDefault();A.myNegotiations();}
   });
  }catch(e){err(e);}
 });
 U.register('registro-edit',async()=>{
  if(!isAdmin()){$('#app').innerHTML=empty('Registro exclusivo de administradores.');return;}
  $('#app').innerHTML=U.pageHead('Registro para el EDIT','Gimnasios y tarjetas efectivamente aplicados')+`<div class="card"><form id="edit-filters" class="of-filters"><div class="field"><label>Jugador, ID o equipo</label><input name="search"></div><div class="field"><label>Tipo</label><select name="kind"><option value="">Todos</option><option value="gym">Gimnasios</option><option value="card">Tarjetas</option></select></div><div class="field"><label>Desde</label><input name="from" type="date"></div><div class="field"><label>Hasta</label><input name="to" type="date"></div><div class="field"><label>Estado</label><select name="state"><option value="pending">Pendientes de trasladar</option><option value="all">Todos</option><option value="done">Trasladados</option></select></div><button>Filtrar</button></form></div><div id="edit-change-list"></div>`;
  $('#edit-filters').onsubmit=e=>{e.preventDefault();showChanges();};await showChanges();
 });
 async function showChanges(){
  try{const f=new FormData($('#edit-filters'));let request=sb().from('edit_changes').select('*').order('created_at',{ascending:false});if(f.get('kind'))request=request.eq('kind',f.get('kind'));if(f.get('from'))request=request.gte('created_at',f.get('from')+'T00:00:00-03:00');if(f.get('to'))request=request.lte('created_at',f.get('to')+'T23:59:59.999-03:00');if(f.get('state')==='pending')request=request.is('exported_at',null);if(f.get('state')==='done')request=request.not('exported_at','is',null);
   let rows=[];for(let start=0;;start+=1000){const part=await q(request.range(start,start+999));rows.push(...part);if(part.length<1000)break;}
   const search=String(f.get('search')||'').trim().toLowerCase();rows=rows.filter(r=>!search||[r.player_name,r.pes_id,r.club_name].join(' ').toLowerCase().includes(search));
   const groups=new Map();for(const r of rows){if(!groups.has(r.player_id))groups.set(r.player_id,[]);groups.get(r.player_id).push(r);}
   $('#edit-change-list').innerHTML=`<div class="card"><div class="row"><button class="secondary" id="edit-export">Exportar detalle CSV</button><button class="secondary" id="edit-export-summary">Exportar resumen CSV</button><button id="edit-mark">Marcar seleccionados como trasladados</button><button class="secondary" id="edit-unmark">Volver a pendiente</button></div><p class="small muted mt">${rows.length} aplicaciones · ${groups.size} jugadores. Marcá como trasladados después de copiarlos al EDIT. Una importación diferente no puede borrar mejoras pendientes.</p><div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="edit-all" aria-label="Seleccionar todos"></th><th>Fecha / origen</th><th>Jugador / ID</th><th>DT / equipo</th><th>Cambio aplicado</th><th>Estado</th></tr></thead><tbody>${rows.map(r=>`<tr><td><input type="checkbox" data-edit-id="${r.id}"></td><td>${date(r.created_at)}<br>${esc(r.source)}</td><td>${U.playerLabel({name:r.player_name,pes_id:r.pes_id})}<br>ID: ${r.pes_id||'Sin vincular'}</td><td>${esc(r.actor_name||'Sistema')}<br>${esc(r.club_name||'')}</td><td>${changeDetails(r)}</td><td>${r.exported_at?'Trasladado · '+date(r.exported_at):'Pendiente'}</td></tr>`).join('')}</tbody></table></div></div><div class="card"><h3>Resumen por jugador</h3>${[...groups.values()].map(g=>`<details class="mb"><summary>${esc(g[0].player_name)} · ID: ${g[0].pes_id||'Sin vincular'} · ${g.length} aplicaciones</summary>${g.slice().reverse().map(r=>`<p>${date(r.created_at)} · ${changeDetails(r)}</p>`).join('')}</details>`).join('')||empty('No hay cambios con estos filtros.')}</div>`;
   $('#edit-all').onchange=e=>document.querySelectorAll('[data-edit-id]').forEach(c=>c.checked=e.target.checked);
   const mark=async done=>{const ids=[...document.querySelectorAll('[data-edit-id]:checked')].map(c=>c.dataset.editId);if(!ids.length)return toast('Seleccioná los registros.','error');await rpc('edit_change_mark',{p_ids:ids,p_done:done});await showChanges();};$('#edit-mark').onclick=()=>mark(true).catch(err);$('#edit-unmark').onclick=()=>mark(false).catch(err);
   $('#edit-export').onclick=()=>downloadCSV('cambios-edit.csv',rows.map(csvChange));
   $('#edit-export-summary').onclick=()=>downloadCSV('resumen-edit.csv',[...groups.values()].map(g=>({...csvChange({...g[0],before_data:g.at(-1).before_data}),aplicaciones:g.length,desde:g.at(-1).created_at,historial:g.slice().reverse().map(r=>r.source+': '+JSON.stringify(r.details)).join(' | ')})));
  }catch(e){err(e);}
 }
 function changeDetails(r){return r.kind==='gym'?`<b>Gimnasio +${r.details.boost||'?'}</b> · Media ${r.before_data.overall??'—'} → ${r.after_data.overall??'—'}<details><summary>Habilidades antes / después</summary>${Object.entries(r.after_data.stats||{}).map(([k,v])=>`${esc(k)}: ${esc(r.before_data.stats?.[k]??'—')} → ${esc(v)}`).join('<br>')}</details>`:`<b>Tarjeta ${esc(r.details.card?cardLabel(r.details.card):'actualizada')}</b><details><summary>Antes / después</summary>${U.playerCards(r.before_data.cards)} → ${U.playerCards(r.after_data.cards)}</details>`;}
 function csvChange(r){const row={fecha:r.created_at,temporada:r.season_id,jugador:r.player_name,pes_id:r.pes_id,equipo:r.club_name,dt:r.actor_name,tipo:r.kind,origen:r.source,edad_jugador:r.details.player_age??'',edad_maxima:r.details.max_age??'',grupo_tarjeta:r.details.card?(r.details.card[0]==='P'?'Estilos de juego':'Habilidades especiales'):'',aumento:r.details.boost||'',tarjeta:r.details.card||'',media_antes:r.before_data.overall,media_despues:r.after_data.overall,trasladado:r.exported_at||''};for(const side of ['before','after']){const d=r[side+'_data'],label=side==='before'?'antes':'despues';for(const [key,value]of Object.entries(d.stats||{}))row[label+'_'+key]=value;row[label+'_estilos_P']=(d.cards?.playing_styles||[]).join(', ');row[label+'_habilidades_S']=(d.cards?.special_skills||[]).join(', ');}return row;}
 function downloadCSV(name,rows){if(!rows.length)return toast('No hay registros para exportar.','error');const cell=v=>{let s=String(v??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const keys=[...new Set(rows.flatMap(Object.keys))];const text='\ufeff'+[keys,...rows.map(r=>keys.map(k=>r[k]))].map(r=>r.map(cell).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
})();
