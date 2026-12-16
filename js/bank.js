/* Configuración de premios y administración de préstamos del UML Bank. */
(() => {
  const { S, $, esc, fmt, date, pageHead, client, rpc, isAdmin, toast, err, modal, closeModal } = U;
  const cap = 85000000;
  const leagueAmounts = {
    premier: [120, 100, 85, 75, 65, 55, 45, 35, 25],
    championship: [65, 55, 48, 42, 36, 30, 25, 20, 15],
  };
  const prizeGroups = [
    ['Premier', leagueAmounts.premier.map((value,i)=>['premier'+(i+1),`Puesto ${i+1}`,value])],
    ['Championship', leagueAmounts.championship.map((value,i)=>['championship'+(i+1),`Puesto ${i+1}`,value])],
    ['UML Cup', [['cup1','Campeón',80],['cup2','Subcampeón',55],['cup_sf','Semifinales',40],['cup_qf','Cuartos',20],['cup_group','Fase de grupos',5]]],
    ['UML Supercup', [['supercup1','Campeón',30],['supercup2','Subcampeón',15]]],
    ['Individual', [['golden_ball','Balón de Oro',15]]],
  ];
  const prizeKeys = prizeGroups.flatMap(([,fields])=>fields.map(([key])=>key));
  const path = page => `#/s/${S.sid}/${page}`;
  const deposit = (field, label, value) =>
    `<label>${label}${U.numberInput({name:'prize_'+field,value,min:0,max:1e12,required:true})}</label>`;
  const seasonAllowsLoans = () => !S.season?.historical && ['active','draft'].includes(S.season?.status);
  U.prizeFields = (values = {}) => `<div class="kicker mb">Premios económicos · UML Bank</div>
    <p class="small muted">Los nuevos importes se aplican al liquidar cada competencia. Las liquidaciones ya calculadas conservan sus montos.</p>
    ${prizeGroups.map(([label, fields]) => `<details class="mb"><summary><b>${label}</b></summary><div class="fields mt">
      ${fields.map(([key,name,value])=>deposit(key,name,values[key]??value*1e6)).join('')}</div></details>`).join('')}`;
  U.readSeasonPrizes = form => Object.fromEntries(prizeKeys.filter(key=>form.has('prize_'+key))
    .map(key=>[key,Number(form.get('prize_'+key))]));

  const amount = value => fmt(value);
  const milestoneName = value => value==='midpoint' ? 'Mitad de temporada' : 'Cierre de temporada';
  const changed = () => U.refresh();
  function loanDetails(loans) {
    return loans.map(loan => `<details class="mb"><summary><b>${amount(loan.principal)}</b> · ${date(loan.requested_at)} ·
      ${{pending:'Pendiente de aprobación',approved:loan.installments.every(i=>+i.paid>=+i.amount)?'Pagado':'Aprobado',rejected:'Rechazado'}[loan.status]}</summary>
      ${loan.installments.map(i=>`<p class="small mt">${milestoneName(i.milestone)}${i.due_at?' · '+date(i.due_at):''}
        · Cuota ${amount(i.amount)} · Cobrado ${amount(i.paid)} · Restan ${amount(+i.amount-+i.paid)}</p>`).join('')}</details>`).join('');
  }
  function clubLoans(view, withDetails = false) {
    const loans=view.loans.filter(l=>l.club_id===S.myClub);
    const installments=loans.flatMap(l=>l.installments);
    const principal=loans.filter(l=>l.season_id===S.sid&&l.status==='approved').reduce((sum,l)=>sum+Number(l.principal),0);
    const requested=loans.filter(l=>l.season_id===S.sid&&l.status==='pending').reduce((sum,l)=>sum+Number(l.principal),0);
    const total=installments.reduce((sum,i)=>sum+Number(i.amount),0);
    const paid=installments.reduce((sum,i)=>sum+Number(i.paid),0);
    const overdue=Number(loans[0]?.overdue||0);
    const upcoming=['midpoint','closing'].map(stage=>[stage,installments.filter(i=>!i.due_at&&i.milestone===stage).reduce((sum,i)=>sum+Number(i.amount)-Number(i.paid),0)]).find(([,value])=>value>0);
    return `<section class="card"><div class="row between"><h3>Préstamos UML Bank</h3>
      ${withDetails ? '' : `<a class="btn sm secondary" href="${path('banco')}">Ver préstamos</a>`}</div>
      ${overdue ? `<div class="alert warn"><b>Compras bloqueadas.</b> Tenés ${amount(overdue)} vencidos. Podés vender jugadores para saldar la deuda.</div>` : ''}
      <dl class="team-facts"><div><dt>Capital aprobado esta temporada</dt><dd>${amount(principal)}</dd></div>
      ${requested ? `<div><dt>Solicitado y pendiente de aprobación</dt><dd>${amount(requested)}</dd></div>` : ''}
      <div><dt>Cupo por solicitar</dt><dd>${amount(Math.max(0,cap-principal-requested))}</dd></div>
      <div><dt>Total a devolver</dt><dd>${amount(total)}</dd></div><div><dt>Cobrado</dt><dd>${amount(paid)}</dd></div>
      <div><dt>Pendiente de devolución</dt><dd>${amount(total-paid)}</dd></div>
      ${upcoming?`<div><dt>Próximo descuento · ${milestoneName(upcoming[0])}</dt><dd>${amount(upcoming[1])}</dd></div>`:''}</dl>
      ${withDetails ? loanDetails(loans) : ''}<a href="${path('mi-equipo/caja')}">Consultar Libro de caja</a></section>`;
  }
  U.mountBankSummary = async host => {
    try {
      const view = await rpc('bank_view',{p_season:S.sid});
      if (host.isConnected && view?.loans?.some(l=>l.club_id===S.myClub)) host.innerHTML=clubLoans(view);
    } catch (_) { /* El resumen del equipo sigue disponible durante la instalación. */ }
  };
  U.mountBankMarketNotice = async host => {
    if (!host || !S.myClub) return;
    try {
      const view = await rpc('bank_view',{p_season:S.sid});
      const overdue=Number(view?.loans?.find(loan=>loan.club_id===S.myClub)?.overdue||0);
      if (host.isConnected && overdue>0) host.innerHTML=`<div class="alert warn"><b>Compras bloqueadas.</b>
        Cuota vencida de ${amount(overdue)}. Tu club puede vender jugadores.
        <a href="${path('banco')}">Ver préstamo</a></div>`;
    } catch (_) { /* El servidor vuelve a comprobar la deuda al operar. */ }
  };
  document.addEventListener('invalid',({target})=>{
    if (target.matches?.('[name^="prize_"]')) {
      const group=target.closest('details');
      if(group) group.open=true;
    }
  },true);

  function bankAdmin(view) {
    const pending=view.loans.filter(l=>l.status==='pending'&&l.season_id===S.sid);
    const arrears=[...new Map(view.loans.filter(l=>+l.overdue>0&&S.seasonTeams.some(t=>t.club_id===l.club_id)).map(l=>[l.club_id,l])).values()];
    return `<section class="card"><h3>Administración del banco</h3>
      ${S.season.status==='active'&&!view.midpoint_at ? '<p>Marcá el vencimiento al llegar a mitad de temporada. Se cobrará el 40 % de los préstamos iniciales.</p><button id="bank-midpoint">Cobrar cuotas de mitad de temporada</button>' : ''}
      ${view.midpoint_at ? `<p class="small">Mitad de temporada registrada el ${date(view.midpoint_at)}.</p>` : ''}
      <h4>Solicitudes pendientes</h4>
      ${pending.map(l=>`<div class="list-item"><div><b>${esc(l.club_name)}</b> · ${amount(l.principal)}<div class="small muted">Solicitó el ${date(l.requested_at)}</div></div>
        <div class="row"><button class="sm" data-bank-review="${l.id}" data-bank-approve>Aprobar</button>
        <button class="sm secondary" data-bank-review="${l.id}">Rechazar</button></div></div>`).join('') || '<p class="muted small">Sin solicitudes pendientes.</p>'}
      ${arrears.length?`<h4>Cuotas vencidas</h4>${arrears.map(l=>`<div class="list-item"><b>${esc(l.club_name)} · ${amount(l.overdue)}</b>
        <button class="sm secondary" data-bank-collect="${l.club_id}">Reintentar cobro</button></div>`).join('')}`:''}
      <h4>Premios de temporada</h4>
      ${view.batches.map(b=>`<div class="list-item"><b>${esc(b.label)} · ${amount(b.awards.reduce((sum,a)=>sum+Number(a.amount),0))}</b>
        ${b.paid_at ? '<span class="badge green">Pagado</span>' : `<button class="sm secondary" data-bank-prize="${b.id}">Reintentar liquidación</button>`}</div>`).join('') || '<p class="muted small">Sin liquidaciones registradas.</p>'}
      ${(!S.season.historical&&['active','closed'].includes(S.season.status)&&!view.batches.some(b=>b.season_id===S.sid&&!b.competition_id)) ?
        '<button class="secondary sm mt" id="bank-golden-ball">Registrar Balón de Oro</button>' : ''}</section>`;
  }
  function confirmAction(message, fn, result) {
    return U.confirmDo(message,async()=>{try{ const response=await fn();toast(result(response),'ok');await changed(); }catch(error){err(error);}});
  }
  function bindAdmin(view) {
    $('#bank-midpoint')?.addEventListener('click',()=>confirmAction('¿Registrar el vencimiento de mitad de temporada y cobrar las cuotas?',
      ()=>rpc('bank_mark_midpoint',{p_season:S.sid}),()=> 'Mitad de temporada registrada'));
    document.querySelectorAll('[data-bank-review]').forEach(button=>button.onclick=()=>{
      const approve=button.hasAttribute('data-bank-approve');
      confirmAction(approve?'¿Aprobar y acreditar el préstamo?':'¿Rechazar esta solicitud?',
        ()=>rpc('bank_loan_review',{p_loan:button.dataset.bankReview,p_approve:approve}),()=>approve?'Préstamo aprobado':'Solicitud rechazada');
    });
    document.querySelectorAll('[data-bank-collect]').forEach(button=>button.onclick=()=>confirmAction('¿Cobrar la deuda vencida con el saldo disponible?',
      ()=>rpc('bank_retry_overdue',{p_season:S.sid,p_club:button.dataset.bankCollect}),total=>`Cobrado: ${amount(total)}`));
    document.querySelectorAll('[data-bank-prize]').forEach(button=>button.onclick=()=>confirmAction('¿Reintentar el pago completo de esta competencia?',
      ()=>rpc('retry_season_prize',{p_batch:button.dataset.bankPrize}),paid=>paid?'Premios pagados':'Aún falta saldo en el banco'));
    $('#bank-golden-ball')?.addEventListener('click',async()=>{
      try {
        const {data,error}=await client().from('players').select('id,name,club_id').eq('archived',false).order('name');
        if(error)throw error;
        const players=new Map((data||[]).map(p=>[p.id,p]));
        modal(`<h2>Registrar Balón de Oro</h2><p>Premio para el club del ganador: ${amount(view.prizes.golden_ball)}.</p>
          <form id="bank-gold-form"><div class="field"><label>Jugador ganador<select name="player" required><option value="">Elegí al ganador</option>
          ${[...players.values()].map(p=>U.opt(p.id,p.name,'')).join('')}</select></label></div>
          <div class="field"><label>Equipo que recibe el premio<select name="club" required><option value="">Elegí el club</option>
          ${S.seasonTeams.map(t=>U.opt(t.club_id,U.club(t.club_id)?.name||'Equipo','')).join('')}</select></label></div>
          <button>Confirmar premio</button></form>`);
        const form=$('#bank-gold-form');
        form.elements.player.onchange=()=>{form.elements.club.value=players.get(form.elements.player.value)?.club_id||'';};
        form.onsubmit=async e=>{
          e.preventDefault();const button=e.submitter;button.disabled=true;
          try {
            const paid=await rpc('golden_ball_prize',{p_season:S.sid,p_player:form.elements.player.value,p_club:form.elements.club.value});
            closeModal();toast(paid?'Premio pagado':'Premio pendiente de saldo','ok');await changed();
          }catch(error){err(error);button.disabled=false;}
        };
      }catch(error){err(error);}
    });
  }

  U.register('banco', async () => {
    const sid=S.sid;
    const host=$('#app');
    host.innerHTML=pageHead('UML Bank')+'<p>Cargando el banco…</p>';
    try {
      const [view, , result] = await Promise.all([
        rpc('bank_view',{p_season:sid}), U.loadSettings(),
        client().from('transactions').select('*').is('club_id',null).order('created_at',{ascending:false}).limit(100),
      ]);
      if (S.sid!==sid || location.hash!==path('banco')) return;
      if(result.error) throw result.error;
      const bank=S.settings.bank||{}, rows=result.data||[];
      const canRequest=S.myClub&&seasonAllowsLoans()&&S.season.market_open;
      host.innerHTML=`<div class="card navy"><div class="row between"><div><div class="kicker" style="color:#8FB0EE">Banco de la liga</div>
        <h1>${esc(bank.name||'UML Bank')}</h1></div><div class="stat"><div class="v">${amount(bank.balance)}</div><div class="l">Saldo</div></div></div></div>
        ${S.myClub?clubLoans(view,true):''}
        ${S.myClub&&seasonAllowsLoans()?`<section class="card"><h3>Solicitar préstamo</h3><p>Interés del 30 %. El dinero se acredita después de la aprobación de un admin.</p>
          <p class="muted small">${view.midpoint_at?'Se descuenta el total al cierre.':'Se descuenta el 40 % a mitad de temporada y el 60 % al cierre.'}</p>
          ${canRequest?`<form id="bank-request"><label>Monto solicitado ${U.numberInput({name:'amount',min:1,max:cap,required:true})}</label>
            <button>Enviar solicitud</button></form>`:'<p class="muted">Las solicitudes se habilitan con el mercado abierto.</p>'}</section>`:''}
        ${isAdmin()?bankAdmin(view):''}
        <section class="card"><h3>Movimientos</h3>${rows.length?`<div class="table-wrap"><table><tbody>${rows.map(x=>`<tr><td>${date(x.created_at)}</td><td>${esc(x.description)}</td><td class="num">${amount(x.amount)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">Sin movimientos.</p>'}</section>`;
      const form=$('#bank-request');
      if(form) form.onsubmit=async e=>{
        e.preventDefault();const button=e.submitter;button.disabled=true;
        try {
          await rpc('bank_loan_request',{p_season:sid,p_club:S.myClub,p_amount:Number(U.formData(form).amount)});
          toast('Solicitud enviada a los administradores','ok');await changed();
        } catch(error) {err(error);button.disabled=false;}
      };
      if(isAdmin())bindAdmin(view);
    }catch(error){if(location.hash===path('banco'))host.innerHTML=pageHead('UML Bank')+`<div class="alert warn">${esc(error.message)}</div>`;}
  });
})();
