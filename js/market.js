/* =====================================================================
   UML - mercado de pases y Mi equipo
   ===================================================================== */
(() => {
  const { $, esc, fmt, fmtM, date, POS, S, toast, modal, closeModal, err, isAdmin, rpc, opt, club, player, comp, st, profile, managerName, squad, cfg, crest, clubLabel, sancBadges, pageHead, refresh, register, client } = U;
  const sb = () => client();
  const myST = () => st(S.myClub);
  const available = (cid) => { const t = st(cid); return Number(t?.budget || 0) - Number(t?.reserved || 0); };

  // ---------------- MERCADO ----------------
  let mTab = 'transferibles', negotiationView = null;
  const historyPageSize = 15;
  const closedOffers = ['executed','rejected','cancelled','countered'];
  const historyPages = {transfers: 0, negotiations: 0};
  let historyContext, marketVersion = 0;
  const clubOffers = (query, cid) => query.or(`buyer_club_id.eq.${cid},seller_club_id.eq.${cid}`);
  const involvesClub = (offer, cid) => offer.buyer_club_id === cid || offer.seller_club_id === cid;
  const marketFilters = new Map();
  const searchKey = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es');
  A.myNegotiations = () => { mTab='ofertas'; negotiationView='reply';const hash=`#/s/${S.sid}/mercado`;if(location.hash===hash)U.route();else location.hash=hash; };
  A.mTab = async (key, button) => {
    if (key==='ofertas' && mTab!==key) negotiationView=null;
    mTab = key;
    const restoreFocus = button === document.activeElement;
    if (location.hash.includes('/mercado/oferta/')) { location.hash=`#/s/${S.sid}/mercado`; return; }
    await U.route();
    if (restoreFocus && mTab === key && document.activeElement === document.body) $('.market-sections [aria-pressed="true"]')?.focus();
  };
  register('mercado', async (view, offerId) => {
    const version = ++marketVersion;
    const target = view==='oferta' && /^[a-f0-9-]{36}$/i.test(offerId || '') ? offerId : null;
    if (target) mTab='ofertas';
    const my = S.myClub; const s = S.season; const routeHash=location.hash; const tab = mTab;
    const sid = S.sid, context = `${sid}/${my}`;
    if (context !== historyContext) {
      historyContext = context;
      historyPages.transfers = historyPages.negotiations = 0;
    }
    const current = () => version === marketVersion && routeHash === location.hash && mTab === tab;
    let historyData, activeOffers;
    let capacity = new Map();
    if (tab==='historial') {
      historyData = await loadMarketHistory('transfers', sid, my);
    } else if (tab==='ofertas' && my) {
      const [active, history] = await Promise.all([
        clubOffers(sb().from('offers').select('*').eq('season_id',sid).in('status',['pending','accepted']),my)
          .order('created_at',{ascending:false}).order('id',{ascending:false}),
        loadMarketHistory('negotiations', sid, my, target)
      ]);
      if (!current()) return;
      activeOffers = active.error
        ? S.offers.filter(o => involvesClub(o,my) && ['pending','accepted'].includes(o.status))
        : active.data || [];
      if (!active.error) S.offers = S.offers.filter(o => !involvesClub(o,my) || closedOffers.includes(o.status)).concat(activeOffers);
      historyData = history;
      const pending = activeOffers.filter(o => o.status==='pending').map(o => o.id);
      if (pending.length) {
        try {
          const rows = await rpc('market_offer_slots', { p_offers: pending });
          capacity = new Map((rows || []).map(row => [row.offer_id,row]));
        } catch (_) { /* El servidor vuelve a comprobar los cupos al confirmar. */ }
      }
    }
    if (!current()) return;
    if (historyData && !historyData.error) historyPages[tab==='historial' ? 'transfers' : 'negotiations'] = historyData.page;
    const catalogTabs = [['transferibles', 'Transferibles'], ['cedibles', 'Cedibles'], ['libres', 'Agentes libres']];
    const trackingTabs = [['ofertas', `Mis negociaciones${my ? pendingCount() : ''}`], ['espera', `Lista de espera (${S.queue.length})`], ['historial', 'Últimos pases']];
    const head = pageHead('Mercado de pases', esc(s.name), `<span class="badge ${s.market_open ? 'green' : 'red'}" style="font-size:13px;padding:6px 12px">${s.market_open ? 'Mercado abierto' : 'Mercado cerrado'}</span>`) +
      (!s.market_open ? `<div class="alert warn"><b>${esc(s.market_label || 'Mercado cerrado')}.</b> Podés negociar y acordar, pero los pases, fichajes y liberaciones se ejecutan cuando el staff abra el próximo mercado.</div>` : '') +
      (!S.user ? '<div class="alert info"><a href="#/login">Ingresá</a> para participar del mercado.</div>' : (!my ? '<div class="alert info">No dirigís ningún equipo en esta temporada; podés mirar el mercado.</div>' : `<div class="alert info row between"><span class="row">${clubLabel(my, false)}<span>Disponible: <span class="money">${fmt(available(my))}</span></span>${Number(myST()?.reserved) ? `<span class="muted small">(reservado ${fmtM(myST().reserved)})</span>` : ''}</span><span>Plantel: <b>${squadCountLabel(my)}</b></span></div>`));
    let body = '', catalog;
    if (tab === 'transferibles' || tab === 'cedibles') {
      const loan = tab === 'cedibles';
      const list = S.players.filter(p => p.club_id && (loan ? p.loan_listed : p.transfer_listed) && !p.loan_from_club_id);
      catalog = { list, price: true, club: true, empty: `No hay jugadores ${tab} por ahora. Entrá a cualquier equipo para ofertar por un jugador que no esté en lista.`,
        actions: p => U.marketPlayerActions(p,loan) };
    } else if (tab === 'libres') {
      let auctionPlayers=[];
      try { const result=await sb().from('auctions').select('player_id,pes_id').eq('status','open'); if(!result.error) auctionPlayers=result.data||[]; } catch (_) {}
      if(!current())return;
      body = `<p class="muted small">Los agentes libres se fichan sin costo. ${s.market_open ? '' : 'Con el mercado cerrado, el fichaje queda en lista de espera.'}</p>`;
      catalog = { list: S.players.filter(p => !p.club_id), empty: 'No hay agentes libres.',
        actions: p => my ? (auctionPlayers.some(a=>a.player_id===p.id || (p.option_file_id && Number(a.pes_id)===Number(p.option_file_id))) ? '<span class="badge">En subasta</span>' : p.pending_club_id ? '<span class="badge">Incorporación pendiente</span>' : S.queue.some(q => q.player_id === p.id) ? '<span class="badge">En espera</span>' : `<button class="sm" onclick="A.sign('${p.id}')">Fichar</button>`) : '' };
    } else if (tab === 'ofertas') body = offersPanel(target, activeOffers || [], historyData, capacity);
    else if (tab === 'espera') {
      body = S.queue.length ? `<table><thead><tr><th>Tipo</th><th>Detalle</th><th>Equipo</th><th>Desde</th></tr></thead><tbody>${S.queue.map((q) => { const o = q.kind === 'offer' ? S.offers.find((x) => x.id === q.ref_id) : null; return `<tr><td><span class="badge">${{ offer: o?.is_release_clause ? 'Cláusula' : o?.is_loan ? 'Cesión' : 'Pase', free_sign: 'Fichaje libre', release: 'Liberación', auction: 'Subasta', raffle: 'Sorteo', training: 'Gimnasio' }[q.kind]}</span></td><td>${o ? offerSummary(o) : U.playerLabel(player(q.player_id))}</td><td>${q.club_id ? clubLabel(q.club_id) : ''}</td><td class="muted small">${date(q.created_at)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">No hay operaciones esperando el próximo mercado.</div>';
    } else {
      const hist = historyData.items;
      body = hist.length ? `<div class="market-transfers">${hist.map(transferCard).join('')}</div>` :
        historyData.error ? '' : '<div class="empty">Todavía no hubo pases.</div>';
      body += historyNavigation('transfers', historyData);
    }
    const group = (label, items) => `<div><div class="kicker">${label}</div><div class="tabs">${items.map(([key, text]) => `<button type="button" class="${key === tab ? 'active' : ''}" aria-pressed="${key === tab}" onclick="A.mTab('${key}',this)">${text}</button>`).join('')}</div></div>`;
    $('#app').innerHTML = head + `<div id="market-bank-notice"></div><nav class="market-sections" aria-label="Secciones del mercado">${group('Buscar jugadores', catalogTabs)}${group('Seguimiento', trackingTabs)}</nav>
      <section class="card"><div class="row between mb"><h2 class="market-heading">${[...catalogTabs,...trackingTabs].find(([key]) => key === tab)[1]}</h2>${catalog ? '<span id="market-count" class="muted small" role="status"></span>' : ''}</div>
      ${catalog ? body + marketFilterFields(catalog.price) : ['historial','ofertas'].includes(tab) ? body : `<div class="table-wrap">${body}</div>`}</section>`;
    if (catalog) bindMarketFilters(catalog, tab);
    if (tab==='historial') mountTransferReactions($('#app'));
    if (historyData) bindHistoryNavigation();
    if (tab==='ofertas') {
      const tabs=[...document.querySelectorAll('[data-neg-view]')];
      tabs.forEach(button=>button.onclick=()=>{
        negotiationView=button.dataset.negView;
        tabs.forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button));});
        document.querySelectorAll('[data-neg-panel]').forEach(p=>p.hidden=p.dataset.negPanel!==negotiationView);
      });
      if (target) $('[data-notice-target]')?.scrollIntoView({block:'nearest'});
    }
    U.mountBankMarketNotice($('#market-bank-notice'));
  });
  async function loadMarketHistory(key, sid, cid, target) {
    const transfers = key === 'transfers';
    const query = (columns, options) => {
      const season = sb().from('offers').select(columns, options).eq('season_id', sid);
      return transfers ? season.eq('status','executed') : clubOffers(season.in('status',closedOffers),cid);
    };
    let page = historyPages[key];
    try {
      if (target) {
        const found = await query('id,created_at').eq('id', target).maybeSingle();
        if (found.error) throw found.error;
        if (found.data) {
          const {id, created_at} = found.data;
          const newer = await query('id',{count:'exact',head:true})
            .or(`created_at.gt.${created_at},and(created_at.eq.${created_at},id.gt.${id})`);
          if (newer.error) throw newer.error;
          page = Math.floor((newer.count || 0) / historyPageSize);
        }
      }
      const fetchPage = pageNumber => {
        const start = pageNumber * historyPageSize;
        let sorted = query('*',{count:'exact'});
        if (transfers) sorted = sorted.order('executed_at',{ascending:false,nullsFirst:false});
        return sorted.order('created_at',{ascending:false}).order('id',{ascending:false})
          .range(start, start + historyPageSize - 1);
      };
      let result = await fetchPage(page);
      if (page && (result.error?.code === 'PGRST103' || (!result.error && !result.data?.length))) {
        page = 0;
        result = await fetchPage(page);
      }
      if (result.error) throw result.error;
      return {items:result.data || [], total:result.count || 0, page};
    } catch (_) {
      return {items:[], page, error:true};
    }
  }
  function historyNavigation(key, history) {
    const {total,page,error} = history;
    const pages = Math.ceil(total / historyPageSize);
    if (!error && pages <= 1) return '';
    return `<nav class="of-pagination" data-market-history="${key}" aria-label="${key==='transfers'?'Páginas de últimos pases':'Páginas del historial'}">
      ${error ? `<span class="muted small">No se pudo cargar esta página.</span><button type="button" class="secondary sm" data-history-page="${page}">Reintentar</button>` :
        `<button type="button" class="secondary sm" data-history-page="${page-1}" ${page===0?'disabled':''}>Anterior</button>
        <span class="small" role="status">Página ${page+1} de ${pages}</span>
        <button type="button" class="secondary sm" data-history-page="${page+1}" ${page+1>=pages?'disabled':''}>Siguiente</button>`}
      </nav>`;
  }
  function bindHistoryNavigation() {
    const nav = $('[data-market-history]');
    if (!nav) return;
    const key = nav.dataset.marketHistory;
    nav.querySelectorAll('button').forEach(button=>button.onclick=async()=>{
      const nextPage = Number(button.dataset.historyPage);
      historyPages[key] = nextPage;
      if (key === 'negotiations') negotiationView = 'history';
      if (location.hash.includes('/mercado/oferta/')) {
        window.history.replaceState(window.history.state,'',`#/s/${S.sid}/mercado`);
      }
      const hash = location.hash;
      const label = button.textContent;
      await U.route();
      if (location.hash !== hash || mTab !== (key==='transfers'?'historial':'ofertas')) return;
      const heading = $('.market-heading');
      heading?.setAttribute('tabindex','-1');
      heading?.focus();
      if (label === 'Reintentar' && historyPages[key] === nextPage) {
        $('[data-market-history] [data-history-page]:only-of-type')?.focus();
      }
    });
  }
  function marketFilterFields(price) {
    return `<div class="market-filters">
      <div><label for="market-search">Jugador</label><input id="market-search" type="search" placeholder="Nombre o apellido"></div>
      <div><label for="market-position">Posición</label><select id="market-position"><option value="">Todas</option>${Object.keys(POS).map(key => opt(key, key, '')).join('')}</select></div>
      <div><label for="market-order">Orden</label><select id="market-order"><option value="name">Nombre</option>${price ? '<option value="value">Menor valor</option>' : ''}<option value="rating">Mayor media</option></select></div>
    </div><div id="market-results" class="table-wrap"></div>`;
  }
  function bindMarketFilters(catalog, tab) {
    const fields = { search: $('#market-search'), position: $('#market-position'), order: $('#market-order') };
    const key = `${S.sid}/${tab}`;
    const state = marketFilters.get(key) || { search: '', position: '', order: 'name' };
    const sort = {
      value: (a,b) => (a.value ?? Infinity) - (b.value ?? Infinity),
      rating: (a,b) => Number(b.overall ?? -1) - Number(a.overall ?? -1),
      name: () => 0
    };
    function render() {
      const term = searchKey(state.search.trim());
      const rows = catalog.list.filter(p => searchKey(p.name || '').includes(term) && (!state.position || p.position === state.position));
      rows.sort((a,b) => sort[state.order](a,b) || (a.name || '').localeCompare(b.name || '', 'es'));
      $('#market-count').textContent = `${rows.length} ${rows.length === 1 ? 'jugador' : 'jugadores'}`;
      $('#market-results').innerHTML = rows.length ? playersTable(rows, catalog) : `<div class="empty">${catalog.list.length ? 'No hay jugadores con esos filtros.' : catalog.empty}</div>`;
    }
    for (const [name,field] of Object.entries(fields)) {
      field.value = state[name];
      field.addEventListener(name === 'search' ? 'input' : 'change', () => {
        state[name] = field.value;
        marketFilters.set(key,state);
        render();
      });
    }
    render();
  }
  const pendingCount = () => { const n = S.offers.filter((o) => o.status === 'pending' && o.responder_turn === S.myClub).length; return n ? ` (${n})` : ''; };
  const squadCountLabel = (cid) => { const n = squad(cid).length; const lim = cfg().squad_limit; const pend = S.queue.filter((q) => q.club_id === cid && ['free_sign', 'auction', 'raffle'].includes(q.kind)).length; const returning = S.players.filter(p => !p.retired && p.loan_offer_id && p.loan_from_club_id === cid).length; return `<span style="color:${n >= lim ? 'var(--red)' : 'inherit'}">${n}/${lim}</span>${pend ? ` <span class="muted small">+${pend} por ingresar</span>` : ''}${returning ? ` <span class="muted small">+${returning} con cupo reservado por cesión</span>` : ''}`; };
  function playersTable(list, opts = {}) {
    return `<table class="market-players"><thead><tr><th>Jugador</th>${opts.club ? '<th class="market-column-wide">Equipo</th>' : ''}<th>Pos</th><th class="num market-column-wide">Edad</th><th class="num">Media</th>${opts.price ? '<th class="num">Valor</th>' : ''}<th aria-label="Acciones"></th></tr></thead><tbody>${list.map((p) => `<tr><td><a href="#/s/${S.sid}/jugador/${p.id}" class="market-player-link"><b>${U.playerLabel(p)}</b></a> ${sancBadges(p.id)}<small class="market-player-extra muted">${opts.club ? `${esc(club(p.club_id)?.name)} · ` : ''}${p.age} años</small></td>${opts.club ? `<td class="market-column-wide">${clubLabel(p.club_id)}</td>` : ''}<td>${U.positionBadge(p.position)}</td><td class="num market-column-wide">${p.age}</td><td class="num">${U.rating(p.overall, true)}</td>${opts.price ? `<td class="num">${p.value == null ? '—' : fmtM(p.value)}</td>` : ''}<td class="right">${opts.actions ? opts.actions(p) : ''}</td></tr>`).join('')}</tbody></table>`;
  }
  const transferArrow = (left) => `<svg class="transfer-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${left ? 'M21 12H3m0 0 5-5m-5 5 5 5' : 'M3 12h18m0 0-5-5m5 5-5 5'}"/></svg>`;
  const loanLengths = { 1: 'Media temporada', 2: '1 temporada' };
  const loanReturnLabels = {
    midpoint: 'Mercado de mitad de temporada',
    closing: 'Cierre de temporada',
    next_midpoint: 'Mercado de mitad de la temporada siguiente',
  };
  function loanSchedule(o) {
    if (!o.is_loan) return '';
    const length = loanLengths[o.loan_half_seasons];
    const milestone = loanReturnLabels[o.loan_return_phase];
    return [length && 'Duración: ' + length,
      o.loan_returned_at ? 'Devuelto el ' + date(o.loan_returned_at) : milestone && 'Devolución: ' + milestone,
      !length && 'Devolución al cierre de temporada'].filter(Boolean).join(' · ');
  }
  const loanTerms = o => o.is_loan ? `<div class="transfer-terms"><b>${esc(loanSchedule(o))}</b>
    ${o.loan_terms ? `<div class="mt"><b>Condiciones de la cesión</b><div>${esc(o.loan_terms)}</div></div>` : ''}</div>` : '';
  const loanFields = (length = 2, value = '') => `<div class="field">
    <label for="offer-loan-length">Duración de la cesión</label><select id="offer-loan-length" name="loan_half_seasons" required>
      ${Object.entries(loanLengths).map(([n, label]) => opt(n,label,String(length))).join('')}
    </select><p class="help">El plazo empieza cuando se ejecuta la cesión. Media temporada cubre un tramo y 1 temporada cubre dos.</p></div>
    <div class="field"><label for="offer-loan-terms">Condiciones de la cesión (opcional)</label>
    <textarea id="offer-loan-terms" name="loan_terms" maxlength="1000" rows="3">${esc(value)}</textarea></div>`;
  function transferCard(o) {
    const buyer = { club: club(o.buyer_club_id), ids: o.players_give || [], money: Number(o.money_give) };
    const seller = { club: club(o.seller_club_id), ids: o.players_ask || [], money: Number(o.money_ask) };
    const exchange = buyer.ids.length && seller.ids.length;
    const sides = exchange || !seller.ids.length ? [buyer, seller] : [seller, buyer];
    const kind = o.is_release_clause ? 'Cláusula' : o.is_loan ? 'Cesión' : exchange ? 'Intercambio' : 'Traspaso';
    const name = side => esc(side.club?.name || 'Club');
    const badge = side => `<span class="transfer-crest" role="img" aria-label="${name(side)}" title="${name(side)}">${side.club?.crest_url ? crest(side.club) : esc(side.club?.name?.slice(0, 3).toUpperCase() || '—')}</span>`;
    const assets = (side, textOnly) => {
      const players = side.ids.map(id => player(id) || { name: 'Jugador' });
      const names = textOnly
        ? players.map(p => esc(p.name)).reduce((label, next, i) => label + (i ? (i === players.length - 1 ? ' y ' : ', ') : '') + next, '')
        : players.map(p => U.playerLabel(p, 18)).join('<span aria-hidden="true">, </span>');
      return names + (side.money > 0 ? `<span class="money">${names ? ' + ' : ''}${fmtM(side.money)}</span>` : '');
    };
    const transfers = sides.flatMap((side, i) => side.ids.length || side.money > 0 ? [{ side, left: i === 1 }] : []);
    const movement = ({side, left}) => `<span class="transfer-move${left ? ' is-return' : ''}">${transferArrow(left)}<span><span class="sr-only">${name(side)} ofrece </span>${assets(side, false)}</span></span>`;
    const line = ({side}) => `<li><b>${name(side)}</b> ${o.is_loan && side === seller && side.ids.length ? 'cede a' : side.ids.length ? 'ofrece a' : 'paga'} ${assets(side, true)}.</li>`;
    return `<article class="transfer-entry"><details class="transfer-card"><summary class="transfer-summary">
      ${badge(sides[0])}<span class="transfer-moves">${transfers.map(movement).join('')}</span>${badge(sides[1])}
      <span class="transfer-meta"><span class="badge ${o.is_loan ? 'amber' : 'blue'}">${kind}</span><time class="small muted">${date(o.executed_at || o.created_at)}</time><span class="transfer-chevron" aria-hidden="true">⌄</span></span>
      </summary><div class="transfer-detail"><ul>${transfers.map(line).join('')}</ul>${loanTerms(o)}</div></details>
      <div class="transfer-reactions" data-transfer-reactions="${esc(o.id)}" hidden></div></article>`;
  }
  const transferEmojis = [
    ['👍','Me gusta'], ['👎','No me gusta'], ['👏','Aplausos'], ['🔥','Fuego'],
    ['💸','Dinero volando'], ['💨','Humo'], ['😂','Risa'], ['😭','Llanto'], ['😡','Enojo']
  ];
  async function mountTransferReactions(host) {
    const entries = new Map([...host.querySelectorAll('[data-transfer-reactions]')]
      .map(node => [node.dataset.transferReactions, node]));
    if (!entries.size) return;
    let rows;
    try {
      rows = await rpc('transfer_reaction_totals', {p_offers: [...entries.keys()]});
    } catch (_) {
      if (entries.values().next().value.isConnected) {
        const message = document.createElement('p');
        message.className = 'small muted';
        message.textContent = 'No se pudieron cargar las reacciones.';
        host.querySelector('.market-transfers')?.before(message);
      }
      return;
    }
    for (const row of rows || []) {
      const entry = entries.get(row.offer_id);
      if (entry?.isConnected) renderTransferReactions(entry, row);
    }
  }
  function renderTransferReactions(entry, row, restoreFocus = false) {
    const reactions = transferEmojis.filter(([emoji]) => row.counts[emoji] > 0);
    entry.hidden = !row.can_react && !reactions.length;
    entry.innerHTML = `<div class="transfer-reaction-bar">${reactions.map(([emoji,label]) => {
      const count = row.counts[emoji];
      const text = `${emoji} <span>${count}</span>`;
      const description = `${label} · ${count} ${count===1?'reacción':'reacciones'}`;
      return row.can_react
        ? `<button type="button" class="secondary sm" data-reaction="${emoji}" aria-label="${description}" aria-pressed="${row.mine===emoji}">${text}</button>`
        : `<span class="transfer-reaction-count" aria-label="${description}">${text}</span>`;
    }).join('')}${row.can_react ? '<button type="button" class="secondary sm" data-reaction-toggle aria-expanded="false">😊 Reaccionar</button>' : ''}</div>
    ${row.can_react ? `<div class="transfer-reaction-picker" role="group" aria-label="Elegí una reacción" hidden>
      ${transferEmojis.map(([emoji,label]) => `<button type="button" class="secondary sm" data-reaction="${emoji}" aria-label="${label}" title="${label}" aria-pressed="${row.mine===emoji}">${emoji}</button>`).join('')}
    </div>` : ''}`;
    if (!row.can_react) return;
    const toggle = entry.querySelector('[data-reaction-toggle]');
    const picker = entry.querySelector('.transfer-reaction-picker');
    const setOpen = open => {
      toggle.setAttribute('aria-expanded', String(open));
      picker.hidden = !open;
    };
    toggle.onclick = () => setOpen(picker.hidden);
    entry.onkeydown = event => {
      if (event.key === 'Escape' && !picker.hidden) {
        event.stopPropagation();
        setOpen(false);
        toggle.focus();
      }
    };
    if (restoreFocus) (entry.querySelector('.transfer-reaction-bar [aria-pressed="true"]') || toggle).focus();
    const buttons = [...entry.querySelectorAll('button')];
    entry.querySelectorAll('[data-reaction]').forEach(button => button.onclick=async () => {
      const emoji = button.dataset.reaction;
      buttons.forEach(item => item.disabled=true);
      try {
        const [updated] = await rpc('transfer_reaction_set', {p_offer: row.offer_id,p_emoji: row.mine===emoji?null:emoji});
        if (entry.isConnected && updated) {
          renderTransferReactions(entry, updated, true);
          return;
        }
      } catch (error) {
        if (entry.isConnected) err(error);
      }
      buttons.forEach(item => item.disabled=false);
    });
  }
  function offerSummary(o) {
    const names = (ids) => (ids || []).map((id) => `<b>${U.playerLabel(player(id))}</b>`).join(', ');
    const parts = [];
    if (o.players_ask?.length) parts.push(`${o.is_loan ? 'cesión de ' : ''}${names(o.players_ask)} de ${esc(club(o.seller_club_id)?.name)}`);
    if (o.players_give?.length) parts.push(`${names(o.players_give)} de ${esc(club(o.buyer_club_id)?.name)}`);
    let money = '';
    if (Number(o.money_give) > 0) money = ` + <span class="money">${fmtM(o.money_give)}</span> que paga ${esc(club(o.buyer_club_id)?.name)}`;
    if (Number(o.money_ask) > 0) money = ` + <span class="money">${fmtM(o.money_ask)}</span> que paga ${esc(club(o.seller_club_id)?.name)}`;
    return `${esc(club(o.buyer_club_id)?.name)} ↔ ${esc(club(o.seller_club_id)?.name)}: ${parts.join(' por ')}${money}`;
  }
  const STATUS = { pending: ['Pendiente', 'blue'], accepted: ['Acordado · espera mercado', 'amber'], executed: ['Ejecutado', 'green'], rejected: ['Rechazada', 'red'], cancelled: ['Cancelada', ''], countered: ['Contraofertada', ''] };
  function negotiationPlayer(id, compact = false) {
    const p = player(id);
    return `<span class="neg-player">${compact ? esc(p?.name || 'Jugador') : U.playerLabel(p, 25)} ${p?.position ? U.positionBadge(p.position) : ''} ${p?.overall != null ? U.rating(p.overall, true) : ''}</span>`;
  }
  const offerKind = o => o.is_release_clause ? 'Cláusula' : o.is_loan ? 'Cesión' : o.players_ask.length && o.players_give.length ? 'Intercambio' : 'Traspaso';
  function assetsList(ids, amount) {
    return `<ul>${ids.map(id => `<li>${negotiationPlayer(id)}</li>`).join('')}${amount > 0 ? `<li class="money">${fmt(amount)}</li>` : ''}${!ids.length && !amount ? '<li class="muted">—</li>' : ''}</ul>`;
  }
  function offersPanel(target, mine, history, capacity) {
    const my = S.myClub; if (!my) return '<div class="empty">Necesitás dirigir un equipo para negociar.</div>';
    const groups = [
      ['reply','Por responder','No tenés ofertas por responder.',mine.filter(o => o.status === 'pending' && o.responder_turn === my)],
      ['waiting','Esperando respuesta','No hay ofertas esperando respuesta.',mine.filter(o => o.status === 'pending' && o.responder_turn !== my)],
      ['queued','Por ejecutar','No hay acuerdos por ejecutar.',mine.filter(o => o.status === 'accepted')],
      ['history','Historial','Todavía no hay negociaciones en el historial.',history.items]
    ];
    const selected = groups.find(group => group[3].some(o => o.id === target))?.[0]
      || negotiationView || groups.find(group => group[3].length)?.[0] || 'reply';
    const row = (o, key) => {
      const buyer = o.buyer_club_id === my;
      const [incoming, outgoing, receives, pays] = buyer
        ? [o.players_ask, o.players_give, Number(o.money_ask), Number(o.money_give)]
        : [o.players_give, o.players_ask, Number(o.money_give), Number(o.money_ask)];
      const other = club(buyer ? o.seller_club_id : o.buyer_club_id);
      const who = incoming[0] || outgoing[0];
      const projected = capacity.get(o.id);
      const limit = cfg().squad_limit;
      const ownCount = squad(my).length;
      const ownNet = o.is_loan && !buyer ? 0 : incoming.length-outgoing.length;
      const myMissing = projected ? (buyer ? projected.buyer_missing : projected.seller_missing)
        : Math.max(0,ownCount+ownNet-limit);
      const theirMissing = projected ? (buyer ? projected.seller_missing : projected.buyer_missing)
        : Math.max(0,squad(other?.id).length+(o.is_loan && buyer ? 0 : -ownNet)-limit);
      const pending = key === 'reply' || key === 'waiting';
      const waitingForMarket = o.wait_for_squad_slot && !S.season.market_open;
      const canConfirm = !myMissing && !theirMissing && !waitingForMarket;
      const confirmLabel = !S.season.market_open && !waitingForMarket ? 'Acordar para el próximo mercado'
        : o.is_loan ? 'Confirmar cesión' : 'Confirmar traspaso';
      const actions = key === 'reply' ? `<button class="sm"${canConfirm ? '' : ' disabled'} onclick="A.respond('${o.id}',true)">${confirmLabel}</button>
        <button class="sm secondary" onclick="A.counterModal('${o.id}')">Contraoferta</button><button class="sm danger" onclick="A.respond('${o.id}',false)">Rechazar</button>`
        : key === 'waiting' ? `<button class="sm secondary" onclick="A.cancelOffer('${o.id}')">Cancelar oferta</button>` : '';
      const cupos = missing => `${missing} ${missing===1 ? 'cupo' : 'cupos'}`;
      const slotNotice = pending && (myMissing || theirMissing || waitingForMarket) ? `<div class="alert warn small">
        ${myMissing ? `<p><b>Plantel ${ownCount}/${limit}</b> · Liberá ${cupos(myMissing)} para confirmar. <a href="${teamLink('plantel')}">Ir a Mi plantel</a></p>` : ''}
        ${theirMissing ? `<p><b>${esc(other?.name || 'El otro club')}</b> tiene que liberar ${cupos(theirMissing)}.</p>` : ''}
        ${waitingForMarket ? '<p>Podrás confirmar cuando reabra el mercado y haya cupo.</p>' : ''}</div>` : '';
      const [label,color] = pending && myMissing ? [`${myMissing===1?'Falta':'Faltan'} ${cupos(myMissing)}`,'amber']
        : pending && theirMissing ? ['El otro club necesita cupo','amber']
        : pending && waitingForMarket ? ['Espera apertura','amber'] : key === 'reply' ? ['Por responder','amber']
        : key === 'waiting' ? ['Enviada','blue'] : key === 'queued' ? ['Acordada','amber'] : STATUS[o.status];
      return `<details class="neg-card" ${o.id === target ? 'open data-notice-target' : ''}><summary>
        <span class="neg-club">${other?.crest_url ? crest(other) : `<span class="neg-crest">${esc(other?.name?.slice(0,2).toUpperCase() || '—')}</span>`}
          <span><strong>${esc(other?.name || 'Club')}</strong><small>${offerKind(o)}${who ? ' · '+negotiationPlayer(who,true) : ''}</small></span></span>
        <span class="neg-state"><span class="badge ${color}">${label}</span><time>${date(o.executed_at || o.resolved_at || o.created_at)}</time></span><span class="neg-chevron" aria-hidden="true">⌄</span>
      </summary><div class="neg-detail"><div class="neg-assets"><section><h4>Recibís</h4>${assetsList(incoming,receives)}</section><section><h4>Entregás</h4>${assetsList(outgoing,pays)}</section></div>
        ${loanTerms(o)}${slotNotice}${key === 'queued' ? '<p class="muted small">Se ejecuta cuando reabra el mercado.</p>' : ''}
        <p class="muted tiny">Propuso ${esc(profile(o.created_by)?.username || 'el DT')}${o.parent_offer_id ? ' · Contraoferta' : ''}</p>
        ${actions ? `<div class="row neg-actions">${actions}</div>` : ''}</div></details>`;
    };
    return `<div class="tabs neg-tabs" aria-label="Estado de las negociaciones">${groups.map(([key,label,,items]) => `<button type="button" class="${key===selected?'active':''}" data-neg-view="${key}" aria-pressed="${key===selected}">${label} <span>${key==='history'?(history.error?'—':history.total):items.length}</span></button>`).join('')}</div>
      ${groups.map(([key,,empty,items]) => `<div data-neg-panel="${key}" class="neg-list" ${selected===key?'':'hidden'}>${items.length ? items.map(o=>row(o,key)).join('') : key==='history' && history.error ? '' : `<p class="neg-empty muted">${empty}</p>`}
        ${key==='history'?historyNavigation('negotiations',history):''}</div>`).join('')}`;
  }

  function openOffer({ buyerId, sellerId, initial, counter }) {
    const my = S.myClub, sid = S.sid, isBuyer = my === buyerId;
    const other = isBuyer ? sellerId : buyerId;
    const desired = initial.players_ask || [], offered = initial.players_give || [];
    const pay = Number(isBuyer ? initial.money_give : initial.money_ask) || 0;
    const receive = Number(isBuyer ? initial.money_ask : initial.money_give) || 0;
    const pool = id => squad(id).filter(p => !p.loan_from_club_id && !clauseQueued(p.id));
    function checks(id, name, selected) {
      return pool(id).map(p => `<label class="check"><input type="checkbox" name="${name}" value="${p.id}" ${selected.includes(p.id)?'checked':''}> ${negotiationPlayer(p.id)}</label>`).join('');
    }
    modal(`<div class="offer-builder"><h2>${counter ? 'Contraoferta' : !isBuyer ? 'Ofrecer jugador' : initial.is_loan ? 'Pedir cesión' : 'Nueva oferta'}</h2><p class="muted small">${esc(club(my)?.name)} → ${esc(club(other)?.name)}</p>
      <form id="market-offer-form">
      <div class="offer-layout"><div class="offer-fields">
        ${counter ? `<div class="kicker">${offerKind(initial)}</div>` : `<div class="field"><label for="offer-kind">Tipo de operación</label><select id="offer-kind" name="kind"><option value="transfer">Traspaso</option><option value="loan" ${initial.is_loan?'selected':''}>Cesión</option></select></div>`}
        <section class="offer-block"><h3>${isBuyer ? 'Pedís' : 'Entregás'}</h3><div class="offer-selected" data-offer-selected="ask"></div>
          <details><summary data-offer-picker>${desired.length ? 'Cambiar o sumar jugadores' : 'Elegir jugadores'}</summary><div class="offer-roster">${checks(sellerId,'ask',desired)}</div></details></section>
        <section class="offer-block" data-offer-exchange><h3>${isBuyer ? 'Ofrecés' : 'Pedís'}</h3><div class="offer-selected" data-offer-selected="give"></div>
          <details><summary>${isBuyer ? 'Incluir jugadores de tu equipo' : 'Incluir jugadores del otro equipo'}</summary><div class="offer-roster">${checks(buyerId,'give',offered)}</div></details></section>
        <section class="offer-block"><h3>Dinero</h3><div class="offer-money-fields"><div class="field"><label for="offer-money">Importe (${U.CUR})</label>
          ${U.numberInput({ id:'offer-money',name:'amount',min:0,step:1,value:pay || receive || 0 })}</div>
          <div class="field"><label for="offer-money-direction">Forma</label><select id="offer-money-direction" name="direction"><option value="pay">Pago</option><option value="receive" ${receive?'selected':''}>Pido a cambio</option></select></div></div></section>
        <fieldset class="offer-loan" data-offer-loan>${loanFields(initial.loan_half_seasons ?? 2,initial.loan_terms || '')}</fieldset>
      </div><aside class="offer-review"><h3>Resumen de la oferta</h3><div data-offer-summary></div>
        <p class="small muted">Saldo disponible <b>${fmt(available(my))}</b></p><p class="small muted">Plantel <b>${squadCountLabel(my)}</b></p></aside></div>
      <footer class="offer-footer"><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button><button type="submit">${counter ? 'Enviar contraoferta' : 'Enviar oferta'}</button></footer>
      </form></div>`, true);
    const form = $('#market-offer-form');
    const loan = () => counter ? initial.is_loan : form.elements.kind.value === 'loan';
    const fieldValues = () => {
      const f = U.numericFormData(form);
      const amount = Number(f.get('amount') || 0);
      const payNow = f.get('direction') === 'pay' ? amount : 0, askNow = f.get('direction') === 'receive' ? amount : 0;
      return { ask:f.getAll('ask'), give:loan()?[]:f.getAll('give'), payNow, askNow, money_give:isBuyer?payNow:askNow,
        money_ask:isBuyer?askNow:payNow, loan_terms:f.get('loan_terms')?.trim()||null, loan_half_seasons:Number(f.get('loan_half_seasons')) };
    };
    const selectedLabels = (ids) => ids.map(id=>negotiationPlayer(id)).join('');
    function sync() {
      const lending = loan(), exchange = form.querySelector('[data-offer-exchange]'), terms = form.querySelector('[data-offer-loan]');
      exchange.hidden = lending;
      terms.hidden = terms.disabled = !lending;
      form.querySelector('[data-offer-picker]').textContent = lending ? 'Elegir jugador para la cesión' : 'Cambiar o sumar jugadores';
      const values = fieldValues();
      form.querySelector('[data-offer-selected=ask]').innerHTML = selectedLabels(values.ask);
      form.querySelector('[data-offer-selected=give]').innerHTML = selectedLabels(values.give);
      const [incoming,outgoing] = isBuyer ? [values.ask,values.give] : [values.give,values.ask];
      form.querySelector('[data-offer-summary]').innerHTML = `<h4>Recibís</h4>${assetsList(incoming,values.askNow)}
        <h4>Entregás</h4>${assetsList(outgoing,values.payNow)}${lending ? `<p class="muted small">${loanLengths[values.loan_half_seasons] || ''}</p>
          ${values.loan_terms ? `<p class="offer-terms-preview small">${esc(values.loan_terms)}</p>` : ''}` : ''}`;
    }
    form.addEventListener('input', event => {
      const selected = event.target;
      if (loan() && selected.name === 'ask' && selected.checked) {
        form.querySelectorAll('input[name=ask]:checked').forEach(input => { if (input !== selected) input.checked=false; });
      }
      if (loan() && selected.name === 'kind') {
        [...form.querySelectorAll('input[name=ask]:checked')].slice(1).forEach(input=>input.checked=false);
      }
      sync();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const values = fieldValues(), isLoan = loan(), submit = event.submitter || form.querySelector('button[type=submit]');
      if (submit.disabled || S.sid!==sid || S.myClub!==my) return;
      if (isLoan && values.ask.length!==1) return toast('Elegí un jugador para la cesión.', 'error');
      if (!isLoan && !values.ask.length && !values.give.length) return toast('Elegí al menos un jugador.', 'error');
      const proposal = {p_ask:values.ask,p_give:values.give,p_money_give:values.money_give,p_money_ask:values.money_ask,
        ...(isLoan ? { p_loan_terms:values.loan_terms,p_loan_half_seasons:values.loan_half_seasons } : {})};
      submit.disabled = true;
      try {
        await (counter ? rpc('counter_offer',{p_offer:counter,...proposal}) : isBuyer
          ? rpc('create_offer',{p_season:sid,p_buyer:buyerId,p_seller:sellerId,p_is_loan:isLoan,...proposal})
          : rpc('market_make_offer',{p_season:sid,p_buyer:buyerId,p_seller:sellerId,p_is_loan:isLoan,p_from_seller:true,...proposal}));
        if (form.isConnected) closeModal();
        toast(counter ? 'Contraoferta enviada' : 'Oferta enviada. El otro DT tiene que responder.', 'ok');
        mTab='ofertas'; negotiationView='waiting'; await refresh();
      } catch (error) { err(error); }
      finally { submit.disabled=false; }
    });
    sync();
  }
  A.offerModal = (sellerId, pid, loan = false) => {
    const p = player(pid);
    if (!S.myClub || !p || p.club_id!==sellerId || p.loan_from_club_id || clauseQueued(pid)) return;
    openOffer({ buyerId:S.myClub,sellerId,initial:{ players_ask:[pid],is_loan:loan,money_give:p.value || 0 }});
  };
  A.offerOwnPlayer = pid => {
    const p = player(pid), seller = S.myClub, sid = S.sid;
    if (!seller || !p || p.club_id!==seller || p.loan_from_club_id || clauseQueued(pid) ||
        S.season.status!=='active' || S.season.historical) return;
    const rivals = S.seasonTeams.filter(team => team.club_id!==seller && team.manager_id && club(team.club_id))
      .map(team => club(team.club_id)).sort((a,b) => a.name.localeCompare(b.name,'es'));
    if (!rivals.length) return toast('No hay otro club con DT asignado.', 'error');
    modal(`<h2>Ofrecer a ${esc(p.name)}</h2><form id="offer-own-player">
      <div class="field"><label for="offer-destination">Club interesado</label><select id="offer-destination" required>
        <option value="">Elegí un club</option>${rivals.map(c => opt(c.id,`${c.name} · ${squad(c.id).length}/${cfg().squad_limit}`,'')).join('')}
      </select></div><button type="submit">Continuar</button></form>`);
    $('#offer-own-player').onsubmit=event=>{
      event.preventDefault();
      const buyer=$('#offer-destination').value;
      if (S.sid!==sid || S.myClub!==seller || !rivals.some(c=>c.id===buyer)) return;
      openOffer({buyerId:buyer,sellerId:seller,initial:{players_ask:[pid],money_give:p.value || 0}});
    };
  };
  A.counterModal = oid => {
    const initial = S.offers.find(o=>o.id===oid);
    if (!initial || initial.status!=='pending' || initial.responder_turn!==S.myClub) return;
    openOffer({buyerId:initial.buyer_club_id,sellerId:initial.seller_club_id,initial,counter:oid});
  };

  function clauseQueued(id) {
    return S.offers.some(o => o.status==='accepted' && o.is_release_clause && o.players_ask.includes(id));
  }
  U.marketPlayerActions = (p, loan = false) => {
    if (!S.myClub || S.myClub===p.club_id || !p.club_id || p.loan_from_club_id || S.season?.status!=='active' || S.season.historical) return '';
    if (clauseQueued(p.id)) return '<span class="badge amber">Cláusula en espera</span>';
    return `<span class="market-player-actions"><button class="sm" onclick="A.offerModal('${p.club_id}','${p.id}',${loan})">${loan?'Pedir cesión':'Ofertar'}</button>
      ${Number(p.release_clause)>0 ? `<button class="sm danger" onclick="A.releaseClause('${p.id}')">Cláusula</button>` : ''}</span>`;
  };
  A.releaseClause = pid => {
    const p = player(pid), sid = S.sid, buyer = S.myClub;
    if (!p || !buyer || p.club_id===buyer || clauseQueued(pid) || !(Number(p.release_clause)>0)) return;
    const amount=Number(p.release_clause), budget=available(buyer), open=S.season.market_open;
    const seller=club(p.club_id)?.name || 'el club de origen';
    modal(`<div class="clause-modal"><h2>Pagar cláusula de rescisión</h2>
      <div class="clause-player">${U.playerLabel(p,48)} ${U.positionBadge(p.position)} ${U.rating(p.overall,true)}</div>
      <div class="clause-route">${clubLabel(p.club_id,false)} <span aria-hidden="true">→</span> ${clubLabel(buyer,false)}</div>
      <dl class="clause-cost"><dt>Pago a ${esc(seller)}</dt><dd>${fmt(amount)}</dd></dl>
      <dl class="clause-impact"><div><dt>Saldo ${open?'restante':'libre tras reservar'}</dt><dd>${amount>budget?'Saldo insuficiente':fmt(budget-amount)}</dd></div>
        <div><dt>Plantel tras el fichaje</dt><dd>${squad(buyer).length+1}/${cfg().squad_limit}</dd></div></dl>
      <p class="small muted">${open?'El jugador se incorpora al confirmar el pago.':'El saldo y el cupo quedan reservados. El jugador sigue en su club hasta que reabra el mercado.'}</p>
      <div class="offer-footer"><button class="secondary" type="button" onclick="U.closeModal()">Volver</button>
        <button type="button" id="clause-confirm" ${amount>budget?'disabled':''}>${open?'Pagar y fichar':'Confirmar cláusula'}</button></div></div>`);
    const submit=$('#clause-confirm');
    submit.onclick=async()=>{
      if(submit.disabled || S.sid!==sid || S.myClub!==buyer) return;
      submit.disabled=true;
      try {
        const id=await rpc('pay_release_clause',{p_season:sid,p_buyer:buyer,p_player:pid,p_amount:amount});
        if (submit.isConnected) closeModal();
        await refresh();
        toast(S.offers.some(o=>o.id===id&&o.status==='executed')?'Fichaje confirmado':'Cláusula registrada en lista de espera','ok');
      } catch (error) { err(error); }
      finally { submit.disabled=false; }
    };
  };
  A.respond = async (oid, accept) => {
    const offer = S.offers.find(o => o.id === oid);
    const terms = offer?.loan_terms, schedule = offer && loanSchedule(offer);
    if (accept && !confirm('Al aceptar, el acuerdo es vinculante y no se puede cancelar. ' + (S.season.market_open ? 'Se ejecuta ahora.' : 'Se ejecutará al abrir el próximo mercado.') + (schedule ? '\n\n' + schedule : '') + (terms ? '\n\nCondiciones de la cesión\n' + terms : '') + '\n\n¿Confirmás?')) return;
    try { await rpc('respond_offer', { p_offer: oid, p_accept: accept }); toast(accept ? 'Acuerdo cerrado' : 'Oferta rechazada', 'ok'); refresh(); } catch (x) { err(x); }
  };
  A.cancelOffer = async (oid) => { try { await rpc('cancel_offer', { p_offer: oid }); toast('Oferta cancelada', 'ok'); refresh(); } catch (x) { err(x); } };
  A.sign = async (pid) => { const p = player(pid); if (!confirm(`¿Fichar a ${p.name} como agente libre (sin costo)?`)) return; try { await rpc('sign_free_agent', { p_season: S.sid, p_player: pid, p_club: S.myClub }); toast(S.season.market_open ? '¡Fichaje realizado!' : 'Fichaje en lista de espera', 'ok'); refresh(); } catch (x) { err(x); } };
  A.release = async (pid) => { const p = player(pid); if (!confirm(`¿Liberar a ${p.name}? Pasa a ser agente libre sin costo ni compensación.`)) return; try { await rpc('release_player', { p_season: S.sid, p_player: pid }); toast(S.season.market_open ? 'Jugador liberado' : 'Liberación en lista de espera', 'ok'); refresh(); } catch (x) { err(x); } };

  // ---------------- MI EQUIPO ----------------
  const teamGroups = [
    ['', [['resumen', 'Resumen'], ['bitacora', 'Bitácora del DT']]],
    ['Equipo', [['plantel', 'Plantel'], ['formacion', 'Formación'], ['gimnasio', 'Gimnasio']]],
    ['Economía', [['caja', 'Libro de caja'], ['premios', 'Mis premios'], ['sponsor', 'Sponsor']]],
    ['Club', [['estadio', 'Estadio']]]
  ];
  const teamIcons = {
    resumen:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    bitacora:'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4',
    plantel:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
    formacion:'M5 3h14v18H5z M5 12h14 M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
    gimnasio:'M6 8h3v8H6z M15 8h3v8h-3z M9 12h6 M3 10v4 M21 10v4',
    caja:'M4 6h16v13H4z M4 6l12-3v3 M20 10h-6v5h6 M16 12.5h.01',
    premios:'M3 8h18v4H3z M5 12v8h14v-8 M12 8v12 M12 8H8a2 2 0 1 1 2-2l2 2Zm0 0h4a2 2 0 1 0-2-2l-2 2Z',
    sponsor:'M4 7h16v12H4z M9 7V4h6v3 M4 12h16 M10 12v3h4v-3',
    estadio:'M12 21s6-6 6-11a6 6 0 1 0-12 0c0 5 6 11 6 11Z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    publica:'M2 12s3-6 10-6 10 6 10 6-3 6-10 6-10-6-10-6Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6'
  };
  const teamIcon = key => `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${teamIcons[key]}"/></svg>`;
  const teamLink = (section = 'resumen') => `#/s/${S.sid}/mi-equipo${section === 'resumen' ? '' : '/'+section}`;
  const pendingOffers = () => S.offers.filter(o => o.status === 'pending' && o.responder_turn === S.myClub).length;
  register('mi-equipo', async (section) => {
    const my = S.myClub;
    const app = $('#app');
    if (!my) {
      app.innerHTML = pageHead('Mi equipo') + '<div class="empty">No dirigís ningún equipo en esta temporada. Pedile al staff que te asigne uno.</div>';
      return;
    }
    const c = club(my), t = myST(), season = S.season, hash = location.hash;
    const teamPage = teamGroups.flatMap(([, items]) => items).find(([key]) => key === section);
    const [active, title] = teamPage || ['resumen', 'Resumen'];
    const league = S.competitions.find(x => x.kind === 'league' && U.compClubs(x.id).includes(my));
    const pos = league ? U.standings(league.id).find(r => r.club_id === my)?.pos : null;
    const toAnswer = pendingOffers();
    const stat = (value, label) => `<div class="stat"><div class="v">${value}</div><div class="l">${label}</div></div>`;
    app.innerHTML = `<header class="card navy team-banner"><div class="row team-identity">${crest(c, 'xl')}<div><div class="kicker">Mi equipo</div><h1>${esc(c.name)}</h1></div></div>
      <div class="team-metrics">${stat(fmtM(available(my)), `Disponible${Number(t.reserved) ? ' · res. '+fmtM(t.reserved) : ''}`)}${stat(pos == null ? '—' : pos+'°', 'Posición')}${stat(squad(my).length+'/'+cfg().squad_limit, 'Plantel')}</div></header>
      <div class="team-layout"><nav class="card team-menu" aria-label="Secciones de Mi equipo">
        ${teamGroups.map(([group, items]) => `<div class="team-menu-group">${group ? `<div class="kicker">${group}</div>` : ''}${items.map(([key, text]) => `<a href="${teamLink(key)}"${key === active ? ' aria-current="page"' : ''}>${teamIcon(key)}${text}</a>`).join('')}${group === 'Club' ? `<a href="#/s/${S.sid}/equipo/${my}">${teamIcon('publica')}Ficha pública</a>` : ''}</div>`).join('')}
      </nav><div class="team-content" id="my-team-content"></div></div>`;
    const host = $('#my-team-content');
    const current = () => location.hash === hash && S.season === season && S.myClub === my && host.isConnected;
    if (active === 'bitacora') return U.renderDtJournal(host);
    if (active === 'formacion') return U.renderFormation(my, host);
    if (active === 'premios') return U.renderMyPrizes(host);
    host.innerHTML = pageHead(title, 'Mi equipo');
    const write = body => { if (current()) host.insertAdjacentHTML('beforeend', body); };
    if (active === 'sponsor') {
      write('<div class="loading">Cargando sponsor…</div>');
      const sponsor = await U.sponsorCard(my);
      if (current()) host.querySelector('.loading').remove();
      write(sponsor);
    } else if (active === 'estadio') {
      write(U.stadiumCard(c, false));
    } else if (active === 'plantel') {
      write(`<section class="card"><p class="muted small">Podés editar valor, dorsal y estado en el mercado. Liberar un jugador es gratis y sin compensación.</p>${U.squadTable(my, { showClause:true, actions: p => p.loan_from_club_id ? '<span class="muted tiny">cedido</span>' : `<button class="sm secondary" onclick="A.editMyPlayer('${p.id}')">Editar</button> ${S.season.status==='active' && !S.season.historical && !clauseQueued(p.id) ? `<button class="sm secondary" onclick="A.offerOwnPlayer('${p.id}')">Ofrecer</button>` : ''} <button class="sm ghost" onclick="A.release('${p.id}')">Liberar</button>` })}</section>`);
    } else if (active === 'gimnasio') {
      await renderGym(my, host, write, current);
    } else if (active === 'caja') {
      const { data: tx, error } = await sb().from('transactions').select('*').eq('club_id', my).eq('season_id', S.sid).order('created_at', { ascending: false }).limit(200);
      if (error) return write('<div class="alert warn">No se pudo cargar el libro de caja. Volvé a intentarlo.</div>');
      let bal = Number(t.budget);
      const rows = (tx || []).map(x => { const row = { ...x, bal }; bal -= Number(x.amount); return row; });
      write(`<section class="card"><div class="table-wrap">${rows.length ? `<table><thead><tr><th>Fecha</th><th>Concepto</th><th class="num">Monto</th><th class="num">Saldo</th></tr></thead><tbody>${rows.map(x => `<tr><td class="muted small">${date(x.created_at)}</td><td>${esc(x.description)}</td><td class="num money ${x.amount < 0 ? 'neg' : ''}">${x.amount >= 0 ? '+' : '−'}${fmtM(Math.abs(x.amount))}</td><td class="num muted">${fmtM(x.bal)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Sin movimientos.</div>'}</div></section>`);
    } else {
      write(`<div id="team-bank-summary"></div><div class="team-overview"><section class="card tint"><h2>Formación</h2><p>Revisá titulares, banco y táctica antes de simular.</p><a class="btn" href="${teamLink('formacion')}">Abrir formación</a></section>
        <section class="card"><h2>Datos del club</h2><dl class="team-facts"><div><dt>Estadio</dt><dd><a href="${teamLink('estadio')}">${esc(c.stadium_name || 'Estadio sin nombre')}</a></dd></div><div><dt>Sponsor</dt><dd><a href="${teamLink('sponsor')}">Ver contrato de la temporada</a></dd></div><div><dt>Ofertas por responder</dt><dd>${toAnswer}${toAnswer ? ' · <button class="xs secondary" onclick="A.myNegotiations()">Ver negociaciones</button>' : ''}</dd></div></dl></section></div>`);
      U.mountBankSummary(host.querySelector('#team-bank-summary'));
    }
  });

  const gymBands = [
    { min: 16, max: 20, limit: 3 },
    { min: 21, max: 23, limit: 2 },
    { min: 24, max: 26, limit: 1 },
  ];

  async function renderGym(my, host, write, current) {
    const eligible = squad(my).filter(p => !p.loan_from_club_id && p.age >= 16 && p.age <= 26);
    const result = eligible.length ? await sb().from('player_training').select('player_id,applied').eq('season_id', S.sid).in('player_id', eligible.map(p => p.id)) : { data: [] };
    if (!current()) return;
    if (result.error) return write('<div class="alert warn">No se pudieron consultar los entrenamientos. Volvé a intentarlo.</div>');
    const sessions = eligible.map(p => {
      const history = (result.data || []).filter(x => x.player_id === p.id);
      const { limit } = gymBands.find(band => p.age >= band.min && p.age <= band.max);
      return { p, limit, used: history.length, remaining: Math.max(0,limit-history.length), pending: history.filter(x => !x.applied).length };
    });
    const vouchers = Number(myST().gym_vouchers || 0);
    const cost = cfg().gym_cost;
    const open = S.season.market_open;
    const canTrain = !S.season.historical && ['active','draft'].includes(S.season.status);
    const summary = open ? 'La mejora se aplica al instante.' : 'Se paga ahora y la mejora se aplica al abrir el próximo mercado.';
    write(`<div class="gym-layout"><section class="card"><h2>Jugadores elegibles</h2>
      ${sessions.length ? `<div class="table-wrap"><table class="gym-player-table"><thead><tr><th>Jugador</th><th class="num">Media</th><th class="num" title="Entrenamientos restantes">Restan</th><th aria-label="Acciones"></th></tr></thead><tbody>${sessions.map(({p,remaining,pending})=>`<tr><td><b>${U.playerLabel(p)}</b> ${U.positionBadge(p.position)}<small class="muted gym-age">${p.age} años</small></td><td class="num">${U.rating(p.overall,true)}</td><td class="num">${remaining}</td><td><div class="row end gym-player-actions">
        <button class="sm secondary" type="button" data-gym-player="${p.id}" aria-label="Elegir a ${esc(p.name)}">Elegir</button>
        <button class="sm secondary" type="button" data-gym-calculate aria-label="Calcular para ${esc(p.name)}"${remaining || pending ? '' : ' disabled'}>Calcular</button>
      </div></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No tenés jugadores elegibles de 16 a 26 años.</div>'}</section>
      <aside class="gym-side"><section class="card tint" id="gym-selected" aria-label="Jugador seleccionado"${sessions.length ? '' : ' hidden'}></section>
      <section class="card"><h2>Cómo funciona</h2><dl class="team-facts"><div><dt>Mejora</dt><dd>+1 por sesión, con tope 99. Portería sube en arqueros y queda en 50 en jugadores de campo. La media se recalcula con PES.</dd></div><div><dt>Aplicación</dt><dd>${summary}</dd></div><div><dt>Costo por sesión</dt><dd>${fmtM(cost)} al UML Bank</dd></div>${gymBands.map(({min,max,limit})=>`<div><dt>${min}–${max} años</dt><dd>${limit} ${limit === 1 ? 'sesión' : 'sesiones'} por temporada</dd></div>`).join('')}<div><dt>Vales habituales</dt><dd>${vouchers} disponibles</dd></div></dl>
      <p class="muted small">Los vales de sorteo se usan en <a href="${teamLink('premios')}">Mis premios</a>.</p></section></aside></div>`);
    if (!sessions.length) return;
    const buttons = [...host.querySelectorAll('[data-gym-player]')];
    const panel = host.querySelector('#gym-selected');
    function select(session) {
      const {p,limit,used,remaining,pending} = session;
      buttons.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.gymPlayer === p.id)));
      panel.innerHTML = `<h2>${esc(p.name)}</h2><p class="muted small">${p.age} años · ${used}/${limit} sesiones usadas${pending ? ` · ${pending} pendiente${pending===1?'':'s'} de aplicar` : ''}</p>
        <p>${remaining ? `Le queda${remaining===1?'':'n'} ${remaining} entrenamiento${remaining===1?'':'s'} esta temporada.` : 'Alcanzó el límite de entrenamientos.'}</p>
        ${remaining && canTrain ? `<div class="row mt"><button type="button" class="sm" data-gym-train>Entrenar</button>${vouchers > 0 ? '<button type="button" class="sm secondary" data-gym-voucher>Usar vale</button>' : ''}</div>` : ''}`;
      panel.querySelector('[data-gym-train]')?.addEventListener('click',()=>reviewTraining(session,false,cost,open,current));
      panel.querySelector('[data-gym-voucher]')?.addEventListener('click',()=>reviewTraining(session,true,cost,open,current));
    }
    buttons.forEach((button,index) => button.addEventListener('click',() => {
      select(sessions[index]);
      if (matchMedia('(max-width:680px)').matches) panel.scrollIntoView({block:'nearest'});
    }));
    host.querySelectorAll('[data-gym-calculate]').forEach((button, index) => {
      button.onclick = () => calculateTraining(sessions[index]);
    });
    select(sessions.find(x=>x.remaining) || sessions[0]);
  }
  function calculateTraining({p, remaining, pending}) {
    const goalkeeper = p.position === 'ARQ';
    const original = Object.fromEntries(Object.entries(PES13.ABILITIES).map(([key, [, label]]) =>
      [key, p.stats?.[label]]));
    const source = p.option_file_data?.position === p.position ? p.option_file_data.source_position : null;
    const defaultPosition = p.position === 'DFC' ? 'CB' : Object.keys(PES13.POS).find(key => PES13.POS[key] === p.position);
    const position = source || defaultPosition;
    const formula = position === 'SW' ? 'SWP' : position;
    const complete = Object.entries(original).every(([key, value]) =>
      (!goalkeeper && key === 'GoalKeepingSkill') || (Number.isInteger(value) && value >= 0 && value <= 99));
    const title = `<h2>Calcular gimnasio · ${esc(p.name)}</h2>`;
    if (!complete || !Object.hasOwn(PES13.FORMULAS, formula)) {
      modal(title + '<p>Faltan habilidades PES completas o una posición natural válida para calcular la mejora.</p>');
      return;
    }

    modal(title + `<p class="muted small">Simulación de gimnasio habitual. No aplica entrenamientos ni genera cobros.</p>
      <div class="field"><label for="gym-calculate-sessions">Sesiones a simular</label>
        <select id="gym-calculate-sessions">${Array.from({length: remaining + 1}, (_, count) =>
          opt(count, count === 1 ? '1 sesión nueva' : `${count} sesiones nuevas`, remaining ? 1 : 0)).join('')}</select></div>
      ${pending ? `<p class="small muted">La proyección incluye ${pending} ${pending === 1 ? 'sesión pendiente' : 'sesiones pendientes'} de aplicar.</p>` : ''}
      <p id="gym-calculate-overall" aria-live="polite"></p>
      <div class="table-wrap"><table class="gym-calculation-table">
        <thead><tr><th scope="col">Habilidad</th><th scope="col" class="num">Actual</th><th scope="col" class="num">Proyectada</th><th scope="col" class="num">Cambio</th></tr></thead>
        <tbody id="gym-calculate-stats"></tbody></table></div>`);
    const select = $('#gym-calculate-sessions');
    const change = (before, after) => {
      if (before == null || before === after) return '—';
      const difference = after - before;
      return `<span class="${difference > 0 ? 'gym-gain' : ''}">${difference > 0 ? '+' : ''}${difference}</span>`;
    };
    const render = () => {
      const sessions = Number(select.value) + pending;
      const projected = sessions ? Object.fromEntries(Object.entries(original).map(([key, value]) =>
        [key, !goalkeeper && key === 'GoalKeepingSkill' ? 50 : Math.min(99, value + sessions)])) : original;
      const overall = sessions ? PES13.rating(projected, formula) : p.overall;
      const before = PES13.stats(original), after = PES13.stats(projected);
      $('#gym-calculate-overall').innerHTML = `<b>Media PES</b> ${U.rating(p.overall,true)} → ${U.rating(overall,true)} ${change(p.overall, overall)}`;
      $('#gym-calculate-stats').innerHTML = U.PES_ABILITY_GROUPS.map(([group, keys]) =>
        `<tr><th colspan="4">${group}</th></tr>${keys.map(key =>
          `<tr><th scope="row">${key}</th><td class="num">${before[key] ?? '—'}</td><td class="num">${after[key] ?? '—'}</td><td class="num">${change(before[key], after[key])}</td></tr>`
        ).join('')}`).join('');
    };
    select.onchange = render;
    render();
  }
  function reviewTraining({p,remaining}, voucher, cost, open, current) {
    const season = S.sid;
    const timing = open ? 'La mejora se aplica al instante.' : 'La mejora se aplica al abrir el próximo mercado.';
    modal(`<h2>Entrenar a ${esc(p.name)}</h2><p>${voucher ? 'Se usa 1 vale habitual ahora.' : `Costo: <b>${fmtM(cost)}</b> al UML Bank.`} ${timing}</p>
      <p>Se suma +1 a cada habilidad, con tope 99. ${p.position === 'ARQ' ? 'Portería también sube.' : 'Portería queda en 50.'} La media se recalcula con PES.</p><p>Sesiones restantes después de confirmar: <b>${remaining-1}</b>.</p>
      <div class="row"><button type="button" id="gym-confirm">Confirmar entrenamiento</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div>`);
    const button = $('#gym-confirm');
    button.onclick = async () => {
      if (!current() || button.disabled) return;
      button.disabled = true;
      try {
        await rpc('train_player', { p_season: season, p_player: p.id, p_use_voucher: voucher });
      } catch (error) {
        err(error);
        button.disabled = false;
        return;
      }
      if (button.isConnected) closeModal();
      toast('Entrenamiento registrado', 'ok');
      if (current()) await refresh();
    };
  }
  A.editMyPlayer = (pid) => {
    const p = player(pid);
    modal(`<h2>${U.playerLabel(p)}</h2><form onsubmit="A.saveMyPlayer(event,'${pid}')">
      <div class="fields"><div><label>Valor (${U.CUR})</label>${U.numberInput({ name: 'value', min: '0', step: '1', value: p.value ?? 0, required: true })}</div><div><label>Dorsal</label>${U.numberInput({ name: 'number', min: '1', max: '99', value: p.number ?? '' })}</div></div>
      <div class="field"><label for="player-release-clause">Cláusula de rescisión (${U.CUR})</label>
        ${U.numberInput({ id:'player-release-clause',name:'clause',min:1,max:9999999999999,step:1,value:p.release_clause ?? '' })}
        <p class="help">Dejá el importe vacío para quitar la cláusula.</p></div>
      <label class="check mb"><input type="checkbox" name="transfer" ${p.transfer_listed ? 'checked' : ''}> Transferible (aparece en el mercado)</label>
      <label class="check mb"><input type="checkbox" name="loan" ${p.loan_listed ? 'checked' : ''}> Cedible a préstamo</label>
      <div class="row"><button type="submit">Guardar</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div></form>`);
  };
  A.saveMyPlayer = async (e, pid) => { e.preventDefault(); const f = U.numericFormData(e.target); try { await rpc('update_my_player', { p_player: pid, p_season: S.sid, p_price: Number(f.get('value')), p_number: f.get('number') ? Number(f.get('number')) : null, p_transfer: !!f.get('transfer'), p_loan: !!f.get('loan'), p_release_clause:f.get('clause') ? Number(f.get('clause')) : null }); closeModal(); toast('Guardado', 'ok'); refresh(); } catch (x) { err(x); } };
})();
