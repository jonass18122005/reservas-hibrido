// ===================== Estado y utilidades =====================
let supa = null;
let miUsuario = null;
let editandoId = null;
let mesasCache = [];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function mostrar(texto, error = false) {
  const m = $('msg');
  m.textContent = texto;
  m.className = 'msg' + (error ? ' error' : '');
  setTimeout(() => m.classList.add('hidden'), 4000);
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

// ===================== Inicio =====================
(async function init() {
  const cfg = await (await fetch('/api/config')).json();
  supa = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  const { data } = await supa.auth.getSession();
  if (data.session) await entrar(); else mostrarAuth();
})();

function mostrarAuth() {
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
  $('quien').textContent = `${usuario.nombre} (${usuario.rol})`;
  $('tabAdmin').classList.toggle('hidden', usuario.rol !== 'admin');
  await cargarMesas();
  await cargarReservas();
}

// ===================== Autenticación =====================
document.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-auth]').forEach((x) => x.classList.toggle('activo', x === b));
  $('formLogin').classList.toggle('hidden', b.dataset.auth !== 'login');
  $('formRegistro').classList.toggle('hidden', b.dataset.auth !== 'registro');
}));

$('formLogin').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  const { error } = await supa.auth.signInWithPassword({ email: $('lEmail').value, password: $('lPass').value });
  if (error) throw new Error('Credenciales incorrectas');
  await entrar();
}));

$('formRegistro').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  const email = $('rEmail').value, password = $('rPass').value;
  const r = await fetch('/api/registro', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nombre: $('rNombre').value, email, password }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  const { error } = await supa.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  mostrar('Cuenta creada');
  await entrar();
}));

$('btnSalir').addEventListener('click', async () => {
  await supa.auth.signOut();
  miUsuario = null;
  mostrarAuth();
});

// ===================== Navegación =====================
document.querySelectorAll('[data-vista]').forEach((b) => b.addEventListener('click', accion(async () => {
  document.querySelectorAll('[data-vista]').forEach((x) => x.classList.toggle('activo', x === b));
  ['reservas', 'perfil', 'admin'].forEach((v) => $('v-' + v).classList.toggle('hidden', v !== b.dataset.vista));
  if (b.dataset.vista === 'perfil') await cargarPerfil();
  if (b.dataset.vista === 'admin') await cargarMesas();
  if (b.dataset.vista === 'reservas') await cargarReservas();
})));

// ===================== Reservas =====================
async function cargarMesas() {
  mesasCache = await api('/mesas');
  $('resMesa').innerHTML = mesasCache
    .map((m) => `<option value="${m.id}">Mesa ${m.numero} · ${m.capacidad} pers. · ${esc(m.zona)}</option>`).join('');
  $('listaMesas').innerHTML = mesasCache.map((m) => `
    <tr><td>${m.numero}</td><td>${m.capacidad}</td><td>${esc(m.zona)}</td>
    <td>${miUsuario && miUsuario.rol === 'admin' ? `
      <button class="mini" onclick="editarMesa(${m.id})">Editar</button>
      <button class="mini peligro" onclick="borrarMesa(${m.id})">Eliminar</button>` : ''}</td></tr>`).join('');
}

function aLocal(iso) {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

async function cargarReservas() {
  const reservas = await api('/reservas');
  window._reservas = reservas;
  const esAdmin = miUsuario.rol === 'admin';
  $('listaReservas').innerHTML = reservas.length ? reservas.map((r) => {
    const pago = (r.pagos && r.pagos[0]) ? `$${r.pagos[0].monto} (${esc(r.pagos[0].metodo)})` : '-';
    const resena = r.resena
      ? `${'★'.repeat(r.resena.calificacion)}${'☆'.repeat(5 - r.resena.calificacion)}<br><small>${(r.resena.comentarios || []).map((c) => esc(c.texto)).join(' · ')}</small>
         <br><button class="mini sec" onclick="editarResena('${r.resena.id}')">+ Comentario</button>
         <button class="mini peligro" onclick="borrarResena('${r.resena.id}')">Quitar</button>`
      : (r.usuario_id === miUsuario.id ? `<button class="mini" onclick="crearResena(${r.id})">Reseñar</button>` : '-');
    return `<tr>
      <td>${r.id}</td><td>${esc(r.usuarios ? r.usuarios.nombre : '')}</td>
      <td>Mesa ${r.mesas ? r.mesas.numero : r.mesa_id}</td>
      <td>${new Date(r.fecha_hora).toLocaleString()}</td><td>${r.personas}</td>
      <td><span class="badge ${r.estado}">${r.estado}</span></td><td>${pago}</td><td>${resena}</td>
      <td>
        <button class="mini" onclick="editarReserva(${r.id})">Editar</button>
        ${esAdmin ? `<button class="mini sec" onclick="cambiarEstado(${r.id},'confirmada')">Confirmar</button>` : ''}
        ${r.estado !== 'cancelada' ? `<button class="mini sec" onclick="cambiarEstado(${r.id},'cancelada')">Cancelar</button>` : ''}
        <button class="mini peligro" onclick="borrarReserva(${r.id})">Eliminar</button>
      </td></tr>`;
  }).join('') : '<tr><td colspan="9">Sin reservas</td></tr>';
}

$('formReserva').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  const cuerpo = {
    mesa_id: Number($('resMesa').value),
    fecha_hora: new Date($('resFecha').value).toISOString(),
    personas: Number($('resPersonas').value),
  };
  if (editandoId) {
    await api('/reservas/' + editandoId, 'PUT', cuerpo);
    mostrar('Reserva actualizada (SQL + notificación en Firestore)');
    terminarEdicion();
  } else {
    cuerpo.metodo_pago = $('resMetodo').value;
    cuerpo.monto = Number($('resMonto').value);
    await api('/reservas', 'POST', cuerpo);
    mostrar('Reserva creada (SQL + notificación en Firestore)');
    $('formReserva').reset();
    $('resPersonas').value = 2; $('resMonto').value = 50;
  }
  await cargarReservas();
}));

window.editarReserva = (id) => {
  const r = window._reservas.find((x) => x.id === id);
  editandoId = id;
  $('resMesa').value = r.mesa_id;
  $('resFecha').value = aLocal(r.fecha_hora);
  $('resPersonas').value = r.personas;
  $('tituloForm').textContent = 'Editar reserva #' + id;
  $('btnGuardarRes').textContent = 'Guardar cambios';
  $('btnCancelarEdicion').classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
};
function terminarEdicion() {
  editandoId = null;
  $('formReserva').reset();
  $('resPersonas').value = 2; $('resMonto').value = 50;
  $('tituloForm').textContent = 'Nueva reserva';
  $('btnGuardarRes').textContent = 'Reservar';
  $('btnCancelarEdicion').classList.add('hidden');
}
$('btnCancelarEdicion').addEventListener('click', terminarEdicion);

window.cambiarEstado = accion(async (id, estado) => {
  await api('/reservas/' + id, 'PUT', { estado });
  mostrar('Estado actualizado');
  await cargarReservas();
});
window.borrarReserva = accion(async (id) => {
  if (!confirm('¿Eliminar la reserva? Se borra en SQL y sus reseñas en Firestore.')) return;
  await api('/reservas/' + id, 'DELETE');
  mostrar('Reserva eliminada en ambas bases');
  await cargarReservas();
});

// ---------- Reseñas (Firestore) ----------
window.crearResena = accion(async (reserva_id) => {
  const calificacion = prompt('Calificación (1 a 5):');
  if (!calificacion) return;
  const comentario = prompt('Comentario:') || '';
  const etiquetas = (prompt('Etiquetas separadas por coma (ej: rico, rápido):') || '').split(',').map((s) => s.trim()).filter(Boolean);
  await api('/resenas', 'POST', { reserva_id, calificacion, comentario, etiquetas });
  mostrar('Reseña guardada en Firestore');
  await cargarReservas();
});
window.editarResena = accion(async (id) => {
  const comentario = prompt('Nuevo comentario (se agrega al arreglo):');
  if (!comentario) return;
  await api('/resenas/' + id, 'PUT', { comentario });
  await cargarReservas();
});
window.borrarResena = accion(async (id) => {
  if (!confirm('¿Quitar reseña?')) return;
  await api('/resenas/' + id, 'DELETE');
  await cargarReservas();
});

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
    ? notifs.map((n) => `<li><b>${esc(n.tipo)}</b>: ${esc(n.mensaje)} <small>${new Date(n.fecha).toLocaleString()}</small></li>`).join('')
    : '<li>Sin notificaciones</li>';
}

$('formPerfil').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  await api('/perfil', 'PUT', {
    nombre: $('pNombre').value,
    alergias: $('pAlergias').value.split(',').map((s) => s.trim()).filter(Boolean),
    mesa_favorita: $('pMesaFav').value ? Number($('pMesaFav').value) : null,
    zona: $('pZona').value,
  });
  miUsuario.nombre = $('pNombre').value;
  $('quien').textContent = `${miUsuario.nombre} (${miUsuario.rol})`;
  mostrar('Perfil actualizado (nombre en SQL, preferencias en Firestore)');
  await cargarPerfil();
}));

$('btnEliminarCuenta').addEventListener('click', accion(async () => {
  if (!confirm('Esto elimina tu cuenta, reservas, pagos y reseñas. ¿Continuar?')) return;
  await api('/perfil', 'DELETE');
  await supa.auth.signOut();
  mostrarAuth();
  mostrar('Cuenta eliminada en ambas bases');
}));

// ===================== Admin: mesas =====================
$('formMesa').addEventListener('submit', accion(async (e) => {
  e.preventDefault();
  await api('/mesas', 'POST', { numero: Number($('mNumero').value), capacidad: Number($('mCapacidad').value), zona: $('mZona').value });
  $('formMesa').reset();
  mostrar('Mesa agregada');
  await cargarMesas();
}));
window.editarMesa = accion(async (id) => {
  const m = mesasCache.find((x) => x.id === id);
  const capacidad = prompt('Nueva capacidad:', m.capacidad);
  if (!capacidad) return;
  await api('/mesas/' + id, 'PUT', { numero: m.numero, capacidad: Number(capacidad), zona: m.zona });
  await cargarMesas();
});
window.borrarMesa = accion(async (id) => {
  if (!confirm('¿Eliminar mesa?')) return;
  await api('/mesas/' + id, 'DELETE');
  await cargarMesas();
});
