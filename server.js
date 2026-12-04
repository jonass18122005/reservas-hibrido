require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const admin = require('firebase-admin');

// ---------- Validación de variables de entorno ----------
const requeridas = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_KEY',
  'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY'];
const faltan = requeridas.filter((k) => !process.env[k]);
if (faltan.length) {
  console.error('Faltan variables de entorno:', faltan.join(', '));
  process.exit(1);
}

// ---------- Conexión a Supabase (PostgreSQL) ----------
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ---------- Conexión a Firebase Firestore ----------
admin.initializeApp({
  credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
  }),
});
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

const app = express();
app.use(cors());
app.use(express.json());

// ---------- Utilidades ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
const h = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error(e);
    res.status(500).json({ error: e.message || 'Error interno' });
  });

async function notificar(usuarioId, tipo, mensaje) {
  await db.collection('perfiles_usuario').doc(usuarioId).set(
    { notificaciones: FieldValue.arrayUnion({ tipo, mensaje, fecha: new Date().toISOString(), leida: false }) },
    { merge: true }
  );
}

// ---------- Autenticación y roles ----------
async function auth(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'No autenticado' });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: 'Token inválido' });
    const { data: u } = await supabase.from('usuarios').select('*').eq('id', data.user.id).single();
    if (!u) return res.status(403).json({ error: 'Usuario sin perfil en la base relacional' });
    req.user = u;
    next();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
const soloAdmin = (req, res, next) =>
  req.user.rol === 'admin' ? next() : res.status(403).json({ error: 'Solo administradores' });

// ---------- Config pública para el frontend (solo clave anon) ----------
app.get('/api/config', (req, res) =>
  res.json({ supabaseUrl: process.env.SUPABASE_URL, supabaseAnonKey: process.env.SUPABASE_ANON_KEY })
);

// =====================================================================
//  USUARIOS / PERFIL  (SQL: usuarios | NoSQL: perfiles_usuario)
//  Llave de correlación: usuario_id (UUID de Supabase Auth)
// =====================================================================

// CREATE: registra en Supabase Auth + tabla usuarios (SQL) + documento en Firestore
app.post('/api/registro', h(async (req, res) => {
  const nombre = String(req.body.nombre || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!nombre || !email || password.length < 6)
    return res.status(400).json({ error: 'Nombre, correo y contraseña (mín. 6 caracteres) son obligatorios' });
  if (nombre.length > 60) return res.status(400).json({ error: 'El nombre es demasiado largo' });
  if (!EMAIL_RE.test(email))
    return res.status(400).json({ error: 'Correo no válido. Debe verse así: nombre@correo.com' });

  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) return res.status(400).json({ error: error.message });
  const id = data.user.id;

  const { error: e2 } = await supabase.from('usuarios').insert({ id, nombre, email, rol: 'cliente' });
  if (e2) {
    await supabase.auth.admin.deleteUser(id);
    return res.status(400).json({ error: e2.message });
  }

  await db.collection('perfiles_usuario').doc(id).set({
    usuario_id: id,
    preferencias: { alergias: [], mesa_favorita: null, zona: 'interior' },
    notificaciones: [{ tipo: 'bienvenida', mensaje: `¡Bienvenido, ${nombre}!`, fecha: new Date().toISOString(), leida: false }],
    creado_en: FieldValue.serverTimestamp(),
  });
  res.status(201).json({ ok: true, usuario_id: id });
}));

// READ: combina SQL + NoSQL
app.get('/api/perfil', auth, h(async (req, res) => {
  const snap = await db.collection('perfiles_usuario').doc(req.user.id).get();
  res.json({ usuario: req.user, perfil: snap.exists ? snap.data() : null });
}));

// UPDATE: nombre en SQL, preferencias en NoSQL
app.put('/api/perfil', auth, h(async (req, res) => {
  const { nombre, alergias, mesa_favorita, zona } = req.body;
  if (nombre) {
    const { error } = await supabase.from('usuarios').update({ nombre }).eq('id', req.user.id);
    if (error) return res.status(400).json({ error: error.message });
  }
  await db.collection('perfiles_usuario').doc(req.user.id).set({
    preferencias: {
      alergias: Array.isArray(alergias) ? alergias : [],
      mesa_favorita: mesa_favorita || null,
      zona: zona || 'interior',
    },
  }, { merge: true });
  await notificar(req.user.id, 'perfil', 'Actualizaste tu perfil');
  res.json({ ok: true });
}));

// DELETE: elimina en ambas bases (y en Auth)
app.delete('/api/perfil', auth, h(async (req, res) => {
  const id = req.user.id;
  const resenas = await db.collection('resenas').where('usuario_id', '==', id).get();
  const batch = db.batch();
  resenas.forEach((d) => batch.delete(d.ref));
  batch.delete(db.collection('perfiles_usuario').doc(id));
  await batch.commit();
  await supabase.from('usuarios').delete().eq('id', id); // cascada: reservas y pagos
  await supabase.auth.admin.deleteUser(id);
  res.json({ ok: true });
}));

// =====================================================================
//  MESAS (solo admin escribe)
// =====================================================================
app.get('/api/mesas', auth, h(async (req, res) => {
  const { data, error } = await supabase.from('mesas').select('*').order('numero');
  if (error) return res.status(400).json({ error: error.message });
  res.json(data);
}));
app.post('/api/mesas', auth, soloAdmin, h(async (req, res) => {
  const { numero, capacidad, zona } = req.body;
  const { data, error } = await supabase.from('mesas').insert({ numero, capacidad, zona: zona || 'interior' }).select().single();
  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json(data);
}));
app.put('/api/mesas/:id', auth, soloAdmin, h(async (req, res) => {
  const { numero, capacidad, zona } = req.body;
  const { data, error } = await supabase.from('mesas').update({ numero, capacidad, zona }).eq('id', req.params.id).select().single();
  if (error) return res.status(400).json({ error: error.message });
  res.json(data);
}));
app.delete('/api/mesas/:id', auth, soloAdmin, h(async (req, res) => {
  const { error } = await supabase.from('mesas').delete().eq('id', req.params.id);
  if (error) return res.status(400).json({ error: 'No se puede eliminar: la mesa tiene reservas asociadas' });
  res.json({ ok: true });
}));

// =====================================================================
//  RESERVAS  (SQL: reservas + pagos | NoSQL: notificaciones + resenas)
// =====================================================================
async function reservaPermitida(req, id) {
  const { data } = await supabase.from('reservas').select('*').eq('id', id).single();
  if (!data) return null;
  if (req.user.rol !== 'admin' && data.usuario_id !== req.user.id) return null;
  return data;
}

// READ: reservas (SQL con joins) + reseña de cada una (Firestore)
app.get('/api/reservas', auth, h(async (req, res) => {
  let q = supabase.from('reservas')
    .select('*, mesas(numero,capacidad,zona), usuarios(nombre,email), pagos(id,monto,metodo,estado)')
    .order('fecha_hora', { ascending: true });
  if (req.user.rol !== 'admin') q = q.eq('usuario_id', req.user.id);
  const { data, error } = await q;
  if (error) return res.status(400).json({ error: error.message });

  let rq = db.collection('resenas');
  if (req.user.rol !== 'admin') rq = rq.where('usuario_id', '==', req.user.id);
  const rs = await rq.get();
  const porReserva = {};
  rs.forEach((d) => { porReserva[d.data().reserva_id] = { id: d.id, ...d.data(), creado_en: undefined }; });

  res.json(data.map((r) => ({ ...r, resena: porReserva[r.id] || null })));
}));

// CREATE: reserva + pago (SQL) y notificación (NoSQL)
app.post('/api/reservas', auth, h(async (req, res) => {
  const { mesa_id, fecha_hora, personas, metodo_pago, monto } = req.body;
  if (!mesa_id || !fecha_hora || !personas) return res.status(400).json({ error: 'Faltan datos' });
  if (new Date(fecha_hora) < new Date()) return res.status(400).json({ error: 'La fecha debe ser futura' });

  const { data: mesa } = await supabase.from('mesas').select('*').eq('id', mesa_id).single();
  if (!mesa) return res.status(404).json({ error: 'Mesa no existe' });
  if (mesa.capacidad < personas) return res.status(400).json({ error: `La mesa solo admite ${mesa.capacidad} personas` });

  const { data: choque } = await supabase.from('reservas').select('id')
    .eq('mesa_id', mesa_id).eq('fecha_hora', fecha_hora).neq('estado', 'cancelada');
  if (choque && choque.length) return res.status(409).json({ error: 'Esa mesa ya está reservada en ese horario' });

  const { data: reserva, error } = await supabase.from('reservas')
    .insert({ usuario_id: req.user.id, mesa_id, fecha_hora, personas }).select().single();
  if (error) return res.status(400).json({ error: error.message });

  const { error: e2 } = await supabase.from('pagos')
    .insert({ reserva_id: reserva.id, monto: monto || 50, metodo: metodo_pago || 'tarjeta' });
  if (e2) {
    await supabase.from('reservas').delete().eq('id', reserva.id);
    return res.status(400).json({ error: e2.message });
  }
  await notificar(req.user.id, 'reserva', `Reserva #${reserva.id} creada para la mesa ${mesa.numero}`);
  res.status(201).json(reserva);
}));

// UPDATE: reserva (SQL) + notificación (NoSQL)
app.put('/api/reservas/:id', auth, h(async (req, res) => {
  const actual = await reservaPermitida(req, req.params.id);
  if (!actual) return res.status(404).json({ error: 'Reserva no encontrada' });

  const { mesa_id, fecha_hora, personas, estado } = req.body;
  const cambios = {};
  if (mesa_id) cambios.mesa_id = mesa_id;
  if (fecha_hora) cambios.fecha_hora = fecha_hora;
  if (personas) cambios.personas = personas;
  if (estado) {
    if (req.user.rol !== 'admin' && estado !== 'cancelada')
      return res.status(403).json({ error: 'Solo un administrador puede confirmar reservas' });
    cambios.estado = estado;
  }
  const { data, error } = await supabase.from('reservas').update(cambios).eq('id', req.params.id).select().single();
  if (error) return res.status(400).json({ error: error.message });

  await notificar(actual.usuario_id, 'reserva', `Reserva #${actual.id} actualizada${estado ? ` (${estado})` : ''}`);
  res.json(data);
}));

// DELETE: reserva y pagos (SQL, cascada) + reseñas asociadas (NoSQL)
app.delete('/api/reservas/:id', auth, h(async (req, res) => {
  const actual = await reservaPermitida(req, req.params.id);
  if (!actual) return res.status(404).json({ error: 'Reserva no encontrada' });

  const { error } = await supabase.from('reservas').delete().eq('id', req.params.id);
  if (error) return res.status(400).json({ error: error.message });

  const rs = await db.collection('resenas').where('reserva_id', '==', actual.id).get();
  const batch = db.batch();
  rs.forEach((d) => batch.delete(d.ref));
  await batch.commit();

  await notificar(actual.usuario_id, 'reserva', `Reserva #${actual.id} eliminada`);
  res.json({ ok: true });
}));

// =====================================================================
//  RESEÑAS (NoSQL, documentos anidados) ligadas por usuario_id y reserva_id
// =====================================================================
// Admin: todas las reseñas (Firestore) con datos del cliente y la reserva (SQL)
app.get('/api/resenas', auth, soloAdmin, h(async (req, res) => {
  const snap = await db.collection('resenas').get();
  const lista = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const uids = [...new Set(lista.map((r) => r.usuario_id))];
  const rids = [...new Set(lista.map((r) => r.reserva_id))];
  const { data: us } = uids.length ? await supabase.from('usuarios').select('id,nombre,email').in('id', uids) : { data: [] };
  const { data: rs } = rids.length ? await supabase.from('reservas').select('id,fecha_hora,mesas(numero)').in('id', rids) : { data: [] };
  const mu = Object.fromEntries((us || []).map((u) => [u.id, u]));
  const mr = Object.fromEntries((rs || []).map((r) => [r.id, r]));
  const salida = lista.map((r) => ({
    id: r.id,
    usuario_id: r.usuario_id,
    usuario_nombre: mu[r.usuario_id] ? mu[r.usuario_id].nombre : 'Usuario eliminado',
    usuario_email: mu[r.usuario_id] ? mu[r.usuario_id].email : '',
    reserva_id: r.reserva_id,
    mesa_numero: mr[r.reserva_id] && mr[r.reserva_id].mesas ? mr[r.reserva_id].mesas.numero : null,
    fecha_hora: mr[r.reserva_id] ? mr[r.reserva_id].fecha_hora : null,
    calificacion: r.calificacion,
    etiquetas: r.etiquetas || [],
    comentarios: r.comentarios || [],
    _t: r.creado_en && r.creado_en.toMillis ? r.creado_en.toMillis() : 0,
  })).sort((a, b) => b._t - a._t).map(({ _t, ...x }) => x);
  res.json(salida);
}));

app.post('/api/resenas', auth, h(async (req, res) => {
  const { reserva_id, calificacion, comentario, etiquetas } = req.body;
  const r = await reservaPermitida(req, reserva_id);
  if (!r || r.usuario_id !== req.user.id) return res.status(404).json({ error: 'Reserva no encontrada' });
  const nota = Number(calificacion);
  if (!(nota >= 1 && nota <= 5)) return res.status(400).json({ error: 'Calificación de 1 a 5' });

  const previa = await db.collection('resenas').where('reserva_id', '==', r.id).limit(1).get();
  if (!previa.empty) return res.status(409).json({ error: 'Esta reserva ya tiene reseña' });

  const ref = await db.collection('resenas').add({
    usuario_id: req.user.id,
    reserva_id: r.id,
    calificacion: nota,
    etiquetas: Array.isArray(etiquetas) ? etiquetas : [],
    comentarios: comentario ? [{ texto: comentario, fecha: new Date().toISOString() }] : [],
    creado_en: FieldValue.serverTimestamp(),
  });
  res.status(201).json({ id: ref.id });
}));

app.put('/api/resenas/:id', auth, h(async (req, res) => {
  const ref = db.collection('resenas').doc(req.params.id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().usuario_id !== req.user.id) return res.status(404).json({ error: 'Reseña no encontrada' });
  const { calificacion, comentario } = req.body;
  const cambios = {};
  if (calificacion) cambios.calificacion = Number(calificacion);
  if (comentario) cambios.comentarios = FieldValue.arrayUnion({ texto: comentario, fecha: new Date().toISOString() });
  await ref.update(cambios);
  res.json({ ok: true });
}));

app.delete('/api/resenas/:id', auth, h(async (req, res) => {
  const ref = db.collection('resenas').doc(req.params.id);
  const snap = await ref.get();
  if (!snap.exists || (snap.data().usuario_id !== req.user.id && req.user.rol !== 'admin'))
    return res.status(404).json({ error: 'Reseña no encontrada' });
  await ref.delete();
  res.json({ ok: true });
}));

// ---------- Frontend estático ----------
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor en http://localhost:${PORT}`));
