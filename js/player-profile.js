/* Shared player sheet for the Option File, UML players and prize snapshots. */
(() => {
  const { esc, positionBadge, rating, fmtM } = U;
  const icons = {
    profile: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M6 16a3 3 0 0 1 6 0m3-7h3m-3 4h3"/>',
    shield: '<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z"/>',
    skills: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
    cards: '<rect x="6" y="3" width="13" height="16" rx="2"/><path d="M3 7v13a2 2 0 0 0 2 2h10m-6-13h7m-7 4h5"/>',
  };
  const icon = name => `<svg class="player-profile-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;

  const norm = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const countryCodes = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
  const countryAliases = new Map(Object.entries({
    england: 'gb-eng', inglaterra: 'gb-eng', scotland: 'gb-sct', escocia: 'gb-sct',
    wales: 'gb-wls', gales: 'gb-wls', 'northern ireland': 'gb-nir', 'irlanda del norte': 'gb-nir',
    'republic of ireland': 'ie', usa: 'us', 'u s a': 'us', 'united states of america': 'us', eeuu: 'us', uk: 'gb',
    'korea republic': 'kr', 'republic of korea': 'kr', 'korea dpr': 'kp', 'dpr korea': 'kp',
    'czech republic': 'cz', 'ivory coast': 'ci', 'iran islamic republic': 'ir',
    'cape verde islands': 'cv', 'bosnia herzegovina': 'ba', 'bosnia and herzegovina': 'ba',
    'republic gambia': 'gm', 'the comoros': 'km', 'trinidad and tobago': 'tt', turkey: 'tr', uae: 'ae',
    'fyrom': 'mk', 'macedonia': 'mk',
    'china pr': 'cn', 'chinese taipei': 'tw', 'dr congo': 'cd', 'congo dr': 'cd',
    kosovo: 'xk', xk: 'xk',
  }));
  let countryNames;
  function nationality(name) {
    if (!name) return '';
    if (!countryNames) {
      countryNames = new Map(countryCodes.map(code => [code.toLowerCase(), code.toLowerCase()]));
      if (typeof Intl.DisplayNames === 'function') {
        for (const locale of ['en', 'es', 'pt']) {
          const regions = new Intl.DisplayNames([locale], { type: 'region' });
          for (const code of countryCodes) countryNames.set(norm(regions.of(code)), code.toLowerCase());
        }
      }
    }
    const normalized = norm(name), code = countryAliases.get(normalized) || countryNames.get(normalized);
    return `<span class="player-nationality">${code ? `<img src="https://flagcdn.com/w40/${code}.png" width="20" height="15" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${esc(name)}</span>`;
  }

  U.playerProfileCard = (title, contents, symbol = 'shield') =>
    `<section class="card"><h3 class="player-profile-heading">${icon(symbol)}${esc(title)}</h3>${contents}</section>`;

  function dataCard(p, data) {
    const text = value => esc(value) || '—';
    const unit = (value, suffix) => value == null || value === '' ? '—' : esc(value) + suffix;
    const natural = p.position || data?.position;
    const positions = Array.isArray(data?.positions) ? [...new Set(data.positions)].filter(pos => pos && pos !== natural) : [];
    const sections = [
      ['Perfil físico', [['Altura', unit(data?.height, ' cm')], ['Peso', unit(data?.weight, ' kg')],
        ['Forma física', unit(data?.form, '/8')], ['Tolerancia a lesiones', text(data?.injury)]]],
      ['Posiciones', [['Natural', natural ? positionBadge(natural) : '—'],
        ['Alternativas', positions.map(positionBadge).join(' ') || '—']]],
      ['Pierna menos hábil', [['Precisión', unit(data?.weak_accuracy, '/8')], ['Frecuencia de uso', unit(data?.weak_frequency, '/8')],
        ['Pie dominante', data?.foot === 'L' ? 'Izquierdo' : data?.foot === 'R' ? 'Derecho' : '—']]],
      ['Actitud', [['Ofensiva', unit(data?.attack_awareness, '/3')], ['Defensiva', unit(data?.defence_awareness, '/3')]]],
    ];
    return U.playerProfileCard('Datos del jugador', sections.map(([title, fields]) => `
      <section class="player-data-group"><h4>${title}</h4><dl>${fields.map(([label, value]) =>
        `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></section>`).join(''), 'profile');
  }

  let tabsId = 0;
  function skillsPanel(stats, cards) {
    const id = 'player-stats-' + ++tabsId;
    const sections = [['skills', 'Habilidades', U.playerAbilities(stats)], ['cards', 'Tarjetas especiales', U.playerCards(cards)]];
    return `<div class="player-skills">
      <div class="player-skill-tabs" role="tablist" aria-label="Habilidades y tarjetas del jugador">
        ${sections.map(([key, title], i) => `<button type="button" role="tab" class="secondary" id="${id}-${key}-tab" aria-controls="${id}-${key}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${icon(key)}${title}</button>`).join('')}
      </div>
      ${sections.map(([key, title, body], i) => `<section class="card" role="tabpanel" tabindex="0" id="${id}-${key}" aria-labelledby="${id}-${key}-tab"${i ? ' hidden' : ''}><h3 class="player-profile-heading">${icon(key)}${title}</h3>${body}</section>`).join('')}
    </div>`;
  }

  U.playerProfileStats = entries => entries.map(([label, value]) =>
    `<div class="stat"><div class="v">${value}</div><div class="l">${label}</div></div>`).join('');

  U.playerProfile = (p, { team, showNumber = false, showPhotoButton = false, extraStats = [], status = '', left = '', afterHeader = '' } = {}) => {
    const data = p.option_file_data || (p.pes_id ? p : null);
    const id = p.option_file_id || data?.pes_id;
    const photoButton = showPhotoButton ? U.playerPhotoButton(p) : '';
    const meta = [
      p.position ? positionBadge(p.position) : '',
      p.age == null ? '' : `${esc(p.age)} años`,
      nationality(data?.nationality || p.nationality),
      esc(team ?? data?.edit_team),
    ].filter(Boolean);
    return `<article class="player-profile">
      <header class="card navy player-profile-header">
        ${U.playerFace(p, 64)}
        <div class="player-profile-identity">
          <h1>${showNumber && p.number ? `<span class="player-profile-number">${esc(p.number)}</span> ` : ''}${esc(p.name || 'Jugador')}</h1>
          <div class="player-profile-meta muted">${meta.join('<span aria-hidden="true">·</span>')}</div>
          ${p.value != null || showNumber ? `<div class="player-profile-value">Valor: <b>${p.value == null ? '—' : fmtM(p.value)}</b></div>` : ''}
          ${id ? `<div class="small muted">ID: ${esc(id)}</div>` : ''}
          ${status ? `<div class="player-profile-status">${status}</div>` : ''}
          ${photoButton ? `<div class="player-profile-actions">${photoButton}</div>` : ''}
        </div>
        <div class="player-profile-scores ${extraStats.length ? 'player-profile-scores--season' : ''}">
          ${U.playerProfileStats([['Media', rating(p.overall, true)], ...extraStats])}
        </div>
      </header>
      ${afterHeader}
      <div class="player-profile-layout">
        <div>${dataCard(p, data)}${left}</div>
        ${skillsPanel(p.stats ?? (data?.abilities ? PES13.stats(data.abilities) : null), p.pes2013_cards ?? data?.cards)}
      </div>
    </article>`;
  };

  function activateTab(tab) {
    const panel = tab.closest('.player-skills');
    for (const item of panel.querySelectorAll('[role="tab"]')) {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
    }
  }

  document.addEventListener('click', event => {
    const tab = event.target.closest('.player-skill-tabs [role="tab"]');
    if (tab) activateTab(tab);
  });
  document.addEventListener('keydown', event => {
    const tab = event.target.closest('.player-skill-tabs [role="tab"]');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')], index = tabs.indexOf(tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    event.preventDefault();
    activateTab(tabs[next]);
    tabs[next].focus();
  });
})();
