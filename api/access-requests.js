const { createHmac } = require('node:crypto');

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const unavailable = 'El registro por aprobación todavía no está disponible.';
const pending = { message: 'Si el correo puede registrarse, tu solicitud queda pendiente de aprobación.' };

function configuration() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, UML_APP_URL,
    UML_APPROVAL_EMAIL, UML_APPROVAL_FROM, RESEND_API_KEY, UML_ACCESS_REQUESTS_ENABLED } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new RequestError(503, unavailable);
  return {
    url: SUPABASE_URL.replace(/\/$/, ''),
    key: SUPABASE_SERVICE_ROLE_KEY,
    appUrl: UML_APP_URL,
    to: UML_APPROVAL_EMAIL,
    from: UML_APPROVAL_FROM,
    mailKey: RESEND_API_KEY,
    enabled: UML_ACCESS_REQUESTS_ENABLED === 'true'
  };
}

async function supabase(config, path, { method = 'POST', body, token = config.key } = {}) {
  const response = await fetch(config.url + path, {
    method,
    headers: { apikey: config.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => null);
  return { ok: response.ok, data };
}

async function rpc(config, name, args) {
  const result = await supabase(config, '/rest/v1/rpc/' + name, { body: args });
  if (result.ok) return result.data;
  const errors = {
    '42501': [403, 'Solo administradores.'],
    P0002: [404, 'Solicitud inexistente.'],
    '55000': [409, 'No se pudo completar la decisión. Actualizá el panel y volvé a intentarlo.']
  };
  throw new RequestError(...(errors[result.data?.code] || [503, 'El servicio de solicitudes no está disponible.']));
}

function signupFields(body) {
  const field = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const email = field('email').toLowerCase();
  const username = field('username');
  const first_name = field('first_name');
  const last_name = field('last_name');
  const password = body.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new RequestError(400, 'Ingresá un correo válido.');
  if (username.length < 3 || username.length > 24) throw new RequestError(400, 'El usuario debe tener entre 3 y 24 caracteres.');
  if (typeof password !== 'string' || password.length < 6 || Buffer.byteLength(password) > 72) {
    throw new RequestError(400, 'Usá una contraseña de al menos 6 caracteres, de hasta 72 bytes.');
  }
  if (first_name.length > 60 || last_name.length > 60) throw new RequestError(400, 'El nombre y el apellido admiten hasta 60 caracteres.');
  return { email, password, email_confirm: false, user_metadata: { username, first_name, last_name } };
}

function mailConfigured(config) {
  if (!config.to || !config.from || !config.mailKey || !config.appUrl) return false;
  try { return new URL(config.appUrl).protocol === 'https:'; }
  catch { return false; }
}

async function sendNotice(config, request) {
  if (!mailConfigured(config) || !request) return false;
  if (request.notified_at) return true;
  const panel = new URL(config.appUrl);
  panel.hash = '/solicitudes-acceso';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + config.mailKey,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'uml-access-request/' + request.id
    },
    body: JSON.stringify({
      from: config.from,
      to: [config.to],
      subject: 'UML · Nueva solicitud de acceso',
      text: 'Usuario: ' + request.username + '\nCorreo: ' + request.email +
        '\n\nRevisá la solicitud desde tu cuenta de administrador en UML:\n' + panel.href
    }),
    signal: AbortSignal.timeout(7000)
  });
  if (!response.ok) return false;
  await rpc(config, 'uml_access_notice_sent', { p_user: request.id });
  return true;
}

async function signup(config, req, body) {
  if (!config.enabled || !mailConfigured(config)) throw new RequestError(503, unavailable);
  const fields = signupFields(body);
  const address = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const source = createHmac('sha256', config.key).update(address).digest('hex');
  if (!await rpc(config, 'uml_access_attempt', { p_source: source })) {
    throw new RequestError(429, 'Se alcanzó el límite de intentos. Volvé a probar más tarde.');
  }
  const result = await supabase(config, '/auth/v1/admin/users', { body: fields });
  if (!result.ok) {
    const code = result.data?.error_code || result.data?.code;
    if (['email_exists','user_already_exists'].includes(code)) return [202, pending];
    if (code === 'weak_password') throw new RequestError(400, 'Elegí una contraseña más segura.');
    throw new RequestError(503, 'No se pudo registrar la solicitud. Volvé a intentarlo.');
  }
  const id = result.data?.id || result.data?.user?.id;
  if (!id || !uuid.test(id)) throw new RequestError(503, 'No se pudo registrar la solicitud. Volvé a intentarlo.');
  // The request is already in the database. Mail failure leaves it visible for manual review and retry.
  try {
    const request = await rpc(config, 'uml_access_notice', { p_user: id });
    if (!await sendNotice(config, request)) console.warn('UML: access request saved, notification pending.');
  } catch {
    console.warn('UML: access request saved, notification pending.');
  }
  return [202, pending];
}

async function review(config, req, body) {
  const token = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!token) throw new RequestError(401, 'Ingresá con tu cuenta de administrador.');
  if (!uuid.test(body.id || '') || !['approve','reject','notify'].includes(body.action)) throw new RequestError(400, 'Solicitud inválida.');
  const user = await supabase(config, '/auth/v1/user', { method: 'GET', token });
  if (!user.ok || !uuid.test(user.data?.id || '')) throw new RequestError(401, 'Volvé a iniciar sesión para continuar.');
  const args = { p_actor: user.data.id, p_user: body.id, p_action: body.action };
  const request = await rpc(config, 'uml_access_review', args);

  if (body.action === 'notify') {
    if (!await sendNotice(config, request)) throw new RequestError(503, 'El aviso no pudo enviarse. Revisá la configuración del correo y volvé a intentar.');
  } else if (body.action === 'approve' && request.status === 'approving') {
    const result = await supabase(config, '/auth/v1/admin/users/' + body.id, { method: 'PUT', body: { email_confirm: true } });
    if (!result.ok) throw new RequestError(503, 'No se pudo habilitar la cuenta. Podés reintentar la aprobación.');
    await rpc(config, 'uml_access_review', { ...args, p_action: 'complete' });
  }
  return [200, { message: { approve: 'Cuenta aprobada.', reject: 'Solicitud rechazada.', notify: 'Aviso enviado.' }[body.action] }];
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ message: 'Método no permitido.' });
  }
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    return res.status(415).json({ message: 'Formato de solicitud inválido.' });
  }
  try {
    const input = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? null);
    if (Buffer.byteLength(input) > 4096) throw new RequestError(413, 'La solicitud es demasiado grande.');
    const body = JSON.parse(input);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'Solicitud inválida.');
    const config = configuration();
    const [status, data] = body.action === 'signup' ? await signup(config, req, body) : await review(config, req, body);
    return res.status(status).json(data);
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ message: error.message });
    if (error instanceof SyntaxError) return res.status(400).json({ message: 'Solicitud inválida.' });
    return res.status(503).json({ message: 'No se pudo completar la operación. Volvé a intentarlo.' });
  }
};
