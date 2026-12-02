/* Registro de UML con aprobación de un administrador. */
(() => {
  const { $, S, esc, date, err, toast, modal, closeModal, pageHead, register, isAdmin, rpc } = U;
  const labels = { pending:'Pendiente', approving:'Aprobación por completar', approved:'Aprobada', rejected:'Rechazada' };
  const actions = { approve:'Aprobar', reject:'Rechazar', notify:'Reintentar aviso' };

  async function request(body, token) {
    const result = await fetch('/api/access-requests', {
      method:'POST',
      headers: { 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer '+token } : {}) },
      body: JSON.stringify(body)
    });
    const data = await result.json().catch(() => null);
    if (!result.ok) throw new Error(data?.message || 'La función de solicitudes todavía no está disponible.');
    return data;
  }

  A.signup = async event => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button[type=submit]');
    const status = $('#signup-status');
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = 'Enviando solicitud…';
    try {
      await request({ ...U.formData(form), action:'signup' });
      if (!form.isConnected) return;
      form.reset();
      A.authTab('in');
      status.textContent = 'Si el correo puede registrarse, tu solicitud quedó pendiente de aprobación.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };

  function requestRow(row) {
    const pending = row.status === 'pending';
    const approving = row.status === 'approving';
    const button = (action, label = actions[action]) => `<button class="sm ${action === 'approve' ? '' : 'secondary'}" type="button" data-review="${action}" data-request="${esc(row.user_id)}">${label}</button>`;
    return `<tr><td><b>${esc(row.username)}</b><div class="muted small">${esc(row.email)}</div></td>
      <td>${date(row.requested_at)}</td><td><span class="badge ${row.status === 'approved' ? 'green' : row.status === 'rejected' ? 'red' : 'amber'}">${labels[row.status]}</span></td>
      <td>${row.notified_at ? date(row.notified_at) : '<span class="muted">Pendiente de envío</span>'}</td>
      <td><div class="row">${pending ? button('approve') + button('reject') : approving ? button('approve','Reintentar aprobación') : ''}
      ${(pending || approving) && !row.notified_at ? button('notify') : ''}</div></td></tr>`;
  }

  register('solicitudes-acceso', async () => {
    const app = $('#app');
    const hash = location.hash;
    if (!S.user) {
      app.innerHTML = pageHead('Solicitudes de acceso') + '<div class="card"><p>Ingresá con tu cuenta de administrador para revisar las solicitudes.</p><a class="btn" href="#/login/solicitudes-acceso">Ingresar</a></div>';
      return;
    }
    if (!isAdmin()) {
      app.innerHTML = pageHead('Solicitudes de acceso') + '<div class="empty">Solo para administradores.</div>';
      return;
    }
    const admin = S.user.id;
    const current = () => location.hash === hash && S.user?.id === admin && isAdmin();
    const back = S.sid ? `#/s/${S.sid}/admin` : '#/';
    app.innerHTML = pageHead('Solicitudes de acceso','',`<a class="btn secondary" href="${back}">Volver</a>`) + '<div class="card" id="access-request-list"><div class="loading">Cargando solicitudes…</div></div>';
    const host = $('#access-request-list');
    let rows;
    try { rows = await rpc('uml_access_list'); }
    catch (error) {
      if (current() && host.isConnected) host.innerHTML = `<div class="alert warn">${esc(error.message || 'No se pudieron cargar las solicitudes.')}</div>`;
      return;
    }
    if (!current() || !host.isConnected) return;
    host.innerHTML = rows?.length ? `<div class="table-wrap"><table><thead><tr><th>Usuario</th><th>Solicitud</th><th>Estado</th><th>Aviso por correo</th><th>Acciones</th></tr></thead><tbody>${rows.map(requestRow).join('')}</tbody></table></div>`
      : '<p class="muted">Todavía no hay solicitudes.</p>';
    host.addEventListener('click', event => {
      const button = event.target.closest('[data-review]');
      if (!button || !current()) return;
      const row = rows.find(item => item.user_id === button.dataset.request);
      const action = button.dataset.review;
      if (!row) return;
      modal(`<h2>${actions[action]} solicitud</h2><p><b>${esc(row.username)}</b> · ${esc(row.email)}</p>
        <p>${action === 'approve' ? 'La cuenta podrá ingresar a UML.' : action === 'reject' ? 'La cuenta seguirá sin acceso a UML.' : 'Se enviará el aviso al correo de administración configurado.'}</p>
        <div class="row"><button type="button" id="access-review-confirm">Confirmar</button><button type="button" class="secondary" onclick="U.closeModal()">Cancelar</button></div>`);
      const confirm = $('#access-review-confirm');
      confirm.onclick = async () => {
        if (confirm.disabled || !current()) return;
        confirm.disabled = true;
        try {
          const {data} = await U.client().auth.getSession();
          const result = await request({ id:row.user_id, action },data.session?.access_token);
          if (confirm.isConnected) closeModal();
          toast(result.message,'ok');
          if (current()) { S.profiles = []; await U.route(); }
        } catch (error) {
          err(error);
          // Approval can already be reserved even if confirming the Auth user failed.
          if (current() && action === 'approve') {
            if (confirm.isConnected) closeModal();
            await U.route();
          } else confirm.disabled = false;
        }
      };
    });
  });
})();
