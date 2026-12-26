/* Formación vertical: una alineación publicada por equipo y temporada. */
(() => {
  const { $, S, esc, POS, squad, club, st, rpc, toast, err, register, pageHead, opt } = U;
  let board = null;
  const responsibilities = { captain:'Capitán', penalties:'Penales', free_kicks_short:'Tiros libres cortos', free_kicks_long:'Tiros libres largos', corners_left:'Córners desde la izquierda', corners_right:'Córners desde la derecha' };
  const tacticFields = [
   ['passSupport','Ofrecerse para el pase',17],
   ['supportArea','Zona en la que ofrecerse',12],
   ['positionSwitch','Cambio de posiciones',17],
   ['attackStyle','Estilo de ataque',6],
   ['pressing','Presión',17],
   ['defensiveLine','Línea defensiva',17],
   ['compactness','Cierre de filas',16]
  ];
  const tacticTypes = ['Normal', 'Posesión', 'Contraataques rápidos', 'Balones largos a la contra', 'Todos a atacar', 'Defensa total'];
  const backFour = [74, ['LI','DFC','DFC','LD'], [14,37,63,86]];
  const backThree = [74, ['DFC','DFC','DFC'], [25,50,75]];
  const backFive = [74, ['LI','DFC','DFC','DFC','LD'], [11,30,50,70,89]];
  const pivots = [55, ['MCD','MCD'], [34,66]];
  const wings = [17, ['EI','DC','ED'], [15,50,85]];
  const pair = [16, ['DC','DC'], [34,66]];
  // Cada línea define su altura, roles y separación horizontal.
  const formations = {
   '4-4-2': [backFour, [46,['MI','MC','MC','MD'],[15,37,63,85]], pair],
   '4-3-3': [backFour, [55,['MCD'],[50]], [39,['MC','MC'],[30,70]], wings],
   '4-3-1-2': [backFour, [58,['MCD'],[50]], [44,['MC','MC'],[27,73]], [32,['MCO'],[50]], pair],
   '4-2-3-1': [backFour, pivots, [35,['MI','MCO','MD'],[17,50,83]], [15,['DC'],[50]]],
   '4-2-1-3': [backFour, pivots, [36,['MCO'],[50]], wings],
   '4-3-2-1': [backFour, [54,['MC','MCD','MC'],[24,50,76]], [35,['MCO','MCO'],[35,65]], [15,['DC'],[50]]],
   '4-1-2-3': [backFour, [56,['MCD'],[50]], [38,['MCO','MCO'],[33,67]], wings],
   '3-2-3-2': [backThree, pivots, [36,['MI','MCO','MD'],[16,50,84]], pair],
   '3-1-4-2': [backThree, [56,['MCD'],[50]], [36,['MI','MC','MC','MD'],[13,37,63,87]], pair],
   '3-2-2-3': [backThree, pivots, [36,['MCO','MCO'],[34,66]], wings],
   '5-2-2-1': [backFive, pivots, [35,['MCO','MCO'],[34,66]], [15,['DC'],[50]]]
  };
  const timeFormat = new Intl.DateTimeFormat('es-AR', {
    dateStyle:'short', timeStyle:'medium', timeZone:'America/Argentina/Buenos_Aires'
  });
  const snapshot = ({lineup,bench,roles,instructions,favorite}) => JSON.stringify({lineup,bench,roles,instructions,favorite});
  const roleLine = role => role === 'ARQ' ? 'arco' : role.startsWith('M') ? 'medio' : ['DC','SD','EI','ED'].includes(role) ? 'ataque' : 'defensa';
  const readerIcons = {
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
  };
  const readerIcon = name => `<svg class="tactics-reader-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${readerIcons[name]}</svg>`;

  const roleIcons = ['Ⓒ','◎','↗','⤴','↱','↰'];
  const markers = [
    ['nw','↖','Arriba a la izquierda',16,16],['n','↑','Arriba',50,6],['ne','↗','Arriba a la derecha',84,16],
    ['w','←','Izquierda',7,46],['e','→','Derecha',93,46],
    ['sw','↙','Abajo a la izquierda',15,81],['s','↓','Abajo',50,94],['se','↘','Abajo a la derecha',85,81],
    ['dot-left','•','Punto izquierdo',32,86],['dot-right','•','Punto derecho',68,86]
  ];
  const positionPES = {ARQ:'GK',DFC:'CB',LI:'LB',LD:'RB',MCD:'DMF',MC:'CMF',MI:'LMF',MD:'RMF',MCO:'AMF',EI:'LWF',ED:'RWF',SD:'SS',DC:'CF'};
  function positionalRating(player, position) {
    if (!player) return null;
    const data=player.option_file_data;
    const source=data?.position===position ? data.source_position : null;
    const positionCode=source==='SW'?'SWP':source && Object.hasOwn(PES13.FORMULAS,source)?source:positionPES[position];
    const formula=positionCode && PES13.FORMULAS[positionCode];
    if (formula) {
      const abilities=Object.fromEntries(formula[1].map(([key])=>[key,player.stats?.[PES13.ABILITIES[key][1]]]));
      if (Object.values(abilities).every(value=>Number.isInteger(value)&&value>=0&&value<=99)) {
        return PES13.rating(abilities,positionCode);
      }
    }
    return player.position===position ? player.overall : null;
  }

  function applyScheme(scheme) {
    const slots = [[50,88,'ARQ'], ...formations[scheme].flatMap(([y,roles,xs]) => roles.map((role,i) => [xs[i],y,role]))];
    const remaining = new Set(board.lineup);
    const assigned = slots.map(() => null);
    const assign = (matches) => slots.forEach(([, , role],i) => {
      if (assigned[i]) return;
      const player = [...remaining].find(item => matches(item,role));
      if (player) { assigned[i]=player; remaining.delete(player); }
    });
    assign((player,role) => player.position===role);
    assign((player,role) => roleLine(player.position)===roleLine(role));
    assign(() => true);
    assigned.forEach((player,i) => {
      if (player) [player.x,player.y,player.position]=slots[i];
    });
    board.favorite.scheme=scheme;
    render(); mark();
    $('#tactics-scheme').focus({preventScroll:true});
  }

  function shortName(player, fullName) {
    if (player.short_name) return player.short_name;
    const words=fullName.trim().split(/\s+/);
    const compound=fullName.match(/(?:^|\s)(Smith Rowe)$/i);
    if (compound) return compound[1];
    let start=words.length-1;
    while(start>1 && /^(de|del|la|las|los|van|von|ten|der|den|da|das|do|dos|di|du|el|al)$/i.test(words[start-1])) start--;
    return words.slice(start).join(' ');
  }

  function renderLastChange() {
    const time=$('#tactics-last-change');
    const value=Number.isFinite(Date.parse(board.updatedAt)) ? board.updatedAt : null;
    time.textContent=value ? timeFormat.format(new Date(value))+' · hora argentina' : 'Sin registro';
    if(value) time.dateTime=value;
    else time.removeAttribute('datetime');
  }

  function showTab(tab) {
    board.tab=tab;
    document.querySelectorAll('[data-tactics-tab]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.tacticsTab===tab)));
    document.querySelectorAll('[data-tactics-panel]').forEach(panel => { panel.hidden=panel.dataset.tacticsPanel!==tab; });
  }

  function drawFavorite() {
    const { favorite, edit }=board;
    $('#tactics-favorite').innerHTML=edit ? `
      <div class="field"><label for="tactics-type">Táctica</label><select id="tactics-type"><option value="">Sin definir</option>${tacticTypes.map(t=>opt(t,t,favorite.type)).join('')}</select></div>
      ${tacticFields.map(([key,label])=>`<div class="tactics-point"><label for="tactics-point-${key}">${label}</label><input id="tactics-point-${key}" data-tactics-point="${key}" type="range" min="0" max="20" step="1" value="${favorite.points?.[key] ?? 10}" aria-valuetext="${favorite.points?.[key] ?? 'Sin definir'}"><output for="tactics-point-${key}">${favorite.points?.[key] ?? '—'}</output></div>`).join('')}
    ` : `<dl class="tactics-reader-tactic">
      <div><dt>Táctica</dt><dd>${esc(favorite.type || 'Sin definir')}</dd></div>
    </dl>
    <div class="tactics-reader-points">${tacticFields.map(([key,label])=>{
      const value=favorite.points?.[key];
      return `<div><span>${label}</span><b>${value == null ? '—' : `${esc(value)}<small> / 20</small>`}</b>
        ${value == null ? '' : `<meter min="0" max="20" value="${esc(value)}" aria-label="${label}"></meter>`}</div>`;
    }).join('')}</div>`;
    if(!edit)return;
    $('#tactics-type').onchange=e=>{
      if(e.target.value) favorite.type=e.target.value;
      else delete favorite.type;
      mark();
    };
    $('#tactics-favorite').querySelectorAll('[data-tactics-point]').forEach(input=>{
      const update=()=>{
        (favorite.points ||= {})[input.dataset.tacticsPoint]=Number(input.value);
        input.nextElementSibling.value=input.value;
        input.setAttribute('aria-valuetext',input.value);
        mark();
      };
      input.oninput=update;
      input.onchange=update;
    });
  }

  function selectPlayer(id) {
    board.selected=id;
    document.querySelectorAll('button.tactics-piece').forEach(button=>
      button.setAttribute('aria-pressed',String(board.lineup[+button.dataset.index]?.player_id===id)));
  }

  function playerSettings(entry) {
    if (!board.edit) return;
    const target=board, id=entry.player_id, fullName=name(id), number=positionalRating(U.player(id),entry.position);
    const substitutes=board.bench.filter(allowed);
    const checked=new Set(entry.markers || []);
    const markerButton=([key,glyph,label])=>`<button type="button" class="secondary"
      data-tactics-marker="${key}" aria-label="${label}" title="${label}" aria-pressed="${checked.has(key)}">${glyph}</button>`;
    const arrows=markers.slice(0,8).map(markerButton);
    arrows.splice(4,0,`<span class="tactics-marker-center">${U.rating(number,true)}</span>`);
    U.modal(`<h2>Ajustes del jugador</h2><p>${esc(fullName)} · ${esc(entry.position)}</p>
      <form id="tactics-settings-form">
        <p class="small muted">Tocá las flechas y los puntos que quieras mostrar en la cancha.</p>
        <div class="tactics-direction-grid" role="group" aria-label="Direcciones del jugador">${arrows.join('')}</div>
        <div class="row tactics-point-options" role="group" aria-label="Puntos del jugador"><span>Puntos</span>${markers.slice(8).map(markerButton).join('')}</div>
        <details class="mb"><summary>Más ajustes del titular</summary>
         <div class="field"><label for="tactics-selected-position">Posición en la formación</label><select id="tactics-selected-position">${positions(entry.position)}</select></div>
         <div class="field"><label for="tactics-short-name">Apellido o nombre en cancha</label><input id="tactics-short-name" maxlength="32" value="${esc(entry.short_name || '')}" placeholder="${esc(shortName(entry,fullName))}"></div>
         <div class="field"><label for="tactics-replacement">Reemplazar con un suplente</label><select id="tactics-replacement"${substitutes.length?'':' disabled'}><option value="">Elegí un suplente</option>${substitutes.map(id=>opt(id,name(id),'')).join('')}</select></div>
        </details>
        <div class="row end"><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button><button type="submit">Aplicar</button></div>
      </form>`);
    const form=$('#tactics-settings-form');
    form.closest('.modal-card').classList.add('tactics-settings-card');
    form.querySelectorAll('[data-tactics-marker]').forEach(button=>button.onclick=()=>{
      const key=button.dataset.tacticsMarker;
      if(checked.has(key))checked.delete(key);else checked.add(key);
      button.setAttribute('aria-pressed',String(checked.has(key)));
    });
    form.onsubmit=e=>{
      e.preventDefault();
      if (board!==target || !current() || !editable(target.cid) || !target.lineup.includes(entry)) return;
      const replacement=$('#tactics-replacement').value;
      entry.position=$('#tactics-selected-position').value;
      if (replacement && allowed(replacement) && board.bench.includes(replacement)) {
        const index=board.bench.indexOf(replacement);
        if(allowed(id))board.bench[index]=id;
        else board.bench.splice(index,1);
        clearRoles(id);
        entry.player_id=replacement;
        delete entry.short_name;
        entry.markers=[];
      }else{
        const label=$('#tactics-short-name').value.trim();
        if(label)entry.short_name=label;
        else delete entry.short_name;
        entry.markers=markers.filter(([key])=>checked.has(key)).map(([key])=>key);
      }
      board.selected=null;
      U.closeModal();
      render();mark();
      $('#tactics-roster').querySelectorAll('[data-pick]')[board.lineup.indexOf(entry)]?.focus({preventScroll:true});
    };
  }

  const clearRoles = (id) => Object.keys(board.roles).forEach((key) => { if (board.roles[key] === id) delete board.roles[key]; });
  const editable = (cid) => !!S.user && (st(cid)?.manager_id === S.user.id) && S.season.status !== 'closed' && !S.season.historical;
  const current = () => board && location.hash === board.hash && S.sid === board.sid;
  const mark = () => { board.dirty = true; $('#tactics-status').textContent = 'Cambios sin guardar'; };
  const name = (id) => U.player(id)?.name || 'Jugador fuera del plantel';
  const allowed = (id) => squad(board.cid).some((p) => p.id === id);
  function teamDiscColors(color, fallback = '#1F5FC4') {
    let hex = typeof color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : fallback;
    if (hex.length === 4) hex = '#' + [...hex.slice(1)].map((c) => c + c).join('');
    const luminance = [1,3,5].map((i) => parseInt(hex.slice(i,i+2),16) / 255)
      .map((c) => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
      .reduce((sum,c,i) => sum + c * [.2126,.7152,.0722][i], 0);
    return { color:hex, ink:1.05 / (luminance + .05) >= (luminance + .05) / .05 ? '#ffffff' : '#000000' };
  }

  const positions = (selected) => Object.entries(POS).map(([k, v]) => opt(k, `${k} · ${v}`, selected)).join('');

  async function renderFormation(cid, host = $('#app')) {
    const team = st(cid);
    if (!team || !club(cid)) { host.innerHTML = '<div class="empty">Equipo inexistente en esta temporada.</div>'; return; }
    const routeHash = location.hash, sid = S.sid;
    host.innerHTML = '<div class="loading">Cargando formación…</div>';
    const { data, error } = await U.client().from('season_teams').select('*').eq('season_id', sid).eq('club_id', cid).single();
    if (location.hash !== routeHash || S.sid !== sid || !host.isConnected) return;
    if (error) { host.innerHTML = '<div class="empty">No se pudo cargar la formación. Volvé a intentarlo.</div>'; err(error); return; }
    if (!data || !Object.prototype.hasOwnProperty.call(data, 'tactics')) {
      host.innerHTML = pageHead('Formación', esc(club(cid).name)) + '<div class="alert warn">La formación no está disponible. Avisale a un administrador.</div>';
      return;
    }
    team.tactics = data.tactics;
    const existing = team.tactics || {};
    const roles = {...existing.roles};
    if (!Object.hasOwn(roles,'free_kicks_short') && roles.free_kicks) roles.free_kicks_short=roles.free_kicks;
    delete roles.free_kicks;
    board = {cid,sid,hash:routeHash,
      lineup:(existing.lineup||[]).map(p=>({...p,markers:Array.isArray(p.markers)?p.markers:[]})),
      bench:[...(existing.bench||[])],roles,instructions:existing.instructions||'',
      favorite:JSON.parse(JSON.stringify(existing.favorite||{})),updatedAt:existing.updated_at,
      selected:null,tab:'lineup',edit:editable(cid),dirty:false};
    const edit=board.edit;
    const icon=key=>edit?'':readerIcon(key);
    const scheme=edit
      ? `<div class="tactics-scheme"><label for="tactics-scheme">Formación base</label><select id="tactics-scheme"><option value="">Libre</option>${Object.keys(formations).map(key=>opt(key,key,board.favorite.scheme)).join('')}</select></div>`
      : `<span class="tactics-scheme">Formación base <b>${esc(board.favorite.scheme||'Libre')}</b></span>`;
    const history=`Última modificación · <time id="tactics-last-change"></time>`;
    host.innerHTML = pageHead('Formación', esc(club(cid).name), `${host.id === 'app' ? `<a class="btn secondary" href="#/s/${sid}/equipo/${cid}">Ver equipo</a>` : ''}${edit?'<button id="tactics-save" type="button">Guardar formación</button>':'<span class="badge">Solo lectura</span>'}`) +
      `<div class="${edit?'alert info tactics-history':'tactics-reader-history muted small'}">${icon('clock')}<span>${history}</span></div>
      ${edit?'<p id="tactics-status" class="muted small" role="status"></p>':''}
      <div class="tactics-layout tactics-interactive${edit?'':' tactics-reader'}">
        <div class="tactics-field-side"><section class="card"><div class="tactics-field-heading mb"><h3 class="tactics-pitch-heading">Cancha</h3>${scheme}<span class="badge" id="tactics-count"></span></div>
        <div id="tactics-pitch" class="tactics-pitch" aria-label="Campo vertical. Ataque hacia arriba"><div class="tactics-lines" aria-hidden="true"><i class="tactics-half"></i><i class="tactics-circle"></i><i class="tactics-area top"></i><i class="tactics-area bottom"></i></div><div id="tactics-pieces"></div></div>
        <p class="small muted tactics-help">${edit?'Arrastrá una ficha o tocá dos jugadores para intercambiar sus puestos.':'Las flechas y los puntos muestran las indicaciones individuales del DT.'}</p></section>
        <section class="card tactics-notes">${edit?`<label for="tactics-instructions">Indicaciones para el simulador</label><textarea id="tactics-instructions" rows="4" maxlength="4000" placeholder="Ej. Minuto 65: entra el suplente por el extremo.">${esc(board.instructions)}</textarea>`:`<h3>Indicaciones para el simulador</h3><p class="tactics-instructions">${esc(board.instructions)||'Sin indicaciones adicionales.'}</p>`}</section></div>
        <section class="card tactics-side"><div class="tabs tactics-tabs" aria-label="Opciones de formación">
          <button type="button" data-tactics-tab="lineup">Titulares</button>
          <button type="button" data-tactics-tab="bench">Suplentes</button>
          <button type="button" data-tactics-tab="roles">Roles</button>
          <button type="button" data-tactics-tab="favorite">Tácticas</button>
        </div>
        <div data-tactics-panel="lineup">
          <div id="tactics-roster" class="tactics-entries"></div>
          ${edit?`<form id="tactics-add" class="mt"><div class="field"><label for="tactics-player">Jugador</label><select id="tactics-player" required></select></div><div class="field"><label for="tactics-position">Posición en la formación</label><select id="tactics-position">${positions('MC')}</select></div><button type="submit">Agregar al campo</button></form>`:''}
        </div>
        <div data-tactics-panel="bench">
          <div id="tactics-bench" class="tactics-entries"></div>
          ${edit?'<form id="tactics-bench-add" class="mt"><div class="field"><label for="tactics-bench-player">Suplente</label><select id="tactics-bench-player" required></select></div><button type="submit">Agregar al banco</button></form>':''}
        </div>
        <div data-tactics-panel="roles"><div id="tactics-responsibilities"></div></div>
        <div data-tactics-panel="favorite"><div id="tactics-favorite"></div></div>
        </section>
      </div>`;
    document.querySelectorAll('[data-tactics-tab]').forEach(button=>button.onclick=()=>showTab(button.dataset.tacticsTab));
    showTab(board.tab);
    drawFavorite();
    renderLastChange();
    const disc = teamDiscColors(club(cid).color);
    $('#tactics-pitch').style.setProperty('--team-disc-color', disc.color);
    $('#tactics-pitch').style.setProperty('--team-disc-ink', disc.ink);
    $('#tactics-pitch').style.setProperty('--team-disc-secondary', teamDiscColors(club(cid).secondary_color, '#ffffff').color);
    render();
    if (board.edit) {
      $('#tactics-scheme').onchange=e=>{
        if(e.target.value) applyScheme(e.target.value);
        else {delete board.favorite.scheme;mark();}
      };
      $('#tactics-player').addEventListener('change', (e) => { const p = U.player(e.target.value); if (p) $('#tactics-position').value = p.position; });
      $('#tactics-add').addEventListener('submit', (e) => {
        e.preventDefault();
        const pid = $('#tactics-player').value;
        if (!pid || !allowed(pid) || (board.lineup.some((p) => p.player_id === pid) || board.bench.includes(pid))) return;
        if (board.lineup.length >= 11) return toast('Solo podés colocar once jugadores.', 'error');
        const position = $('#tactics-position').value;
        const y = position === 'ARQ' ? 86 : ['DFC','LD','LI'].includes(position) ? 68 : ['DC','SD','ED','EI'].includes(position) ? 20 : 44;
        const spots = [y, 30, 53, 73, 16, 86].flatMap((row) => [50, 25, 75, 12, 88].map((x) => ({ x, y: row })));
        const spot = spots.find((s) => !board.lineup.some((p) => Math.abs(p.x - s.x) < 14 && Math.abs(p.y - s.y) < 10)) || { x:50, y };
        board.lineup.push({ player_id: pid, position, ...spot });
        board.selected=pid;
        render(); mark();
      });
      $('#tactics-bench-add').addEventListener('submit', (e) => {
        e.preventDefault(); const pid = $('#tactics-bench-player').value;
        if (!pid || !allowed(pid) || board.bench.includes(pid) || board.lineup.some((p) => p.player_id === pid)) return;
        if (board.bench.length >= 12) return toast('Solo podés elegir doce suplentes.', 'error');
        board.bench.push(pid); render(); mark();
      });
      $('#tactics-save').addEventListener('click', save);
      $('#tactics-instructions').addEventListener('input', (e) => { board.instructions = e.target.value; mark(); });
    }
  }
  U.renderFormation = renderFormation;
  register('pizarra', cid => renderFormation(cid));

  function render() {
    const { lineup, bench, edit } = board;
    $('#tactics-count').textContent = `${lineup.length} titulares`;
    $('#tactics-pieces').innerHTML = lineup.map((p,i)=>{
      const fullName=name(p.player_id), player=U.player(p.player_id), label=shortName(p,fullName);
      const number=positionalRating(player,p.position);
      const choices=markers.filter(([key])=>p.markers?.includes(key));
      const tag=edit?'button':'div';
      const aria=[fullName,p.position,number==null?'Media no disponible':`Media ${number}`,...choices.map(([, ,label])=>label)].join(', ');
      return `<${tag} ${edit?'type="button"':'role="img"'} class="tactics-piece ${edit?'movable':''}" data-index="${i}"
        style="left:${Number(p.x)}%;top:${Number(p.y)}%" title="${esc(aria)}" aria-label="${esc(aria)}"
        ${edit?`aria-pressed="${board.selected===p.player_id}"`:''}>
        <span class="tactics-chip-orbit" aria-hidden="true"><span class="tactics-disc">${U.rating(number,true)}</span>
        ${choices.map(([key,glyph,,x,y])=>`<span class="tactics-pitch-marker ${key.startsWith('dot-')?'is-dot':''}" style="left:${x}%;top:${y}%">${glyph}</span>`).join('')}</span>
        <span class="tactics-token-label" aria-hidden="true"><span class="tactics-name">${esc(label)}</span>${U.positionBadge(p.position)}</span>
      </${tag}>`;
    }).join('');
    const rosterTable=(rows,empty)=>rows.length?`<table class="tactics-roster-table"><thead><tr><th>Jugador</th><th>Puesto</th><th class="num">Media</th>${edit?'<th aria-label="Acciones"></th>':''}</tr></thead><tbody>${rows.join('')}</tbody></table>`:`<p class="muted small">${empty}</p>`;
    const rosterRow=(id,position,number,actions)=>`<tr>
      <td>${U.playerLabel(U.player(id)||{name:name(id)})} ${U.sancBadges(id)} ${!allowed(id)?'<span class="sanc">Fuera del plantel</span>':''}</td>
      <td>${U.positionBadge(position)}</td><td class="num">${U.rating(number,true)}</td>${edit?`<td><div class="row tactics-row-actions">${actions}</div></td>`:''}</tr>`;
    $('#tactics-roster').innerHTML = rosterTable(lineup.map((p,i)=>rosterRow(p.player_id,p.position,positionalRating(U.player(p.player_id),p.position),
      `<button type="button" class="xs secondary" data-pick="${i}" aria-label="Ajustes de ${esc(name(p.player_id))}" title="Ajustes">⚙</button>
       <button type="button" class="xs secondary" data-remove="${i}" aria-label="Quitar ${esc(name(p.player_id))}" title="Quitar">×</button>`)), 'Sin jugadores en el campo.');
    $('#tactics-bench').innerHTML = rosterTable(bench.map((id,i)=>rosterRow(id,U.player(id)?.position||'—',U.player(id)?.overall,
      `<button type="button" class="xs secondary" data-bench-remove="${i}" aria-label="Quitar del banco a ${esc(name(id))}" title="Quitar">×</button>`)), 'Sin suplentes seleccionados.');
    $('#tactics-responsibilities').innerHTML = Object.entries(responsibilities).map(([key,label],i) => {
      const selected = board.roles[key] || '';
      const title=`<span class="tactics-role-icon" aria-hidden="true">${roleIcons[i]}</span><span id="tactics-role-label-${key}">${label}</span>`;
      if (!edit) return `<div class="tactics-reader-role"><span class="tactics-role-label">${title}</span><b class="${selected?'':'muted'}">${selected ? esc(name(selected)) : 'Sin asignar'}</b></div>`;
      const candidates = lineup.map((p) => opt(p.player_id, name(p.player_id), selected)).join('');
      const missing = selected && !lineup.some((p) => p.player_id === selected) ? opt(selected, name(selected) + ' (ya no es titular)', selected) : '';
      return `<div class="field"><label class="tactics-role-label" for="tactics-role-${key}">${title}</label><select aria-labelledby="tactics-role-label-${key}" id="tactics-role-${key}" data-role="${key}"><option value="">Sin asignar</option>${missing}${candidates}</select></div>`;
    }).join('');
    if (!edit) return;
    document.querySelectorAll('[data-role]').forEach((el) => el.addEventListener('change', () => { if (el.value) board.roles[el.dataset.role]=el.value; else delete board.roles[el.dataset.role]; mark(); }));
    document.querySelectorAll('[data-bench-remove]').forEach((el) => el.addEventListener('click', () => { bench.splice(+el.dataset.benchRemove, 1); render(); mark(); }));
    const available = squad(board.cid).filter((p) => !lineup.some((t) => t.player_id === p.id) && !bench.includes(p.id));
    $('#tactics-player').innerHTML = '<option value="">Elegí un jugador</option>' + available.map((p) => opt(p.id, `${p.name} · ${p.position}`, '')).join('');
    $('#tactics-bench-player').innerHTML = $('#tactics-player').innerHTML;
    $('#tactics-bench-add button').disabled = bench.length >= 12 || !available.length;
    $('#tactics-add button').disabled = lineup.length >= 11 || !available.length;
    document.querySelectorAll('[data-pick]').forEach(el=>el.onclick=()=>playerSettings(lineup[+el.dataset.pick]));
    document.querySelectorAll('[data-remove]').forEach(el=>el.onclick=()=>{
      const [removed]=lineup.splice(+el.dataset.remove,1);
      clearRoles(removed.player_id);
      if(board.selected===removed.player_id)board.selected=lineup[0]?.player_id;
      render();mark();
    });
    document.querySelectorAll('.tactics-piece').forEach(el=>{
      const entry=lineup[+el.dataset.index];
      const tap=()=>{
        const chosen=lineup.find(p=>p.player_id===board.selected);
        if(chosen&&chosen!==entry) swapPositions(chosen,entry);
        else selectPlayer(chosen ? null : entry.player_id);
      };
      el.onclick=e=>{if(e.detail===0)tap();};
      el.onpointerdown=e=>{
        if(e.button!==0)return;
        el.focus({preventScroll:true});
        el.setPointerCapture(e.pointerId);
        const pitch=$('#tactics-pitch').getBoundingClientRect();
        const origin={x:entry.x,y:entry.y};
        let moved=false;
        el.onpointermove=ev=>{
          if(ev.pointerId!==e.pointerId)return;
          const dx=ev.clientX-e.clientX,dy=ev.clientY-e.clientY;
          if(!moved && Math.hypot(dx,dy)<6)return;
          moved=true;
          el.style.left=Math.max(9,Math.min(91,origin.x+dx/pitch.width*100))+'%';
          el.style.top=Math.max(7,Math.min(91,origin.y+dy/pitch.height*100))+'%';
        };
        const finish=ev=>{
          if(ev.pointerId!==e.pointerId)return;
          el.onpointermove=el.onpointerup=el.onpointercancel=null;
          if(ev.type==='pointercancel'){
            el.style.left=origin.x+'%';el.style.top=origin.y+'%';
            return;
          }
          if(!moved){tap();return;}
          const x=(ev.clientX-pitch.left)*100/pitch.width,y=(ev.clientY-pitch.top)*100/pitch.height;
          const hit=lineup.filter(p=>p!==entry && Math.hypot((p.x-x)*pitch.width/100,(p.y-y)*pitch.height/100)<25)
            .sort((a,b)=>Math.hypot((a.x-x)*pitch.width,(a.y-y)*pitch.height)-Math.hypot((b.x-x)*pitch.width,(b.y-y)*pitch.height))[0];
          if(hit) swapPositions(entry,hit);
          else {place(el,entry,parseFloat(el.style.left),parseFloat(el.style.top));selectPlayer(null);}
        };
        el.onpointerup=el.onpointercancel=finish;
      };
      el.onkeydown=e=>{
        const delta={ArrowLeft:[-2,0],ArrowRight:[2,0],ArrowUp:[0,-2],ArrowDown:[0,2]}[e.key];
        if(!delta)return;
        e.preventDefault();place(el,entry,entry.x+delta[0],entry.y+delta[1]);
      };
    });
  }
  function swapPositions(first,second) {
    [first.x,second.x]=[second.x,first.x];
    [first.y,second.y]=[second.y,first.y];
    [first.position,second.position]=[second.position,first.position];
    board.selected=null;
    render();mark();
    $('#tactics-pieces').children[board.lineup.indexOf(first)]?.focus({preventScroll:true});
  }
  function place(el,p,x,y) {
    p.x=Math.max(9,Math.min(91,x));p.y=Math.max(7,Math.min(91,y));
    el.style.left=p.x+'%';el.style.top=p.y+'%';mark();
  }
  async function save() {
    if (!current() || !editable(board.cid)) return;
    if (board.lineup.some((p) => !allowed(p.player_id)) || board.bench.some((id) => !allowed(id))) return toast('Quitá los jugadores que ya no pertenecen al plantel.', 'error');
    const button = $('#tactics-save'), saving = board;
    const serialized=snapshot(saving);
    const {lineup,bench,roles,instructions,favorite}=JSON.parse(serialized);
    button.disabled=true;button.textContent='Guardando…';
    try {
      const result=await rpc('save_tactics_v2',{p_season:saving.sid,p_club:saving.cid,p_lineup:lineup,p_bench:bench,p_roles:roles,p_instructions:instructions,p_favorite:favorite});
      if(S.sid===saving.sid && st(saving.cid))st(saving.cid).tactics=result.tactics;
      if(board===saving && current()){
        saving.updatedAt=result.tactics.updated_at;
        renderLastChange();
        saving.dirty=snapshot(saving)!==serialized;
        $('#tactics-status').textContent=saving.dirty?'Hay cambios nuevos sin guardar.':result.changed?'Formación guardada y publicada.':'No hay cambios para guardar.';
        if(result.changed)toast('Formación guardada','ok');
      }
    } catch(error){
      if(board===saving && current()){ $('#tactics-status').textContent='No se pudo guardar. Tus cambios siguen en pantalla.';err(error); }
    } finally {
      if(board===saving && current()){button.disabled=false;button.textContent='Guardar formación';}
    }
  }
  window.addEventListener('beforeunload', (e) => { if (current() && board.dirty) { e.preventDefault(); e.returnValue = ''; } });
})();
