/* =====================================================================
   UML - mercado de pases y Mi equipo
   ===================================================================== */
(() => {
  const { $, esc, fmt, fmtM, date, POS, S, toast, modal, closeModal, err, isAdmin, rpc, opt, club, player, comp, st, profile, managerName, squad, cfg, crest, clubLabel, sancBadges, pageHead, refresh, register, client } = U;
  const sb = () => client();
  const myST = () => st(S.myClub);
  const available = (cid) => { const t = st(cid); return Number(t?.budget || 0) - Number(t?.reserved || 0); };

  // ---------------- MERCADO ----------------
  let mTab = 'transferibles';
  const marketFilters = new Map();
  const searchKey = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es');
  A.myNegotiations = () => { mTab='ofertas';const hash=`#/s/${S.sid}/mercado`;if(location.hash===hash)U.route();else location.hash=hash; };
  A.mTab = async (key, button) => {
    mTab = key;
    const restoreFocus = button === document.activeElement;
    await U.route();
    if (restoreFocus && mTab === key && document.activeElement === document.body) $('.market-sections [aria-pressed="true"]')?.focus();
  };
  register('mercado', async () => {
    const my = S.myClub; const s = S.season; const routeHash=location.hash; const tab = mTab;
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
        actions: p => my && p.club_id !== my ? `<button class="sm" onclick="A.offerModal('${p.club_id}','${p.id}',${loan})">${loan ? 'Pedir cesión' : 'Ofertar'}</button>` : '' };
    } else if (tab === 'libres') {
      let auctionPlayers=[];
      try { const result=await sb().from('auctions').select('player_id,pes_id').eq('status','open'); if(!result.error) auctionPlayers=result.data||[]; } catch (_) {}
      if(location.hash!==routeHash || mTab!==tab)return;
      body = `<p class="muted small">Los agentes libres se fichan sin costo. ${s.market_open ? '' : 'Con el mercado cerrado, el fichaje queda en lista de espera.'}</p>`;
      catalog = { list: S.players.filter(p => !p.club_id), empty: 'No hay agentes libres.',
        actions: p => my ? (auctionPlayers.some(a=>a.player_id===p.id || (p.option_file_id && Number(a.pes_id)===Number(p.option_file_id))) ? '<span class="badge">En subasta</span>' : p.pending_club_id ? '<span class="badge">Incorporación pendiente</span>' : S.queue.some(q => q.player_id === p.id) ? '<span class="badge">En espera</span>' : `<button class="sm" onclick="A.sign('${p.id}')">Fichar</button>`) : '' };
    } else if (tab === 'ofertas') body = offersPanel();
    else if (tab === 'espera') {
      body = S.queue.length ? `<table><thead><tr><th>Tipo</th><th>Detalle</th><th>Equipo</th><th>Desde</th></tr></thead><tbody>${S.queue.map((q) => { const o = q.kind === 'offer' ? S.offers.find((x) => x.id === q.ref_id) : null; return `<tr><td><span class="badge">${{ offer: 'Pase', free_sign: 'Fichaje libre', release: 'Liberación', auction: 'Subasta', raffle: 'Sorteo', training: 'Gimnasio' }[q.kind]}</span></td><td>${o ? offerSummary(o) : U.playerLabel(player(q.player_id))}</td><td>${q.club_id ? clubLabel(q.club_id) : ''}</td><td class="muted small">${date(q.created_at)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">No hay operaciones esperando el próximo mercado.</div>';
    } else {
      const hist = S.offers.filter(o => o.status === 'executed')
        .sort((a, b) => new Date(b.executed_at || b.created_at) - new Date(a.executed_at || a.created_at)).slice(0, 40);
      body = hist.length ? `<div class="market-transfers">${hist.map(transferCard).join('')}</div>` : '<div class="empty">Todavía no hubo pases.</div>';
    }
    const group = (label, items) => `<div><div class="kicker">${label}</div><div class="tabs">${items.map(([key, text]) => `<button type="button" class="${key === tab ? 'active' : ''}" aria-pressed="${key === tab}" onclick="A.mTab('${key}',this)">${text}</button>`).join('')}</div></div>`;
    $('#app').innerHTML = head + `<div id="market-bank-notice"></div><nav class="market-sections" aria-label="Secciones del mercado">${group('Buscar jugadores', catalogTabs)}${group('Seguimiento', trackingTabs)}</nav>
      <section class="card"><div class="row between mb"><h2 class="market-heading">${[...catalogTabs,...trackingTabs].find(([key]) => key === tab)[1]}</h2>${catalog ? '<span id="market-count" class="muted small" role="status"></span>' : ''}</div>
      ${catalog ? body + marketFilterFields(catalog.price) : tab === 'historial' ? body : `<div class="table-wrap">${body}</div>`}</section>`;
    if (catalog) bindMarketFilters(catalog, tab);
    U.mountBankMarketNotice($('#market-bank-notice'));
  });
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
    const kind = o.is_loan ? 'Cesión' : exchange ? 'Intercambio' : 'Traspaso';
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
    return `<details class="transfer-card"><summary class="transfer-summary">
      ${badge(sides[0])}<span class="transfer-moves">${transfers.map(movement).join('')}</span>${badge(sides[1])}
      <span class="transfer-meta"><span class="badge ${o.is_loan ? 'amber' : 'blue'}">${kind}</span><time class="small muted">${date(o.executed_at || o.created_at)}</time><span class="transfer-chevron" aria-hidden="true">⌄</span></span>
      </summary><div class="transfer-detail"><ul>${transfers.map(line).join('')}</ul>${loanTerms(o)}</div></details>`;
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
  function offersPanel() {
    const my = S.myClub; if (!my) return '<div class="empty">Necesitás dirigir un equipo para negociar.</div>';
    const mine = S.offers.filter((o) => o.buyer_club_id === my || o.seller_club_id === my);
    const toAnswer = mine.filter((o) => o.status === 'pending' && o.responder_turn === my);
    const waiting = mine.filter((o) => o.status === 'pending' && o.responder_turn !== my);
    const agreed = mine.filter((o) => o.status === 'accepted');
    const past = mine.filter((o) => ['executed', 'rejected', 'cancelled', 'countered'].includes(o.status)).slice(0, 20);
    const row = (o, actions = '') => `<div class="list-item"><div>${offerSummary(o)}${loanTerms(o)}<div class="muted tiny">${date(o.created_at)} · propuso ${esc(profile(o.created_by)?.username || '')}${o.parent_offer_id ? ' · contraoferta' : ''}</div></div><div class="row"><span class="badge ${STATUS[o.status][1]}">${STATUS[o.status][0]}</span>${actions}</div></div>`;
    return `<h3>Me toca responder (${toAnswer.length})</h3>${toAnswer.map((o) => row(o, `<button class="sm" onclick="A.respond('${o.id}',true)">Aceptar</button><button class="sm secondary" onclick="A.counterModal('${o.id}')">Contraoferta</button><button class="sm danger" onclick="A.respond('${o.id}',false)">Rechazar</button>`)).join('') || '<div class="empty">Nada pendiente.</div>'}
      <h3 class="mt">Esperando respuesta (${waiting.length})</h3>${waiting.map((o) => row(o, `<button class="sm secondary" onclick="A.cancelOffer('${o.id}')">Cancelar</button>`)).join('') || '<div class="empty">Ninguna.</div>'}
      <h3 class="mt">Acuerdos cerrados pendientes de ejecución (${agreed.length})</h3>${agreed.map((o) => row(o)).join('') || '<div class="empty">Ninguno.</div>'}
      <h3 class="mt">Historial</h3>${past.map((o) => row(o)).join('') || '<div class="empty">Sin historial.</div>'}`;
  }

  // ---------------- constructor de ofertas ----------------
  function offerForm(sellerId, prefill = {}) {
    const my = S.myClub; const mySquad = squad(my).filter((p) => !p.loan_from_club_id); const theirSquad = squad(sellerId).filter((p) => !p.loan_from_club_id);
    const check = (p, name, sel) => `<label class="check"><input type="checkbox" name="${name}" value="${p.id}" ${sel?.includes(p.id) ? 'checked' : ''}> ${U.positionBadge(p.position)} ${U.playerLabel(p)} <span class="muted tiny">${U.rating(p.overall, true)}${' · ' + fmtM(p.value)}</span></label>`;
    return `
      <div class="kicker mb">Pido de ${esc(club(sellerId)?.name)}</div><div class="check-list mb">${theirSquad.map((p) => check(p, 'ask', prefill.ask)).join('')}</div>
      ${prefill.loan ? '' : `<div class="kicker mb">Entrego de mi equipo (opcional)</div><div class="check-list mb">${mySquad.map((p) => check(p, 'give', prefill.give)).join('')}</div>`}
      <div class="fields"><div><label>Dinero que pago (${U.CUR})</label>${U.numberInput({ name: 'money_give', min: '0', step: '100000', value: prefill.money_give ?? 0 })}</div><div><label>Dinero que pido a cambio (${U.CUR})</label>${U.numberInput({ name: 'money_ask', min: '0', step: '100000', value: prefill.money_ask ?? 0 })}</div></div>
      ${prefill.loan ? loanFields(prefill.loan_half_seasons, prefill.loan_terms) : ''}
      <div class="help">Disponible: <b>${fmt(available(my))}</b> · Plantel: ${squadCountLabel(my)} (tope ${cfg().squad_limit}). El dinero va en un solo sentido.</div>`;
  }
  A.offerModal = (sellerId, pid, loan = false) => {
    if (!S.myClub) return toast('Necesitás dirigir un equipo para ofertar', 'error');
    modal(`<h2>${loan ? 'Pedir cesión' : 'Nueva oferta'} a ${esc(club(sellerId)?.name)}</h2>
      <form onsubmit="A.sendOffer(event,'${sellerId}',${loan})">${offerForm(sellerId, { ask: pid ? [pid] : [], loan, money_give: player(pid)?.value || 0 })}
      <div class="row"><button type="submit">Enviar oferta</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div></form>`, true);
  };
  const readOffer = (form) => { const f = U.numericFormData(form); return { ask: f.getAll('ask'), give: f.getAll('give'), money_give: Number(f.get('money_give') || 0), money_ask: Number(f.get('money_ask') || 0), loan_terms: f.get('loan_terms')?.trim() || null, loan_half_seasons: Number(f.get('loan_half_seasons')) }; };
  A.sendOffer = async (e, sellerId, loan) => {
    e.preventDefault(); const o = readOffer(e.target);
    try { await rpc('create_offer', { p_season: S.sid, p_buyer: S.myClub, p_seller: sellerId, p_ask: o.ask, p_give: o.give, p_money_give: o.money_give, p_money_ask: o.money_ask, p_is_loan: loan, ...(loan ? { p_loan_terms: o.loan_terms, p_loan_half_seasons: o.loan_half_seasons } : {}) }); closeModal(); toast('Oferta enviada. El otro DT tiene que responder.', 'ok'); mTab = 'ofertas'; refresh(); } catch (x) { err(x); }
  };
  A.counterModal = (oid) => {
    const o = S.offers.find((x) => x.id === oid);
    // el formulario siempre se expresa desde el comprador original; si soy el vendedor, invierto la vista
    const sellerId = o.seller_club_id; const buyerId = o.buyer_club_id;
    const check = (p, name, sel) => `<label class="check"><input type="checkbox" name="${name}" value="${p.id}" ${sel?.includes(p.id) ? 'checked' : ''}> ${U.positionBadge(p.position)} ${U.playerLabel(p)} <span class="muted tiny">${U.rating(p.overall, true)}</span></label>`;
    modal(`<h2>Contraoferta</h2><p class="muted small">Propuesta actual: ${offerSummary(o)}</p>
      <form onsubmit="A.sendCounter(event,'${oid}')">
        <div class="kicker mb">Jugadores de ${esc(club(sellerId)?.name)} que pasan a ${esc(club(buyerId)?.name)}</div><div class="check-list mb">${squad(sellerId).filter((p) => !p.loan_from_club_id).map((p) => check(p, 'ask', o.players_ask)).join('')}</div>
        ${o.is_loan ? '' : `<div class="kicker mb">Jugadores de ${esc(club(buyerId)?.name)} que pasan a ${esc(club(sellerId)?.name)}</div><div class="check-list mb">${squad(buyerId).filter((p) => !p.loan_from_club_id).map((p) => check(p, 'give', o.players_give)).join('')}</div>`}
        <div class="fields"><div><label>Dinero que paga ${esc(club(buyerId)?.name)}</label>${U.numberInput({ name: 'money_give', min: '0', step: '100000', value: o.money_give })}</div><div><label>Dinero que paga ${esc(club(sellerId)?.name)}</label>${U.numberInput({ name: 'money_ask', min: '0', step: '100000', value: o.money_ask })}</div></div>
        ${o.is_loan ? loanFields(o.loan_half_seasons ?? 2, o.loan_terms || '') : ''}
        <div class="row"><button type="submit">Enviar contraoferta</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div></form>`, true);
  };
  A.sendCounter = async (e, oid) => { e.preventDefault(); const o = readOffer(e.target); try { await rpc('counter_offer', { p_offer: oid, p_ask: o.ask, p_give: o.give, p_money_give: o.money_give, p_money_ask: o.money_ask, ...(o.loan_half_seasons ? { p_loan_terms: o.loan_terms, p_loan_half_seasons: o.loan_half_seasons } : {}) }); closeModal(); toast('Contraoferta enviada', 'ok'); refresh(); } catch (x) { err(x); } };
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
    ['', [['resumen', 'Resumen']]],
    ['Equipo', [['plantel', 'Plantel'], ['formacion', 'Formación'], ['gimnasio', 'Gimnasio']]],
    ['Economía', [['caja', 'Libro de caja'], ['premios', 'Mis premios'], ['sponsor', 'Sponsor']]],
    ['Club', [['estadio', 'Estadio']]]
  ];
  const teamIcons = {
    resumen:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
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
      write(`<section class="card"><p class="muted small">Podés editar valor, dorsal y estado en el mercado. Liberar un jugador es gratis y sin compensación.</p>${U.squadTable(my, { actions: p => p.loan_from_club_id ? '<span class="muted tiny">cedido</span>' : `<button class="sm secondary" onclick="A.editMyPlayer('${p.id}')">Editar</button> <button class="sm ghost" onclick="A.release('${p.id}')">Liberar</button>` })}</section>`);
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
      ${sessions.length ? `<div class="table-wrap"><table class="gym-player-table"><thead><tr><th>Jugador</th><th class="num">Media</th><th class="num" title="Entrenamientos restantes">Restan</th><th aria-label="Acciones"></th></tr></thead><tbody>${sessions.map(({p,remaining})=>`<tr><td><b>${U.playerLabel(p)}</b> ${U.positionBadge(p.position)}<small class="muted gym-age">${p.age} años</small></td><td class="num">${U.rating(p.overall,true)}</td><td class="num">${remaining}</td><td class="right"><button class="sm secondary" type="button" data-gym-player="${p.id}" aria-label="Elegir a ${esc(p.name)}">Elegir</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No tenés jugadores elegibles de 16 a 26 años.</div>'}</section>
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
    select(sessions.find(x=>x.remaining) || sessions[0]);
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
      <label class="check mb"><input type="checkbox" name="transfer" ${p.transfer_listed ? 'checked' : ''}> Transferible (aparece en el mercado)</label>
      <label class="check mb"><input type="checkbox" name="loan" ${p.loan_listed ? 'checked' : ''}> Cedible a préstamo</label>
      <div class="row"><button type="submit">Guardar</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div></form>`);
  };
  A.saveMyPlayer = async (e, pid) => { e.preventDefault(); const f = U.numericFormData(e.target); try { await rpc('update_my_player', { p_player: pid, p_season: S.sid, p_price: Number(f.get('value')), p_number: f.get('number') ? Number(f.get('number')) : null, p_transfer: !!f.get('transfer'), p_loan: !!f.get('loan') }); closeModal(); toast('Guardado', 'ok'); refresh(); } catch (x) { err(x); } };
})();
