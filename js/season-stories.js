/* Crónicas de los turnos, bitácora privada y perfil deportivo. */
(() => {
  const { S, $, esc, date, register, rpc, pageHead, fmtM, toast, modal } = U;
  const db = () => U.client();
  const route = (season, page, id) => `#/s/${season}/${page}${id ? '/' + id : ''}`;
  const path = (page, id) => route(S.sid, page, id);
  const empty = text => `<p class="empty">${esc(text)}</p>`;
  const failure = text => `<p class="alert warn" role="status">${esc(text)}</p>`;
  const closedTurns = turns => turns.filter(t => t.kind !== 'pause' && t.state === 'completed' && t.matches.length);
  const timely = (a, b) => (b.at || '').localeCompare(a.at || '') || a.id.localeCompare(b.id);
  const formatTurn = t => {
    if (t.kind === 'pause') return t.competition_name;
    const phase = t.kind === 'league' ? 'Fecha ' + t.round : t.kind === 'promotion' ? (t.leg === 1 ? 'Ida' : 'Vuelta')
      : (U.STAGE[t.stage] || t.stage) + (t.stage === 'group' ? ' · Fecha ' + t.round : '');
    return `${t.competition_name} · ${phase}`;
  };
  const isTeam = (m, id) => m.home_club_id === id || m.away_club_id === id;

  async function rows(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }
  function score(m) {
    return `${m.home_goals}–${m.away_goals}`;
  }
  function penaltyScore(m) {
    return m.home_pens != null && m.away_pens != null ? `${m.home_pens}–${m.away_pens} en penales` : '';
  }
  function clubMark(id, club = U.club(id)) {
    return `<span class="club">${U.crest(club)}<span>${esc(club?.name || 'Equipo')}</span></span>`;
  }
  function scoreline(m, club = U.club) {
    const played = m.status !== 'pending';
    const competition = U.competitionIdentity(U.comp(m.competition_id));
    return `<span class="story-scoreline" data-sport="${competition || ''}">${clubMark(m.home_club_id, club(m.home_club_id))}
      <b${played ? '' : ' class="story-versus"'}>${played ? score(m) : 'vs.'}</b>
      ${clubMark(m.away_club_id, club(m.away_club_id))}</span>`;
  }
  function gameLabel(m, club = U.club) {
    return `${club(m.home_club_id)?.name || 'Equipo'} ${score(m)} ${club(m.away_club_id)?.name || 'Equipo'}`
      + (penaltyScore(m) ? ` (${penaltyScore(m)})` : '');
  }
  function knockout(t, m) {
    if (m.stage === 'league' || m.stage === 'group') return null;
    const tie = m.tie_id;
    if (tie) {
      const fixtures = S.matches.filter(item => item.tie_id === tie);
      if (fixtures.some(item => item.status !== 'played' || !t.matches.some(turnMatch => turnMatch.id === item.id) && item.leg >= m.leg)) return null;
      return U.tieWinner(tie);
    }
    const home = m.home_goals === m.away_goals ? m.home_pens : m.home_goals;
    const away = m.home_goals === m.away_goals ? m.away_pens : m.away_goals;
    return home == null || away == null || home === away ? null : home > away ? m.home_club_id : m.away_club_id;
  }
  function leagueRanking(competition, maxRound) {
    const standings = new Map(U.compClubs(competition.id).map(id => [id, { id, points: 0, goals: 0, diff: 0 }]));
    for (const m of S.matches) {
      if (m.competition_id !== competition.id || m.stage !== 'league' || m.round > maxRound || m.status !== 'played') continue;
      const home = standings.get(m.home_club_id), away = standings.get(m.away_club_id);
      if (!home || !away) continue;
      const diff = m.home_goals - m.away_goals;
      home.goals += m.home_goals; home.diff += diff;
      away.goals += m.away_goals; away.diff -= diff;
      if (diff === 0) {
        home.points += competition.points_draw; away.points += competition.points_draw;
      } else {
        (diff > 0 ? home : away).points += competition.points_win;
      }
    }
    return [...standings.values()].sort((a, b) => b.points - a.points || b.diff - a.diff || b.goals - a.goals ||
      (U.club(a.id)?.name || '').localeCompare(U.club(b.id)?.name || ''));
  }
  function highlights(turn) {
    if (turn.kind === 'league') {
      return [...new Set(turn.matches.map(m => m.competition_id))].flatMap(id => {
        const c = U.comp(id);
        if (!c) return [];
        const previous = leagueRanking(c, turn.round - 1);
        const ranks = leagueRanking(c, turn.round);
        const leader = ranks[0];
        if (!leader) return [];
        const movers = turn.round === 1 ? [] : ranks.map((row, i) => ({ ...row, before: previous.findIndex(r => r.id === row.id) + 1, after: i + 1 }))
          .filter(row => row.id !== leader.id && row.before - row.after > 0)
          .sort((a, b) => (b.before - b.after) - (a.before - a.after)).slice(0, 1);
        return [
          { club: leader.id, competition: c.name, value: `1.º · ${leader.points} pts` },
          ...movers.map(row => ({ club: row.id, competition: c.name, value: `Del ${row.before}.º al ${row.after}.º` }))
        ];
      });
    }
    return [...new Map(turn.matches.flatMap(m => {
      const winner = knockout(turn, m);
      return winner ? [[winner, { club: winner, competition: U.comp(m.competition_id)?.name || '', value: m.stage === 'final' ? 'Ganó la final' : m.stage === 'promotion' ? 'Ganó la llave' : 'Clasificó' }]] : [];
    })).values()];
  }
  function scorers(events) {
    const goals = new Map();
    for (const event of events) {
      const player = event.players || U.player(event.player_id);
      if (!player) continue;
      const key = `${event.player_id}/${event.club_id}`;
      const total = goals.get(key) || { name: player.name, club: event.club_id, count: 0 };
      total.count += 1;
      goals.set(key, total);
    }
    return [...goals.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 5);
  }
  function matchEntry(m) {
    return `<a class="story-fixture" href="${path('partido', m.id)}">${scoreline(m)}${penaltyScore(m) ? `<span class="muted tiny">${esc(penaltyScore(m))}</span>` : ''}</a>`;
  }
  function recap(turn, next, goals) {
    const main = [...turn.matches].sort((a, b) => Number(Boolean(b.is_derby)) - Number(Boolean(a.is_derby)) ||
      (b.home_goals + b.away_goals) - (a.home_goals + a.away_goals))[0];
    const winner = knockout(turn, main);
    const first = U.club(main.home_club_id)?.name || 'El local';
    const second = U.club(main.away_club_id)?.name || 'el visitante';
    const title = winner ? `${U.club(winner)?.name || 'El equipo'} ${main.stage === 'final' ? 'gana la final' : 'gana la llave'}`
      : main.home_goals === main.away_goals ? `${first} y ${second} empatan`
        : `${main.home_goals > main.away_goals ? first : second} se queda con el partido`;
    const updates = highlights(turn);
    const updatesHeading = turn.kind === 'league' ? 'Así quedó la tabla' : 'Llaves resueltas';
    const grouped = [...new Set(turn.matches.map(m => m.competition_id))].map(id => ({
      competition: U.comp(id), matches: turn.matches.filter(m => m.competition_id === id)
    }));
    const intro = `${gameLabel(main)}. ${turn.matches.length} ${turn.matches.length === 1 ? 'partido completado' : 'partidos completados'} en el turno.`;
    const fixtureTitle = next && formatTurn(next);
    const nextGames = next?.matches.slice(0, 2) || [];
    const featured = `<a class="story-feature" href="${path('partido', main.id)}"><span class="kicker">Partido destacado</span>${scoreline(main)}<span class="small">${esc(penaltyScore(main))}</span></a>`;
    const top = goals.map(g => `<div class="list-item"><span><b>${esc(g.name)}</b><span class="small muted story-sub">${esc(U.club(g.club)?.name || '')}</span></span><span class="badge">${g.count} ${g.count === 1 ? 'gol' : 'goles'}</span></div>`).join('');
    const table = updates.map(u => `<div class="list-item"><span>${clubMark(u.club)}<span class="small muted story-sub">${esc(u.competition)}</span></span><b>${esc(u.value)}</b></div>`).join('');
    const results = grouped.map(group => `<section><h3 class="row">${U.competitionMark(group.competition)}${esc(group.competition?.name || 'Resultados')}</h3>${group.matches.map(matchEntry).join('')}</section>`).join('');
    const html = `<article class="card navy story-hero" data-sport="${turn.kind === 'league' ? '' : U.competitionIdentity(U.comp(main.competition_id)) || ''}"><div><p class="kicker">${esc(formatTurn(turn))}</p><h2>${esc(title)}</h2><p>${esc(intro)}</p></div>${featured}</article>
      <div class="story-columns">${table ? `<section class="card"><h2>${updatesHeading}</h2>${table}</section>` : ''}
      <section class="card"><h2>Goleadores del turno</h2>${top || empty('Sin goleadores registrados en este turno.')}</section></div>
      ${next ? `<section class="card"><p class="kicker">Próximo turno</p><h2>${esc(fixtureTitle)}</h2>
      ${next.scheduled_at ? `<p class="muted">${date(next.scheduled_at)}</p>` : ''}
      ${nextGames.length ? `<div class="story-next">${nextGames.map(m => `${scoreline(m)}`).join('')}</div>` : ''}
      <a href="${path('calendario')}">Ver calendario</a></section>` : ''}
      <details class="card story-results"><summary>Ver todos los resultados</summary>${results}</details>`;
    const text = [
      `**${formatTurn(turn)}**\n${title}\n${intro}`,
      ...grouped.map(g => [`**${g.competition?.name || 'Resultados'}**`, ...g.matches.map(m => gameLabel(m))].join('\n')),
      table && [`**${updatesHeading}**`, ...updates.map(u => `${U.club(u.club)?.name || ''} · ${u.competition} · ${u.value}`)].join('\n'),
      top && ['**Goleadores del turno**', ...goals.map(g => `${g.name} · ${g.count} ${g.count === 1 ? 'gol' : 'goles'}`)].join('\n'),
      fixtureTitle && `**Próximo turno**\n${fixtureTitle}${next.scheduled_at ? ' · ' + date(next.scheduled_at) : ''}`
    ].filter(Boolean).join('\n\n');
    return { html, text };
  }

  register('cronicas', async (id, matchId) => {
    const app = $('#app'), hash = location.hash, season = S.sid;
    app.innerHTML = pageHead('Crónicas', esc(S.season.name)) + '<div class="loading">Cargando crónicas…</div>';
    const turns = await rpc('sim_turn_data', { p_season: season });
    if (location.hash !== hash) return;
    const editions = closedTurns(turns);
    if (!editions.length) {
      app.innerHTML = pageHead('Crónicas', esc(S.season.name), `<a class="btn secondary" href="${path('calendario')}">Ver calendario</a>`)
        + empty('La primera crónica aparecerá cuando se complete un turno con partidos del calendario.');
      return;
    }
    const linkedMatch = matchId && editions.find(t => t.matches.some(m => m.id === matchId));
    const requested = editions.find(t => t.id === id) || linkedMatch;
    const turn = requested || editions.at(-1);
    const next = turns[turns.indexOf(turn) + 1];
    const raw = await db().from('match_events').select('player_id,club_id,players!match_events_player_id_fkey(name)')
      .in('match_id', turn.matches.map(m => m.id)).eq('type', 'goal');
    if (location.hash !== hash || S.sid !== season) return;
    const story = recap(turn, next, scorers(raw.data || []));
    app.innerHTML = `<section class="season-stories">${pageHead('Crónicas', esc(S.season.name),
      `<label class="story-picker">Turno <select id="story-edition">${[...editions].reverse().map(t => U.opt(t.id, formatTurn(t), turn.id)).join('')}</select></label>`)}
      ${(id || matchId) && !requested ? failure('Todavía no hay una crónica para ese turno. Se muestra la última disponible.') : ''}
      ${story.html}${raw.error ? failure('No se pudieron cargar los goleadores.') : ''}
      <div class="row"><button type="button" id="story-copy">Copiar para Discord</button><span id="story-copy-status" role="status"></span></div></section>`;
    $('#story-edition').onchange = event => { location.hash = path('cronicas', event.target.value); };
    $('#story-copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(story.text);
        if (location.hash === hash) $('#story-copy-status').textContent = 'Crónica copiada.';
      } catch {
        if (location.hash !== hash) return;
        modal('<h2>Copiar crónica</h2><label>Texto para Discord<textarea id="story-manual-copy" rows="10" readonly></textarea></label>');
        const field = $('#story-manual-copy');
        field.value = story.text;
        field.focus();
        field.select();
      }
    };
  });

  const journalCategories = { all: 'Todo', match: 'Partidos', transfer: 'Mercado', gym: 'Gimnasio', note: 'Notas' };

  function journalMatch(m) {
    return { id: m.id, type: 'match', at: m.played_at, label: U.comp(m.competition_id)?.name || 'Partido',
      title: scoreline(m), detail: `${penaltyScore(m) ? `<p>${esc(penaltyScore(m))}</p>` : ''}<a href="${path('partido', m.id)}">Ver partido</a>` };
  }
  function journalGym(entry) {
    return { id: entry.id, type: 'gym', at: entry.created_at, label: 'Gimnasio',
      title: esc(entry.players?.name || 'Jugador del plantel'),
      detail: `<p>${entry.applied ? 'Sesión aplicada' : 'Sesión pendiente de aplicación'}${entry.paid_with_voucher ? ' · con vale' : ''}</p><a href="${path('mi-equipo', 'gimnasio')}">Ver gimnasio</a>` };
  }
  function journalTransfer(o, my, names) {
    const sent = my === o.buyer_club_id ? o.players_give : o.players_ask;
    const received = my === o.buyer_club_id ? o.players_ask : o.players_give;
    const rival = my === o.buyer_club_id ? o.seller_club_id : o.buyer_club_id;
    const net = (Number(o.money_give) - Number(o.money_ask)) * (my === o.buyer_club_id ? -1 : 1);
    const line = (players, action) => players?.length ? `<p><b>${action}</b> ${esc(players.map(id => names.get(id) || 'Jugador').join(', '))}</p>` : '';
    const kind = o.is_loan ? 'Cesión' : o.is_clause ? 'Cláusula' : 'Traspaso';
    return { id: o.id, type: 'transfer', at: o.executed_at || o.resolved_at || o.created_at, label: 'Mercado · ' + kind,
      title: `${kind} con ${clubMark(rival)}`,
      detail: `${line(received, 'Llegan')}${line(sent, 'Salen')}${net ? `<p>${net > 0 ? 'Cobro' : 'Pago'} de ${fmtM(Math.abs(net))}</p>` : ''}
        ${o.is_loan && o.loan_terms ? `<p>${esc(o.loan_terms)}</p>` : ''}<a href="${path('mercado', 'oferta/' + o.id)}">Ver mercado</a>` };
  }
  function journalNote(note) {
    return { id: note.id, type: 'note', at: note.created_at, label: 'Nota privada',
      title: esc(note.title), detail: `<p class="story-note-body">${esc(note.body)}</p>` };
  }
  async function journalTransfers(season, my) {
    const offers = await rows(db().from('offers').select('*').eq('season_id', season).eq('status', 'executed')
      .or(`buyer_club_id.eq.${my},seller_club_id.eq.${my}`).order('executed_at', { ascending: false, nullsFirst: false }).limit(100));
    const ids = [...new Set(offers.flatMap(offer => [...offer.players_ask, ...offer.players_give]))];
    const names = new Map(ids.map(id => [id, U.player(id)?.name]));
    const missing = ids.filter(id => !names.get(id));
    for (let i = 0; i < missing.length; i += 100) {
      const players = await rows(db().from('players').select('id,name').in('id', missing.slice(i, i + 100)));
      players.forEach(p => names.set(p.id, p.name));
    }
    const other = await rows(db().from('transactions').select('id,kind,description,created_at')
      .eq('season_id', season).eq('club_id', my).in('kind', ['auction', 'free_sign', 'release'])
      .order('created_at', { ascending: false }).limit(100));
    return [
      ...offers.map(o => journalTransfer(o, my, names)),
      ...other.map(x => ({ id: x.id, type: 'transfer', label: 'Mercado', at: x.created_at, title: esc(x.description || 'Movimiento del plantel'),
        detail: `<a href="${path('mercado')}">Ver mercado</a>` }))
    ];
  }

  U.renderDtJournal = async host => {
    const season = S.sid, my = S.myClub, user = S.user?.id, hash = location.hash;
    if (!user || !my) return;
    const current = () => host.isConnected && location.hash === hash && S.sid === season && S.user?.id === user && S.myClub === my;
    host.innerHTML = '<p class="loading">Cargando bitácora…</p>';
    const clubMatches = S.matches.filter(m => isTeam(m, my));
    const [notes, gyms, transfers, schedule] = await Promise.allSettled([
      rows(db().from('dt_private_notes').select('id,title,body,created_at').eq('author_id', user).eq('season_id', season)
        .order('created_at', { ascending: false }).limit(100)),
      rows(db().from('player_training').select('id,created_at,paid_with_voucher,applied,players(name)').eq('club_id', my).eq('season_id', season)
        .order('created_at', { ascending: false }).limit(100)),
      journalTransfers(season, my),
      rpc('sim_turn_data', { p_season: season })
    ]);
    if (!current()) return;
    const nextTurn = schedule.value?.find(t => t.matches.some(m => m.status === 'pending' && isTeam(m, my)));
    const next = nextTurn?.matches.find(m => m.status === 'pending' && isTeam(m, my))
      || clubMatches.find(m => m.status === 'pending' && m.home_club_id && m.away_club_id);
    const matches = clubMatches.filter(m => m.status === 'played').map(journalMatch);
    const events = [...matches, ...(notes.value || []).map(journalNote), ...(gyms.value || []).map(journalGym), ...(transfers.value || [])];
    let filter = 'all';
    let page = 0;
    const labels = { match: 'Partido', gym: 'GYM', transfer: 'Pase', note: 'Nota' };
    host.innerHTML = `<section class="season-stories">${pageHead('Bitácora del DT', esc(U.club(my)?.name || '') + ' · ' + esc(S.season.name),
      notes.status === 'fulfilled' ? '<button type="button" id="journal-new">Nueva nota</button>' : '')}
      <div class="story-columns story-journal"><section>
      <div class="tabs" role="group" aria-label="Filtrar actividad">${Object.entries(journalCategories).map(([key, label]) => `<button type="button" data-journal-filter="${key}">${label}</button>`).join('')}</div>
      ${notes.status === 'rejected' ? failure('Las notas privadas no están disponibles en este momento.') : ''}
      ${gyms.status === 'rejected' || transfers.status === 'rejected' ? failure('Parte de la actividad del club no se pudo cargar.') : ''}
      <div id="journal-items"></div></section><aside class="card"><h2>Próximo partido</h2>
      ${next ? `<p class="muted small">${esc(nextTurn ? formatTurn(nextTurn) : U.comp(next.competition_id)?.name || '')}</p>
        <div class="story-next">${scoreline(next)}</div>
        ${nextTurn?.scheduled_at ? `<p class="small muted">${date(nextTurn.scheduled_at)}</p>` : ''}
        <a href="${path('partido', next.id)}">Ver partido</a>` : empty('Sin partidos pendientes definidos.')}</aside></div></section>`;
    const filters = [...host.querySelectorAll('[data-journal-filter]')];
    const items = host.querySelector('#journal-items');
    function render() {
      filters.forEach(button => {
        const selected = button.dataset.journalFilter === filter;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      });
      const visible = events.filter(item => filter === 'all' || item.type === filter).sort(timely);
      const limit = 15;
      const batch = visible.slice(page * limit, (page + 1) * limit);
      items.innerHTML = batch.map(item => `<details class="card story-event" data-event="${esc(item.id)}">
        <summary><span class="story-event-mark" aria-hidden="true">${labels[item.type]}</span><span><span class="small muted story-sub">${esc(item.label)}</span>
        <b>${item.title}</b></span><span class="tiny muted">${item.at ? date(item.at) : ''} <span aria-hidden="true">⌄</span></span></summary>
        <div>${item.detail}</div></details>`).join('') || empty('Todavía no hay actividad de este tipo.');
      if (visible.length > limit) {
        items.insertAdjacentHTML('beforeend', `<div class="row story-pager"><button class="secondary sm" type="button" data-prev ${page ? '' : 'disabled'}>Anterior</button>
          <span class="small muted">Página ${page + 1} de ${Math.ceil(visible.length / limit)}</span>
          <button class="secondary sm" type="button" data-next ${(page + 1) * limit < visible.length ? '' : 'disabled'}>Siguiente</button></div>`);
        items.querySelector('[data-prev]').onclick = () => { page -= 1; render(); items.querySelector('[data-prev]:enabled, [data-next]:enabled')?.focus(); };
        items.querySelector('[data-next]').onclick = () => { page += 1; render(); items.querySelector('[data-next]:enabled, [data-prev]:enabled')?.focus(); };
      }
    }
    filters.forEach(button => button.onclick = () => { filter = button.dataset.journalFilter; page = 0; render(); });
    const createNote = host.querySelector('#journal-new');
    if (createNote) createNote.onclick = () => {
      modal('<h2>Nueva nota privada</h2><form id="journal-note"><div class="field"><label for="journal-title">Título</label><input name="title" id="journal-title" maxlength="65" required></div><div class="field"><label for="journal-body">Nota</label><textarea name="body" id="journal-body" maxlength="450" rows="4" required></textarea></div><p id="journal-save-error" role="alert"></p><button type="submit">Guardar nota</button></form>');
      const form = $('#journal-note');
      form.onsubmit = async event => {
        event.preventDefault();
        if (!current()) return;
        const title = form.elements.title.value.trim(), body = form.elements.body.value.trim();
        const message = form.querySelector('#journal-save-error'), submit = form.querySelector('button');
        if (!title || !body) { message.textContent = 'Completá el título y la nota.'; return; }
        submit.disabled = true;
        message.textContent = '';
        try {
          const { data, error } = await db().from('dt_private_notes').insert({ season_id: season, title, body }).select('id,title,body,created_at').single();
          if (error) throw error;
          if (!current()) return;
          events.unshift(journalNote(data));
          filter = 'note'; page = 0;
          U.closeModal();
          render();
          const note = items.querySelector(`[data-event="${data.id}"]`);
          if (note) { note.open = true; note.querySelector('summary').focus(); }
          toast('Nota guardada', 'ok');
        } catch {
          if (form.isConnected) message.textContent = 'No se pudo guardar la nota. Volvé a intentarlo.';
        } finally {
          submit.disabled = false;
        }
      };
    };
    render();
  };

  const profileClub = a => ({ name: a.club_name, crest_url: a.crest_url, color: a.color });
  function record(matches) {
    let wins = 0, draws = 0, losses = 0;
    for (const m of matches) {
      const diff = (m.home_goals - m.away_goals) * (m.home_club_id === m.club_id ? 1 : -1);
      if (diff > 0) wins += 1;
      else if (diff === 0) draws += 1;
      else losses += 1;
    }
    return { wins, draws, losses, played: matches.length, rate: matches.length ? Math.round(wins * 100 / matches.length) + ' %' : '—' };
  }
  function summaryStats(matches) {
    const r = record(matches);
    const stats = [[r.played,'Dirigidos'],[r.wins,'Ganados'],[r.draws,'Empatados'],[r.losses,'Perdidos'],[r.rate,'Victorias']];
    return `<dl class="story-metrics">${stats.map(([value, label]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
  }
  async function loadProfileClubs(directed) {
    const recent = directed.slice(0, 5);
    const ids = [...new Set(recent.flatMap(m => [m.home_club_id, m.away_club_id]))];
    return ids.length ? rows(db().from('clubs').select('id,name,color,crest_url').in('id', ids)) : [];
  }

  register('perfil', async uid => {
    const viewer = S.user?.id, hash = location.hash, id = uid || viewer;
    if (!id) { location.hash = '#/login'; return; }
    const app = $('#app');
    const current = () => location.hash === hash && S.user?.id === viewer;
    const mine = id === viewer;
    app.innerHTML = '<div class="loading">Cargando perfil…</div>';
    const [person, history] = await Promise.allSettled([
      db().from('profiles').select('id,username,avatar_url,first_name,last_name,is_admin,is_simulator').eq('id', id).maybeSingle(),
      rpc('uml_dt_profile', { p_user: id })
    ]);
    if (!current()) return;
    if (person.status === 'rejected' || person.value.error) {
      app.innerHTML = failure('No se pudo cargar el perfil.');
      return;
    }
    const p = person.value.data;
    if (!p) { app.innerHTML = empty('Usuario inexistente.'); return; }
    const { assignments, directed, simulated, honours } = history.value || { assignments: [], directed: [], simulated: [], honours: [] };
    const active = assignments.filter(a => a.current_manager && a.season_status === 'active');
    const club = active.find(a => a.season_id === S.sid) || active[0];
    const availableJournal = club || assignments.find(a => a.current_manager && a.season_id === S.sid) || assignments.find(a => a.current_manager);
    const badges = [assignments.length && 'DT', (p.is_simulator || simulated.length) && 'Simulador', p.is_admin && 'Admin'].filter(Boolean);
    const periods = [...new Map([...assignments, ...simulated].sort((a, b) => b.season_created.localeCompare(a.season_created))
      .map(a => [a.season_id, a.season_name]))];
    let period = periods.find(([season]) => season === S.sid)?.[0] || periods[0]?.[0] || '';
    const lookup = new Map((await loadProfileClubs(directed).catch(() => [])).map(team => [team.id, team]));
    if (!current()) return;
    const recent = directed.slice(0, 5).map(m => `<article class="story-profile-result">
      <div><b>${esc(m.competition_name)}</b><span class="small muted story-sub">${esc(assignments.find(a => a.id === m.assignment_id)?.season_name || '')}${m.played_at ? ' · ' + date(m.played_at) : ''}</span></div>
      <div><a href="${route(m.season_id, 'partido', m.id)}">${scoreline(m, id => lookup.get(id) || U.club(id))}</a>${penaltyScore(m) ? `<span class="small muted story-sub">${esc(penaltyScore(m))}</span>` : ''}</div>
      <a class="btn secondary sm" href="${route(m.season_id, 'cronicas', 'partido/' + m.id)}">Ver crónica</a></article>`).join('');
    const teams = assignments.map(a => {
      const games = directed.filter(m => m.assignment_id === a.id), r = record(games);
      return `<details class="card story-event"><summary>${U.crest(profileClub(a), 'lg')}<span><b>${esc(a.club_name)}</b><span class="small muted story-sub">${esc(a.season_name)}</span></span>
        <span>${club?.id === a.id ? '<span class="badge green">Club actual</span> ' : ''}⌄</span></summary>
        <div><p><b>${r.played} ${r.played === 1 ? 'partido dirigido' : 'partidos dirigidos'}.</b> ${r.wins} ganados, ${r.draws} empatados y ${r.losses} perdidos.</p>
          <a href="${route(a.season_id, 'equipo', a.club_id)}">Ver club</a></div></details>`;
    }).join('');
    const trophies = honours.map(h => {
      const a = assignments.find(team => team.id === h.assignment_id);
      const title = h.award === 'promotion' ? 'Ascenso a Premier' : 'Campeón de ' + h.name;
      return `<article class="story-award">${U.competitionMark(h, 'lg')}<div><h3>${esc(title)}</h3>
        <div class="small muted">${clubMark(a.club_id, profileClub(a))} · ${esc(a.season_name)}</div></div></article>`;
    }).join('');
    app.innerHTML = `<section class="season-stories">
      <header class="card navy story-profile-head"><span class="avatar story-avatar">${p.avatar_url ? `<img alt="" src="${esc(p.avatar_url)}">` : esc((p.username || '?')[0].toUpperCase())}</span>
      <div class="story-user"><h1>${esc(p.username)}</h1>
      ${mine && (p.first_name || p.last_name) ? `<p>${esc([p.first_name,p.last_name].filter(Boolean).join(' '))}</p>` : ''}
      <div class="row">${badges.map(b => `<span class="badge white">${b}</span>`).join('')}</div>
      ${club ? `<p class="story-current-club">DT de <a href="${route(club.season_id, 'equipo', club.club_id)}">${clubMark(club.club_id, profileClub(club))}</a> · ${esc(club.season_name)}</p>` : ''}</div>
      ${mine ? `<div class="row story-profile-actions">${availableJournal ? `<a class="btn secondary sm" href="${route(availableJournal.season_id, 'mi-equipo', 'bitacora')}">Mi bitácora</a>` : ''}
      <button class="secondary sm" type="button" onclick="A.editProfile()">Editar perfil</button>
      ${U.isAdmin() ? '<a class="btn secondary sm" href="#/clubes">Administrar clubes</a>' : ''}</div>` : ''}</header>
      <nav class="tabs" aria-label="Secciones del perfil">${[['summary','Resumen'],['career','Trayectoria'],['honours','Palmarés']].map(([key,text]) => `<button type="button" data-profile-tab="${key}" aria-controls="profile-${key}">${text}</button>`).join('')}</nav>
      ${history.status === 'rejected' ? failure('Las estadísticas, la trayectoria y el palmarés no están disponibles en este momento.') : ''}
      <section id="profile-summary">
        ${periods.length ? `<div class="story-filter"><label class="story-picker" for="profile-period">Período <select id="profile-period"><option value="">Toda la trayectoria</option>
          ${periods.map(([season, name]) => U.opt(season, name, period)).join('')}</select></label></div>` : ''}
        <div class="story-columns" id="profile-stats"></div>
        <section class="card"><h2>Actividad reciente</h2>${recent || empty('Todavía no hay partidos dirigidos registrados.')}</section>
      </section>
      <section id="profile-career" class="card" hidden><h2>Clubes dirigidos</h2>${teams || empty('Todavía no hay clubes dirigidos registrados.')}</section>
      <section id="profile-honours" class="card" hidden><h2>Títulos y ascensos</h2>${trophies || empty('Todavía no hay títulos ni ascensos registrados.')}</section>
    </section>`;
    const tabs = [...app.querySelectorAll('[data-profile-tab]')];
    function setTab(key) {
      tabs.forEach(button => {
        const selected = button.dataset.profileTab === key;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
        document.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
      });
    }
    function showStats() {
      const matches = directed.filter(m => !period || m.season_id === period);
      const simulations = simulated.filter(m => !period || m.season_id === period);
      const grouped = new Map();
      for (const simulation of simulations) grouped.set(simulation.name, (grouped.get(simulation.name) || 0) + simulation.total);
      const sum = simulations.reduce((n, m) => n + m.total, 0);
      $('#profile-stats').innerHTML = (assignments.length || !simulated.length && !p.is_simulator ? `<section class="card"><h2>Estadísticas como DT</h2>${summaryStats(matches)}</section>` : '')
        + (p.is_simulator || simulated.length ? `<section class="card"><h2>Como simulador</h2><p><b>${sum}</b> partidos simulados</p>
          ${[...grouped].map(([name, total]) => `<div class="list-item"><span>${esc(name)}</span><b>${total}</b></div>`).join('')}</section>` : '');
    }
    tabs.forEach(button => button.onclick = () => setTab(button.dataset.profileTab));
    const picker = $('#profile-period');
    if (picker) picker.onchange = () => { period = picker.value; showStats(); };
    setTab('summary');
    showStats();
  });
})();
