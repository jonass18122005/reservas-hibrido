// ===================== Estado y utilidades =====================
let supa = null;
let miUsuario = null;
let mesasCache = [];
let reservasCache = [];
let filtroEstado = 'todas';
let editandoReservaId = null;
let ctxResena = null; // { reserva_id, resenaId }
let ratingActual = 0;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esAdmin = () => miUsuario && miUsuario.rol === 'admin';

let toastT;
function mostrar(texto, error = false) {
  const t = $('toast');
  t.textContent = texto;
  t.className = 'toast' + (error ? ' error' : '');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add('hidden'), 4200);
}

async function api(ruta, metodo = 'GET', cuerpo) {
  const { data } = await supa.auth.getSession();
  const token = data.session ? data.session.access_token : '';
  const r = await fetch('/api' + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error || 'Error en la petición');
  return json;
}

const accion = (fn) => async (...a) => {
  try { await fn(...a); } catch (e) { mostrar(e.message, true); }
};

// ---------- Validación de correo ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const TYPOS = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmil.com': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.co': 'gmail.com',
  'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com',
};
function validarEmail(valor) {
  const email = valor.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error('Correo no válido. Debe verse así: nombre@correo.com');
  const [usuario, dominio] = email.split('@');
  if (TYPOS[dominio]) throw new Error(`¿Quisiste decir ${usuario}@${TYPOS[dominio]}?`);
  return email;
}

// ---------- Fechas ----------
const fmtFecha = (iso) => new Date(iso).toLocaleString('es-MX', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
function aLocal(iso) {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
function minFechaAhora() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
const estrellas = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);

// ===================== Inicio =====================
(async function init() {
  const cfg = await (await fetch('/api/config')).json();
  supa = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const { data } = await supa.auth.getSession();
  if (data.session) { try { await entrar(); } catch (e) { await supa.auth.signOut(); mostrarAuth(); } } else mostrarAuth();
})();

function limpiarTodo() {
  ['formLogin', 'formRegistro', 'formReserva', 'formEditar', 'formResena', 'formPerfil', 'formMesa'].forEach((id) => $(id).reset());
  cerrarModales();
  miUsuario = null; reservasCache = []; mesasCache = []; filtroEstado = 'todas';
  ['listaReservas', 'listaAdminReservas', 'listaAdminResenas', 'listaMesas', 'listaNotif', 'stats', 'statsResenas', 'nav']
    .forEach((id) => { $(id).innerHTML = ''; });
}

function mostrarAuth() {
  limpiarTodo();
  $('vistaAuth').classList.remove('hidden');
  $('vistaApp').classList.add('hidden');
  $('sesion').classList.add('hidden');
}

async function entrar() {
  const { usuario } = await api('/perfil');
  miUsuario = usuario;
  $('vistaAuth').classList.add('hidden');
  $('vistaApp').classList.remove('hidden');
  $('sesion').classList.remove('hidden');
  $('quien').textContent = `${usuario.nombre} · ${usuario.rol}`;
  $('resFecha').min = minFechaAhora();
  construirNav();
  await cargarMesas();
  irA(esAdmin() ? 'admin-reservas' : 'reservas');
}

// ===================== Autenticación =====================
document.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-auth]').forEach((x) => x.classList.toggle('activo', x === b));
  $('formLogin').classList.toggle('hidden', b.dataset.auth !== 'login');
  $('formRegistro').classList.toggle('hidden', b.dataset.auth !== 'registro');
}));

$('formLogin').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  const email = validarEmail($('lEmail').value);
  const { error } = await supa.auth.signInWithPassword({ email, password: $('lPass').value });
  if (error) throw new Error('Correo o contraseña incorrectos');
  $('formLogin').reset();
  await entrar();
}));

$('formRegistro').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  const nombre = $('rNombre').value.trim();
  if (!nombre) throw new Error('Escribe tu nombre');
  const email = validarEmail($('rEmail').value);
  const password = $('rPass').value;
  if (password.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres');
  const r = await fetch('/api/registro', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nombre, email, password }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  $('formRegistro').reset();
  const { error } = await supa.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  mostrar('¡Cuenta creada! Bienvenido');
  await entrar();
}));

$('btnSalir').addEventListener('click', async () => {
  await supa.auth.signOut();
  mostrarAuth();
});

// ===================== Navegación =====================
function construirNav() {
  const tabs = esAdmin()
    ? [['admin-reservas', 'Reservas de clientes'], ['admin-resenas', 'Reseñas'], ['mesas', 'Mesas'], ['perfil', 'Mi perfil']]
    : [['reservas', 'Mis reservas'], ['perfil', 'Mi perfil']];
  $('nav').innerHTML = tabs.map(([v, t]) => `<button class="tab" type="button" data-vista="${v}">${t}</button>`).join('');
}
$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-vista]');
  if (b) irA(b.dataset.vista);
});

const irA = accion(async (vista) => {
  ['reservas', 'admin-reservas', 'admin-resenas', 'mesas', 'perfil'].forEach((v) => $('v-' + v).classList.toggle('hidden', v !== vista));
  document.querySelectorAll('#nav .tab').forEach((t) => t.classList.toggle('activo', t.dataset.vista === vista));
  if (vista === 'reservas' || vista === 'admin-reservas') await cargarReservas();
  if (vista === 'admin-resenas') await cargarResenasAdmin();
  if (vista === 'mesas') await cargarMesas();
  if (vista === 'perfil') await cargarPerfil();
});

// ===================== Mesas =====================
async function cargarMesas() {
  mesasCache = await api('/mesas');
  const opts = mesasCache.map((m) => `<option value="${m.id}">Mesa ${m.numero} · ${m.capacidad} pers. · ${esc(m.zona)}</option>`).join('');
  $('resMesa').innerHTML = opts;
  $('eMesa').innerHTML = opts;
  $('listaMesas').innerHTML = mesasCache.map((m) => `
    <tr><td><b>${m.numero}</b></td><td>${m.capacidad}</td><td>${esc(m.zona)}</td>
    <td>${esAdmin() ? `
      <button class="btn mini ghost" type="button" data-act="editar-mesa" data-id="${m.id}">Editar</button>
      <button class="btn mini danger" type="button" data-act="borrar-mesa" data-id="${m.id}">Eliminar</button>` : ''}</td></tr>`).join('');
}

// ===================== Reservas =====================
function tarjetaReserva(r, admin) {
  const pago = r.pagos && r.pagos[0] ? `$${Number(r.pagos[0].monto).toFixed(0)} · ${esc(r.pagos[0].metodo)}` : 'Sin pago';
  const res = r.resena;
  let bloqueResena = '';
  if (res) {
    bloqueResena = `<div class="resena-box">
      <div class="stars">${estrellas(res.calificacion)}</div>
      <div>${(res.etiquetas || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      ${(res.comentarios || []).map((c) => `<p class="coment">“${esc(c.texto)}”</p>`).join('')}
      ${!admin ? `<div class="item-acts">
        <button class="btn mini ghost" type="button" data-act="editar-resena" data-id="${res.id}" data-reserva="${r.id}">Editar reseña</button>
        <button class="btn mini danger" type="button" data-act="borrar-resena" data-id="${res.id}">Quitar</button></div>` : ''}
    </div>`;
  } else if (!admin && r.estado !== 'cancelada') {
    bloqueResena = `<div class="item-acts"><button class="btn mini ghost" type="button" data-act="nueva-resena" data-reserva="${r.id}">Dejar reseña</button></div>`;
  }
  const acts = [];
  if (admin && r.estado === 'pendiente') acts.push(`<button class="btn mini ok" type="button" data-act="estado" data-estado="confirmada" data-id="${r.id}">Confirmar</button>`);
  if (r.estado !== 'cancelada') acts.push(`<button class="btn mini ghost" type="button" data-act="editar-reserva" data-id="${r.id}">Editar</button>`);
  if (r.estado !== 'cancelada') acts.push(`<button class="btn mini ghost" type="button" data-act="estado" data-estado="cancelada" data-id="${r.id}">Cancelar</button>`);
  acts.push(`<button class="btn mini danger" type="button" data-act="borrar-reserva" data-id="${r.id}">Eliminar</button>`);
  return `<article class="item ${r.estado}">
    <div class="item-head"><span class="num">#${r.id}</span><span class="badge ${r.estado}">${r.estado}</span></div>
    <h3>Mesa ${r.mesas ? r.mesas.numero : r.mesa_id}${r.mesas ? ' · ' + esc(r.mesas.zona) : ''}</h3>
    <div class="fecha">${fmtFecha(r.fecha_hora)}</div>
    ${admin ? `<p class="meta">Cliente: <b>${esc(r.usuarios ? r.usuarios.nombre : '—')}</b>${r.usuarios ? ' · ' + esc(r.usuarios.email) : ''}</p>` : ''}
    <p class="meta"><b>${r.personas}</b> personas · Anticipo <b>${pago}</b></p>
    ${bloqueResena}
    <div class="item-acts">${acts.join('')}</div>
  </article>`;
}

async function cargarReservas() {
  reservasCache = await api('/reservas');
  if (esAdmin()) renderAdminReservas(); else renderMisReservas();
}

function renderMisReservas() {
  $('listaReservas').innerHTML = reservasCache.length
    ? reservasCache.map((r) => tarjetaReserva(r, false)).join('')
    : '<div class="vacio">Aún no tienes reservas. ¡Haz la primera!</div>';
}

function renderAdminReservas() {
  const total = reservasCache.length;
  const cnt = (e) => reservasCache.filter((r) => r.estado === e).length;
  const anticipos = reservasCache.filter((r) => r.estado !== 'cancelada')
    .reduce((s, r) => s + ((r.pagos || []).reduce((a, p) => a + Number(p.monto), 0)), 0);
  $('stats').innerHTML = `
    <div class="stat y"><div class="n">${total}</div><div class="t">Reservas</div></div>
    <div class="stat y"><div class="n">${cnt('pendiente')}</div><div class="t">Pendientes</div></div>
    <div class="stat g"><div class="n">${cnt('confirmada')}</div><div class="t">Confirmadas</div></div>
    <div class="stat p"><div class="n">${cnt('cancelada')}</div><div class="t">Canceladas</div></div>
    <div class="stat c"><div class="n">$${anticipos.toFixed(0)}</div><div class="t">Anticipos</div></div>`;
  document.querySelectorAll('#filtros .chipbtn').forEach((b) => b.classList.toggle('activo', b.dataset.filtro === filtroEstado));
  const lista = reservasCache.filter((r) => filtroEstado === 'todas' || r.estado === filtroEstado);
  $('listaAdminReservas').innerHTML = lista.length
    ? lista.map((r) => tarjetaReserva(r, true)).join('')
    : '<div class="vacio">No hay reservas en esta categoría</div>';
}

// ---------- Crear reserva ----------
function limpiarFormReserva() {
  $('formReserva').reset();
  $('resFecha').value = '';
  $('resMesa').selectedIndex = 0;
  $('resPersonas').value = 2;
  $('resMonto').value = 50;
  $('resMetodo').selectedIndex = 0;
}
$('formReserva').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  await api('/reservas', 'POST', {
    mesa_id: Number($('resMesa').value),
    fecha_hora: new Date($('resFecha').value).toISOString(),
    personas: Number($('resPersonas').value),
    metodo_pago: $('resMetodo').value,
    monto: Number($('resMonto').value),
  });
  limpiarFormReserva();
  mostrar('¡Reserva creada!');
  await cargarReservas();
}));

// ---------- Editar reserva (ventana) ----------
function abrirEditarReserva(id) {
  const r = reservasCache.find((x) => String(x.id) === String(id));
  if (!r) return;
  editandoReservaId = r.id;
  $('formEditar').reset();
  $('eNum').textContent = '#' + r.id;
  $('eMesa').value = r.mesa_id;
  $('eFecha').min = minFechaAhora();
  $('eFecha').value = aLocal(r.fecha_hora);
  $('ePersonas').value = r.personas;
  abrirModal('modalReserva');
}
$('formEditar').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  await api('/reservas/' + editandoReservaId, 'PUT', {
    mesa_id: Number($('eMesa').value),
    fecha_hora: new Date($('eFecha').value).toISOString(),
    personas: Number($('ePersonas').value),
  });
  cerrarModales();
  mostrar('Reserva actualizada');
  await cargarReservas();
}));

// ===================== Reseñas =====================
function setRating(n) {
  ratingActual = n;
  document.querySelectorAll('#estrellas button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) <= n));
}
$('estrellas').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (b) setRating(Number(b.dataset.v));
});
$('chipsTags').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tag]');
  if (b) b.classList.toggle('on');
});

function abrirResena(reservaId, resenaId) {
  $('formResena').reset();
  document.querySelectorAll('#chipsTags .chipbtn').forEach((c) => c.classList.remove('on'));
  const r = reservasCache.find((x) => String(x.id) === String(reservaId));
  ctxResena = { reserva_id: Number(reservaId), resenaId: resenaId || null };
  const mesa = r && r.mesas ? `Mesa ${r.mesas.numero} · ${fmtFecha(r.fecha_hora)}` : '';
  $('rSub').textContent = `Reserva #${reservaId} · ${mesa}`;
  if (resenaId && r && r.resena) {
    $('rTitulo').textContent = 'Editar reseña';
    $('bloqueTags').classList.add('hidden');
    $('rLabelComentario').textContent = 'Agregar otro comentario (opcional)';
    setRating(r.resena.calificacion);
  } else {
    $('rTitulo').textContent = 'Deja tu reseña';
    $('bloqueTags').classList.remove('hidden');
    $('rLabelComentario').textContent = 'Comentario';
    setRating(0);
  }
  abrirModal('modalResena');
}
$('formResena').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  if (!ratingActual) throw new Error('Elige una calificación de 1 a 5 estrellas');
  const comentario = $('rComentario').value.trim();
  if (ctxResena.resenaId) {
    await api('/resenas/' + ctxResena.resenaId, 'PUT', { calificacion: ratingActual, comentario });
    mostrar('Reseña actualizada');
  } else {
    const etiquetas = [...document.querySelectorAll('#chipsTags .on')].map((c) => c.dataset.tag);
    await api('/resenas', 'POST', { reserva_id: ctxResena.reserva_id, calificacion: ratingActual, comentario, etiquetas });
    mostrar('¡Gracias por tu reseña!');
  }
  cerrarModales();
  await cargarReservas();
}));

async function cargarResenasAdmin() {
  const lista = await api('/resenas');
  const prom = lista.length ? (lista.reduce((s, r) => s + r.calificacion, 0) / lista.length) : 0;
  const cinco = lista.filter((r) => r.calificacion === 5).length;
  const bajas = lista.filter((r) => r.calificacion <= 2).length;
  $('statsResenas').innerHTML = `
    <div class="stat c"><div class="n">${lista.length}</div><div class="t">Reseñas</div></div>
    <div class="stat y"><div class="n">${prom ? prom.toFixed(1) : '—'}</div><div class="t">Promedio</div></div>
    <div class="stat g"><div class="n">${cinco}</div><div class="t">De 5 estrellas</div></div>
    <div class="stat p"><div class="n">${bajas}</div><div class="t">Bajas (1-2)</div></div>`;
  $('listaAdminResenas').innerHTML = lista.length ? lista.map((r) => `
    <article class="item resena">
      <div class="item-head"><span class="stars">${estrellas(r.calificacion)}</span><span class="badge confirmada">Reserva #${r.reserva_id}</span></div>
      <h3>${esc(r.usuario_nombre)}</h3>
      <p class="meta">${esc(r.usuario_email)}${r.mesa_numero ? ' · Mesa ' + r.mesa_numero : ''}${r.fecha_hora ? ' · ' + fmtFecha(r.fecha_hora) : ''}</p>
      <div>${(r.etiquetas || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      ${(r.comentarios || []).map((c) => `<p class="coment">“${esc(c.texto)}”</p>`).join('') || '<p class="meta">Sin comentarios</p>'}
      <div class="item-acts"><button class="btn mini danger" type="button" data-act="borrar-resena-admin" data-id="${r.id}">Eliminar</button></div>
    </article>`).join('') : '<div class="vacio">Todavía no hay reseñas</div>';
}

// ===================== Perfil =====================
async function cargarPerfil() {
  const { usuario, perfil } = await api('/perfil');
  $('pNombre').value = usuario.nombre;
  $('pEmail').value = usuario.email;
  const pref = (perfil && perfil.preferencias) || {};
  $('pAlergias').value = (pref.alergias || []).join(', ');
  $('pMesaFav').value = pref.mesa_favorita || '';
  $('pZona').value = pref.zona || 'interior';
  const notifs = ((perfil && perfil.notificaciones) || []).slice().reverse();
  $('listaNotif').innerHTML = notifs.length
    ? notifs.map((n) => `<li><b>${esc(n.tipo)}</b>${esc(n.mensaje)}<small>${new Date(n.fecha).toLocaleString('es-MX')}</small></li>`).join('')
    : '<li>Sin notificaciones</li>';
}
$('formPerfil').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  const nombre = $('pNombre').value.trim();
  if (!nombre) throw new Error('El nombre no puede estar vacío');
  await api('/perfil', 'PUT', {
    nombre,
    alergias: $('pAlergias').value.split(',').map((s) => s.trim()).filter(Boolean),
    mesa_favorita: $('pMesaFav').value ? Number($('pMesaFav').value) : null,
    zona: $('pZona').value,
  });
  miUsuario.nombre = nombre;
  $('quien').textContent = `${nombre} · ${miUsuario.rol}`;
  mostrar('Perfil actualizado');
  await cargarPerfil();
}));
$('btnEliminarCuenta').addEventListener('click', accion(async () => {
  if (!confirm('Esto elimina tu cuenta, tus reservas y tus reseñas. ¿Continuar?')) return;
  await api('/perfil', 'DELETE');
  await supa.auth.signOut();
  mostrarAuth();
  mostrar('Cuenta eliminada');
}));

// ===================== Admin: mesas =====================
$('formMesa').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  await api('/mesas', 'POST', { numero: Number($('mNumero').value), capacidad: Number($('mCapacidad').value), zona: $('mZona').value });
  $('formMesa').reset();
  mostrar('Mesa agregada');
  await cargarMesas();
}));

// ===================== Modales =====================
function abrirModal(id) { $(id).classList.add('open'); $(id).setAttribute('aria-hidden', 'false'); }
function cerrarModales() {
  document.querySelectorAll('.modal').forEach((m) => { m.classList.remove('open'); m.setAttribute('aria-hidden', 'true'); });
  $('formEditar').reset(); $('formResena').reset();
  editandoReservaId = null; ctxResena = null; setRating(0);
  document.querySelectorAll('#chipsTags .chipbtn').forEach((c) => c.classList.remove('on'));
}
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) cerrarModales(); }));
document.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', cerrarModales));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarModales(); });

// ===================== Acciones de botones (delegación) =====================
const acciones = {
  'filtro': (b) => { filtroEstado = b.dataset.filtro; renderAdminReservas(); },
  'editar-reserva': (b) => abrirEditarReserva(b.dataset.id),
  'estado': async (b) => {
    const estado = b.dataset.estado;
    if (estado === 'cancelada' && !confirm('¿Cancelar esta reserva?')) return;
    await api('/reservas/' + b.dataset.id, 'PUT', { estado });
    mostrar(estado === 'confirmada' ? 'Reserva confirmada' : 'Reserva cancelada');
    await cargarReservas();
  },
  'borrar-reserva': async (b) => {
    if (!confirm('¿Eliminar la reserva? También se borrará su reseña.')) return;
    await api('/reservas/' + b.dataset.id, 'DELETE');
    mostrar('Reserva eliminada');
    await cargarReservas();
  },
  'nueva-resena': (b) => abrirResena(b.dataset.reserva, null),
  'editar-resena': (b) => abrirResena(b.dataset.reserva, b.dataset.id),
  'borrar-resena': async (b) => {
    if (!confirm('¿Quitar tu reseña?')) return;
    await api('/resenas/' + b.dataset.id, 'DELETE');
    mostrar('Reseña eliminada');
    await cargarReservas();
  },
  'borrar-resena-admin': async (b) => {
    if (!confirm('¿Eliminar esta reseña?')) return;
    await api('/resenas/' + b.dataset.id, 'DELETE');
    mostrar('Reseña eliminada');
    await cargarResenasAdmin();
  },
  'editar-mesa': async (b) => {
    const m = mesasCache.find((x) => String(x.id) === String(b.dataset.id));
    const capacidad = prompt('Nueva capacidad de la mesa ' + m.numero + ':', m.capacidad);
    if (!capacidad) return;
    await api('/mesas/' + m.id, 'PUT', { numero: m.numero, capacidad: Number(capacidad), zona: m.zona });
    mostrar('Mesa actualizada');
    await cargarMesas();
  },
  'borrar-mesa': async (b) => {
    if (!confirm('¿Eliminar esta mesa?')) return;
    await api('/mesas/' + b.dataset.id, 'DELETE');
    mostrar('Mesa eliminada');
    await cargarMesas();
  },
};
document.body.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !acciones[b.dataset.act]) return;
  accion(acciones[b.dataset.act])(b);
});
