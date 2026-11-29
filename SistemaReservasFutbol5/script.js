/* ==========================================================================
   Club De Fútbol - Sistema web de reservas de canchas de fútbol 5
   Implementación según el documento "Requerimientos - Reservas de canchas
   de fútbol 5" (modelo en cascada). HTML5 + CSS3 + JavaScript puro.
   Persistencia: localStorage (solo en este navegador y dispositivo).
   Mercado Pago y correo electrónico: SIMULADOS en esta primera versión.
   ========================================================================== */
(function () {
'use strict';

/* ===================== Constantes del documento ===================== */
const ESTADOS = {
  PEND: 'Pendiente de seña',
  CONF: 'Confirmada',
  REAL: 'Realizada',
  AUS: 'Ausente',
  CCS: 'Cancelada con saldo a favor',
  CSS: 'Cancelada sin saldo',
  LIB: 'Liberada'
};
const OCUPAN = [ESTADOS.PEND, ESTADOS.CONF, ESTADOS.REAL, ESTADOS.AUS]; // estados que ocupan el turno (RN02)
const MEDIOS = ['Efectivo', 'Transferencia', 'Mercado Pago'];
const CANALES = ['Teléfono', 'WhatsApp', 'Presencial'];
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];
const PORC_SENA = 0.5;           // RN03
const HORAS_CANCELACION = 24;    // RN04
const PBKDF2_ITER = 10000;

/* ===================== Utilidades generales ===================== */
const pad2 = n => String(n).padStart(2, '0');
const round2 = n => Math.round(n * 100) / 100;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 });
const fmtFecha = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const parseFecha = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const addDias = (s, n) => { const d = parseFecha(s); d.setDate(d.getDate() + n); return fmtFecha(d); };
const diaSemana = s => parseFecha(s).getDay();
const fmtFechaLarga = s => DIAS[diaSemana(s)] + ' ' + s.split('-').reverse().join('/');
const fmtFechaHora = iso => { const d = new Date(iso); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const toMin = h => { const p = h.split(':').map(Number); return p[0] * 60 + p[1]; };
const minToHora = m => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
const normaliza = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/* ===================== Almacenamiento (localStorage) ===================== */
const PREFIX = 'sr5.';
const COLECCIONES = ['clientes', 'personal', 'canchas', 'tarifas', 'reservas', 'pagos', 'turnosFijos', 'bloqueos', 'correos'];
let DB = {};
let almacenamientoOk = true;
const memoria = {};

function leer(k) {
  let raw = null;
  try { raw = window.localStorage.getItem(PREFIX + k); } catch (e) { almacenamientoOk = false; return memoria[k]; }
  if (raw === null) return undefined;
  try { return JSON.parse(raw); } catch (e) {
    try { window.localStorage.setItem(PREFIX + 'respaldo.' + k, raw); } catch (e2) { /* sin espacio */ }
    return undefined;
  }
}
function escribir(k, v) {
  memoria[k] = v;
  try { window.localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch (e) { almacenamientoOk = false; }
}
function cargarDB() {
  COLECCIONES.forEach(c => { DB[c] = leer(c) || []; });
  DB.config = leer('config') || null;
  DB.meta = leer('meta') || null;
}
function guardar() {
  const nombres = arguments.length ? Array.prototype.slice.call(arguments) : COLECCIONES.concat(['config', 'meta']);
  nombres.forEach(n => escribir(n, DB[n]));
}
function nextId(nombre) {
  DB.meta.seq[nombre] = (DB.meta.seq[nombre] || 0) + 1;
  guardar('meta');
  return DB.meta.seq[nombre];
}

/* ===================== Contraseñas: PBKDF2-HMAC-SHA256 en JS puro ===================== */
// Se implementa en JavaScript puro para que funcione igual al abrir index.html con doble clic.
const SHA_K = [], SHA_H0 = [];
(function () {
  let n = 2, c = 0;
  while (c < 64) {
    let primo = true;
    for (let i = 2; i * i <= n; i++) { if (n % i === 0) { primo = false; break; } }
    if (primo) {
      SHA_K.push(Math.floor((Math.cbrt(n) % 1) * 4294967296) >>> 0);
      if (c < 8) SHA_H0.push(Math.floor((Math.sqrt(n) % 1) * 4294967296) >>> 0);
      c++;
    }
    n++;
  }
})();
function sha256(msg) {
  const l = msg.length, tam = ((l + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(tam); buf.set(msg); buf[l] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(tam - 8, Math.floor(l * 8 / 4294967296)); dv.setUint32(tam - 4, (l * 8) >>> 0);
  const h = SHA_H0.slice(), w = new Uint32Array(64);
  for (let off = 0; off < tam; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, h[i]);
  return out;
}
function concat(a, b) { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; }
function hmac(key, msg) {
  if (key.length > 64) key = sha256(key);
  const k = new Uint8Array(64); k.set(key);
  const ip = new Uint8Array(64), op = new Uint8Array(64);
  for (let i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; }
  return sha256(concat(op, sha256(concat(ip, msg))));
}
function pbkdf2(pw, salt, iter) {
  let u = hmac(pw, concat(salt, new Uint8Array([0, 0, 0, 1])));
  const t = u.slice();
  for (let i = 1; i < iter; i++) { u = hmac(pw, u); for (let j = 0; j < 32; j++) t[j] ^= u[j]; }
  return t;
}
const aHex = u8 => Array.prototype.map.call(u8, b => pad2(b.toString(16))).join('');
const deHex = s => new Uint8Array(s.match(/.{2}/g).map(x => parseInt(x, 16)));
function hashClave(clave) {
  const salt = new Uint8Array(16);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(salt);
  else for (let i = 0; i < 16; i++) salt[i] = Math.floor(Math.random() * 256);
  const hash = pbkdf2(new TextEncoder().encode(clave), salt, PBKDF2_ITER);
  return 'pbkdf2-sha256$' + PBKDF2_ITER + '$' + aHex(salt) + '$' + aHex(hash);
}
function verificaClave(clave, guardada) {
  const p = String(guardada || '').split('$');
  if (p.length !== 4 || p[0] !== 'pbkdf2-sha256') return false;
  const h = aHex(pbkdf2(new TextEncoder().encode(clave), deHex(p[2]), parseInt(p[1], 10)));
  let dif = h.length ^ p[3].length;
  for (let i = 0; i < h.length; i++) dif |= h.charCodeAt(i) ^ (p[3].charCodeAt(i) || 0);
  return dif === 0;
}

/* ===================== Configuración y tiempo ===================== */
function C() {
  const c = DB.config;
  const open = toMin(c.horaApertura);
  let close = toMin(c.horaCierre); if (close <= open) close += 1440;
  return { open, close, dur: c.duracionMin, noct: c.horaNocturna || null, plazo: c.plazoSenaMin || null };
}
function horasDelDia() { const k = C(), r = []; for (let m = k.open; m + k.dur <= k.close; m += k.dur) r.push(minToHora(m % 1440)); return r; }
function opMin(hora) { let m = toMin(hora); if (m < C().open) m += 1440; return m; }
function inicioDe(fecha, hora) { const d = parseFecha(fecha); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, opMin(hora), 0, 0); }
function finDe(fecha, hora) { return new Date(inicioDe(fecha, hora).getTime() + C().dur * 60000); }
function horaFin(hora) { return minToHora((toMin(hora) + C().dur) % 1440); }
// "Hoy" operativo: las horas posteriores a medianoche pertenecen a la jornada del día anterior.
function jornadaHoy() {
  const n = new Date(), desborde = Math.max(0, C().close - 1440);
  if (n.getHours() * 60 + n.getMinutes() < desborde) { n.setDate(n.getDate() - 1); }
  return fmtFecha(n);
}
function franjaDe(hora) {
  const k = C();
  if (!k.noct) return 'diurna';
  return opMin(hora) >= opMin(k.noct) ? 'nocturna' : 'diurna';
}

/* ===================== Búsquedas ===================== */
const clienteDe = id => DB.clientes.find(c => c.id_cliente === id);
const personalDe = id => DB.personal.find(p => p.id_personal === id);
const canchaDe = id => DB.canchas.find(c => c.id_cancha === id);
const reservaDe = id => DB.reservas.find(r => r.id_reserva === id);
const canchasActivas = () => DB.canchas.filter(c => c.activa);
const pagosDe = id => DB.pagos.filter(p => p.id_reserva === id);
const senaDe = precio => round2(precio * PORC_SENA);
const senaPagada = r => round2(pagosDe(r.id_reserva).filter(p => p.tipo === 'seña').reduce((a, p) => a + p.monto + (p.saldo_aplicado || 0), 0));

/* ===================== Sesión y permisos (RF08, RNF04) ===================== */
let sesion = null; // { rol: 'cliente'|'empleado'|'administrador', id }
function usuarioActual() {
  if (!sesion) return null;
  return sesion.rol === 'cliente' ? clienteDe(sesion.id) : personalDe(sesion.id);
}
const esPersonal = () => !!sesion && (sesion.rol === 'empleado' || sesion.rol === 'administrador');
function exigir() {
  const roles = Array.prototype.slice.call(arguments);
  if (!sesion || roles.indexOf(sesion.rol) < 0) throw new Error('No tenés permiso para realizar esta acción.');
}
function guardarSesion() { try { if (sesion) sessionStorage.setItem(PREFIX + 'sesion', JSON.stringify(sesion)); else sessionStorage.removeItem(PREFIX + 'sesion'); } catch (e) { /* sin sessionStorage */ } }
function restaurarSesion() {
  try {
    const s = JSON.parse(sessionStorage.getItem(PREFIX + 'sesion') || 'null');
    if (s && (s.rol === 'cliente' ? clienteDe(s.id) : personalDe(s.id)) && (s.rol === 'cliente' || personalDe(s.id).rol === s.rol)) sesion = s;
  } catch (e) { sesion = null; }
}

function registrarCliente(d) {
  const nombre = (d.nombre || '').trim(), tel = (d.telefono || '').trim(), correo = (d.correo || '').trim().toLowerCase(), clave = d.clave || '';
  if (!nombre || !tel || !correo || !clave) return { ok: false, error: 'Completá todos los campos.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return { ok: false, error: 'El correo electrónico no es válido.' };
  if (!/^[0-9+()\-\s]{6,}$/.test(tel)) return { ok: false, error: 'El teléfono no es válido (solo números, espacios, + - ( ) ).' };
  if (clave.length < 8) return { ok: false, error: 'La contraseña debe tener al menos 8 caracteres.' };
  if (clave !== d.clave2) return { ok: false, error: 'Las contraseñas no coinciden.' };
  if (DB.clientes.some(c => c.correo.toLowerCase() === correo)) return { ok: false, error: 'Ya existe una cuenta con ese correo electrónico.' };
  const c = { id_cliente: nextId('clientes'), nombre, telefono: tel, correo, contrasena: hashClave(clave), saldo_a_favor: 0 };
  DB.clientes.push(c); guardar('clientes');
  return { ok: true, cliente: c };
}
function iniciarSesion(ident, clave) {
  const id = (ident || '').trim().toLowerCase();
  if (!id || !clave) return { ok: false, error: 'Ingresá tu usuario o correo y la contraseña.' };
  const per = DB.personal.find(p => p.usuario.toLowerCase() === id);
  if (per) { if (verificaClave(clave, per.contrasena)) { sesion = { rol: per.rol, id: per.id_personal }; guardarSesion(); return { ok: true }; } return { ok: false, error: 'Usuario o contraseña incorrectos.' }; }
  const cli = DB.clientes.find(c => c.correo.toLowerCase() === id);
  if (cli && verificaClave(clave, cli.contrasena)) { sesion = { rol: 'cliente', id: cli.id_cliente }; guardarSesion(); return { ok: true }; }
  return { ok: false, error: 'Usuario o contraseña incorrectos.' };
}
function cerrarSesion() { sesion = null; guardarSesion(); }

/* ===================== Tarifas y precios (RF05, RN05) ===================== */
function tarifaDe(idCancha, fecha, hora) {
  const t = DB.tarifas.find(x => x.id_cancha === idCancha && x.dia_semana === diaSemana(fecha) && x.franja === franjaDe(hora));
  return t ? t.precio : null;
}

/* ===================== Disponibilidad (RF02, RF04, RN02) ===================== */
function solapan(h1, h2) { const d = C().dur, a = opMin(h1), b = opMin(h2); return a < b + d && b < a + d; }
function reservaOcupante(idCancha, fecha, hora, ignorarId) {
  return DB.reservas.find(r => r.id_cancha === idCancha && r.fecha === fecha && OCUPAN.indexOf(r.estado) >= 0 && r.id_reserva !== ignorarId && solapan(r.hora, hora));
}
function bloqueoEn(idCancha, fecha, hora) {
  return DB.bloqueos.find(b => b.id_cancha === idCancha && b.fecha === fecha && solapan(b.hora, hora));
}
function estadoSlot(idCancha, fecha, hora) {
  const bl = bloqueoEn(idCancha, fecha, hora);
  if (bl) return { tipo: 'bloqueado', bloqueo: bl };
  const rs = reservaOcupante(idCancha, fecha, hora);
  if (rs) return { tipo: 'ocupado', reserva: rs };
  const precio = tarifaDe(idCancha, fecha, hora);
  if (inicioDe(fecha, hora).getTime() <= Date.now()) return { tipo: 'pasado', precio };
  if (precio == null) return { tipo: 'sin_tarifa' };
  return { tipo: 'libre', precio };
}

/* ===================== Vencimiento de señas (RF06) ===================== */
function vencimientoDe(r) {
  const ini = inicioDe(r.fecha, r.hora).getTime(), k = C();
  if (!k.plazo) return new Date(ini);
  return new Date(Math.min(new Date(r.creada_en).getTime() + k.plazo * 60000, ini));
}
function liberarVencidas() {
  let n = 0; const ahora = Date.now();
  DB.reservas.forEach(r => { if (r.estado === ESTADOS.PEND && vencimientoDe(r).getTime() <= ahora) { r.estado = ESTADOS.LIB; n++; } });
  if (n) guardar('reservas');
  return n;
}

/* ===================== Correo electrónico SIMULADO (RF14, CU10) ===================== */
function enviarCorreo(tipo, r) {
  const cli = clienteDe(r.id_cliente), can = canchaDe(r.id_cancha);
  const asunto = tipo === 'confirmacion' ? 'Reserva confirmada - ' + can.nombre + ', ' + fmtFechaLarga(r.fecha) + ' ' + r.hora : 'Recordatorio: hoy jugás - ' + can.nombre + ' a las ' + r.hora;
  const cuerpo = 'Hola ' + cli.nombre + ',\n' + (tipo === 'confirmacion' ? 'tu reserva quedó confirmada.' : 'te recordamos tu turno de hoy.') +
    '\nCancha: ' + can.nombre + '\nFecha: ' + fmtFechaLarga(r.fecha) + '\nHorario: ' + r.hora + ' a ' + horaFin(r.hora) +
    '\nPrecio del turno: ' + money(r.precio) + '\nSeña: ' + money(senaDe(r.precio)) + '\nSaldo a pagar en el complejo: ' + money(round2(r.precio - senaDe(r.precio)));
  const mail = { id_correo: nextId('correos'), tipo, para: cli.correo, id_cliente: cli.id_cliente, id_reserva: r.id_reserva, asunto, cuerpo, fecha: new Date().toISOString(), simulado: true };
  DB.correos.push(mail); guardar('correos');
  return mail;
}
// Temporizador (CU10): recordatorio el día del turno, una sola vez por reserva.
function procesarRecordatorios() {
  const hoy = jornadaHoy(), enviados = [];
  DB.reservas.forEach(r => {
    if (r.estado === ESTADOS.CONF && r.fecha === hoy && inicioDe(r.fecha, r.hora).getTime() > Date.now() &&
      !DB.correos.some(c => c.id_reserva === r.id_reserva && c.tipo === 'recordatorio')) enviados.push(enviarCorreo('recordatorio', r));
  });
  return enviados;
}

/* ===================== Reservas (RF03, RF04, RF09, CU03, CU06) ===================== */
function validarSlot(idCancha, fecha, hora, ignorarId) {
  const can = canchaDe(idCancha);
  if (!can || !can.activa) return 'La cancha no está disponible.';
  if (!fecha || horasDelDia().indexOf(hora) < 0) return 'El horario elegido no existe en la grilla.';
  if (bloqueoEn(idCancha, fecha, hora)) return 'La cancha está bloqueada por mantenimiento en ese horario.';
  if (reservaOcupante(idCancha, fecha, hora, ignorarId)) return 'Ese turno ya está ocupado.';
  if (inicioDe(fecha, hora).getTime() <= Date.now()) return 'Ese turno ya comenzó o pasó.';
  if (tarifaDe(idCancha, fecha, hora) == null) return 'No hay una tarifa definida para ese turno.';
  return null;
}
function crearReserva(d) {
  liberarVencidas();
  const err = validarSlot(d.idCancha, d.fecha, d.hora);
  if (err) return { ok: false, error: err };
  if (!clienteDe(d.idCliente)) return { ok: false, error: 'El cliente no existe.' };
  const r = {
    id_reserva: nextId('reservas'), id_cliente: d.idCliente, id_cancha: d.idCancha, id_personal: d.idPersonal || null,
    id_turno_fijo: d.idTurnoFijo || null, fecha: d.fecha, hora: d.hora, precio: tarifaDe(d.idCancha, d.fecha, d.hora),
    estado: ESTADOS.PEND, tipo: d.idTurnoFijo ? 'fija' : 'única', asistencia: null,
    canal: d.canal || null, creada_en: new Date().toISOString()
  };
  DB.reservas.push(r); guardar('reservas');
  return { ok: true, reserva: r };
}
function crearReservaCliente(idCancha, fecha, hora) {
  exigir('cliente');
  return crearReserva({ idCliente: sesion.id, idCancha, fecha, hora, canal: 'Web' });
}
function crearReservaPersonal(idCliente, idCancha, fecha, hora, canal) {
  exigir('empleado', 'administrador');
  if (CANALES.indexOf(canal) < 0) return { ok: false, error: 'Elegí el canal de la reserva.' };
  if (!clienteDe(idCliente)) return { ok: false, error: 'Elegí un cliente existente. El personal no crea cuentas de clientes.' };
  return crearReserva({ idCliente, idCancha, fecha, hora, canal, idPersonal: sesion.id });
}

/* ===================== Pago de la seña (RF06, CU04) ===================== */
function planSena(r) {
  const cli = clienteDe(r.id_cliente), sena = senaDe(r.precio);
  const aplicado = round2(Math.min(cli.saldo_a_favor || 0, sena));
  return { sena, aplicado, aPagar: round2(sena - aplicado) };
}
// resultadoMP: 'aprobado' | 'rechazado' (Mercado Pago simulado)
function pagarSena(idReserva, resultadoMP) {
  exigir('cliente');
  liberarVencidas();
  const r = reservaDe(idReserva);
  if (!r || r.id_cliente !== sesion.id) return { ok: false, error: 'La reserva no existe.' };
  if (r.estado === ESTADOS.LIB) return { ok: false, error: 'El plazo para pagar la seña venció y el turno fue liberado.' };
  if (r.estado !== ESTADOS.PEND) return { ok: false, error: 'La reserva no está pendiente de seña.' };
  const plan = planSena(r);
  if (plan.aPagar > 0 && resultadoMP !== 'aprobado') return { ok: false, rechazado: true, error: 'Mercado Pago rechazó el pago. La reserva sigue pendiente hasta que venza el plazo.' };
  const cli = clienteDe(r.id_cliente);
  cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) - plan.aplicado);
  DB.pagos.push({ id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: null, tipo: 'seña', monto: plan.aPagar, medio_pago: plan.aPagar > 0 ? 'Mercado Pago' : null, fecha: new Date().toISOString(), saldo_aplicado: plan.aplicado });
  r.estado = ESTADOS.CONF;
  guardar('clientes', 'pagos', 'reservas');
  const mail = enviarCorreo('confirmacion', r);
  return { ok: true, plan, mail };
}

/* ===================== Cancelación (RF07, RN04, CU05) ===================== */
function horasHasta(r) { return (inicioDe(r.fecha, r.hora).getTime() - Date.now()) / 3600000; }
function previewCancelacion(r) {
  const horas = horasHasta(r), sena = senaPagada(r);
  return { horas, conSaldo: horas >= HORAS_CANCELACION, sena };
}
function aplicarCancelacion(r) {
  const p = previewCancelacion(r);
  if (p.conSaldo) {
    const cli = clienteDe(r.id_cliente);
    cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) + p.sena);
    r.estado = ESTADOS.CCS; guardar('clientes');
  } else r.estado = ESTADOS.CSS;
  guardar('reservas');
  return p;
}
function cancelarReserva(idReserva) {
  exigir('cliente');
  liberarVencidas();
  const r = reservaDe(idReserva);
  if (!r || r.id_cliente !== sesion.id) return { ok: false, error: 'La reserva no existe.' };
  if (r.estado !== ESTADOS.CONF) return { ok: false, error: 'Solo se pueden cancelar reservas confirmadas.' };
  if (inicioDe(r.fecha, r.hora).getTime() <= Date.now()) return { ok: false, error: 'El turno ya comenzó o pasó.' };
  return { ok: true, resultado: aplicarCancelacion(r) };
}

/* ===================== Cobro del saldo y asistencia (RF10, CU07) ===================== */
function planSaldo(r) {
  const cli = clienteDe(r.id_cliente), sena = senaPagada(r);
  const pendiente = round2(r.precio - sena);
  const aplicado = round2(Math.min(cli.saldo_a_favor || 0, pendiente));
  return { precio: r.precio, sena, pendiente, aplicado, aCobrar: round2(pendiente - aplicado) };
}
function puedeRegistrarAsistencia(r) { return r.estado === ESTADOS.CONF && r.fecha <= jornadaHoy(); }
function registrarPresenteYCobro(idReserva, medio) {
  exigir('empleado', 'administrador');
  const r = reservaDe(idReserva);
  if (!r || r.estado !== ESTADOS.CONF) return { ok: false, error: 'La reserva no está confirmada.' };
  if (!puedeRegistrarAsistencia(r)) return { ok: false, error: 'Solo se registra la asistencia de turnos de hoy o anteriores.' };
  const plan = planSaldo(r);
  if (plan.aCobrar > 0 && MEDIOS.indexOf(medio) < 0) return { ok: false, error: 'Elegí el medio de pago del saldo.' };
  const cli = clienteDe(r.id_cliente);
  cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) - plan.aplicado);
  DB.pagos.push({ id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: sesion.id, tipo: 'saldo', monto: plan.aCobrar, medio_pago: plan.aCobrar > 0 ? medio : null, fecha: new Date().toISOString(), saldo_aplicado: plan.aplicado });
  r.estado = ESTADOS.REAL; r.asistencia = 'presente';
  guardar('clientes', 'pagos', 'reservas');
  return { ok: true, plan };
}
function registrarAusente(idReserva) {
  exigir('empleado', 'administrador');
  const r = reservaDe(idReserva);
  if (!r || r.estado !== ESTADOS.CONF) return { ok: false, error: 'La reserva no está confirmada.' };
  if (!puedeRegistrarAsistencia(r)) return { ok: false, error: 'Solo se registra la asistencia de turnos de hoy o anteriores.' };
  r.estado = ESTADOS.AUS; r.asistencia = 'ausente';
  guardar('reservas');
  return { ok: true };
}

/* ===================== Turnos fijos (RF13, RN06, CU09) ===================== */
function fechasTurnoFijo(dia, hora, hasta) {
  const fechas = []; let f = jornadaHoy();
  while (diaSemana(f) !== dia) f = addDias(f, 1);
  while (f <= hasta) { if (inicioDe(f, hora).getTime() > Date.now()) fechas.push(f); f = addDias(f, 7); }
  return fechas;
}
function crearTurnoFijo(d) {
  exigir('empleado', 'administrador');
  liberarVencidas();
  if (!clienteDe(d.idCliente)) return { ok: false, error: 'Elegí un cliente existente (debe tener cuenta).' };
  const can = canchaDe(d.idCancha);
  if (!can || !can.activa) return { ok: false, error: 'Elegí una cancha disponible.' };
  if (horasDelDia().indexOf(d.hora) < 0) return { ok: false, error: 'Elegí un horario válido.' };
  if (!d.hasta) return { ok: false, error: 'Indicá la fecha hasta la que se repite el turno.' };
  const fechas = fechasTurnoFijo(d.dia, d.hora, d.hasta);
  if (!fechas.length) return { ok: false, error: 'No hay ninguna fecha futura en ese período para el día y horario elegidos.' };
  const problemas = [];
  fechas.forEach(f => { const e = validarSlot(d.idCancha, f, d.hora); if (e) problemas.push({ fecha: f, motivo: e }); });
  if (problemas.length) return { ok: false, error: 'No se creó el turno fijo: hay fechas que no se pueden reservar. Elegí otro horario u otra cancha.', conflictos: problemas };
  const tf = { id_turno_fijo: nextId('turnosFijos'), id_cliente: d.idCliente, id_cancha: d.idCancha, dia_semana: d.dia, hora: d.hora, fecha_alta: jornadaHoy(), fecha_baja: null };
  DB.turnosFijos.push(tf); guardar('turnosFijos');
  fechas.forEach(f => crearReserva({ idCliente: d.idCliente, idCancha: d.idCancha, fecha: f, hora: d.hora, idPersonal: sesion.id, idTurnoFijo: tf.id_turno_fijo }));
  return { ok: true, turno: tf, cantidad: fechas.length };
}
function bajaTurnoFijo(id) {
  exigir('empleado', 'administrador');
  const tf = DB.turnosFijos.find(t => t.id_turno_fijo === id);
  if (!tf || tf.fecha_baja) return { ok: false, error: 'El turno fijo no existe o ya está dado de baja.' };
  let liberadas = 0, conSaldo = 0, sinSaldo = 0;
  DB.reservas.filter(r => r.id_turno_fijo === id && inicioDe(r.fecha, r.hora).getTime() > Date.now()).forEach(r => {
    if (r.estado === ESTADOS.PEND) { r.estado = ESTADOS.LIB; liberadas++; }
    else if (r.estado === ESTADOS.CONF) { const p = aplicarCancelacion(r); if (p.conSaldo) conSaldo++; else sinSaldo++; }
  });
  tf.fecha_baja = jornadaHoy();
  guardar('turnosFijos', 'reservas');
  return { ok: true, liberadas, conSaldo, sinSaldo };
}

/* ===================== Administración (RF11, RF12, CU08) ===================== */
function guardarCancha(d) {
  exigir('administrador');
  const nombre = (d.nombre || '').trim(), sup = (d.superficie || '').trim();
  if (!nombre || !sup) return { ok: false, error: 'Completá el nombre y la superficie.' };
  if (DB.canchas.some(c => c.activa && c.id_cancha !== d.id && normaliza(c.nombre) === normaliza(nombre))) return { ok: false, error: 'Ya existe una cancha con ese nombre.' };
  if (d.id) { const c = canchaDe(d.id); c.nombre = nombre; c.superficie = sup; c.techada = !!d.techada; }
  else DB.canchas.push({ id_cancha: nextId('canchas'), nombre, superficie: sup, techada: !!d.techada, activa: true });
  guardar('canchas');
  return { ok: true };
}
function bajaCancha(id) {
  exigir('administrador');
  liberarVencidas();
  const c = canchaDe(id);
  if (!c || !c.activa) return { ok: false, error: 'La cancha no existe.' };
  const futuras = DB.reservas.filter(r => r.id_cancha === id && (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && inicioDe(r.fecha, r.hora).getTime() > Date.now());
  if (futuras.length) return { ok: false, error: 'No se puede dar de baja: tiene ' + futuras.length + ' reserva(s) futura(s) activa(s). Esperá a que se jueguen o se cancelen.' };
  c.activa = false; guardar('canchas');
  return { ok: true };
}
function guardarTarifas(idCancha, precios) { // precios: { 'dia|franja': número|null }
  exigir('administrador');
  if (!canchaDe(idCancha)) return { ok: false, error: 'La cancha no existe.' };
  for (const k in precios) { const v = precios[k]; if (v != null && (!isFinite(v) || v <= 0)) return { ok: false, error: 'Los precios deben ser mayores a cero.' }; }
  for (const k in precios) {
    const p = k.split('|'), dia = Number(p[0]), franja = p[1], v = precios[k];
    const i = DB.tarifas.findIndex(t => t.id_cancha === idCancha && t.dia_semana === dia && t.franja === franja);
    if (v == null) { if (i >= 0) DB.tarifas.splice(i, 1); }
    else if (i >= 0) DB.tarifas[i].precio = round2(v);
    else DB.tarifas.push({ id_tarifa: nextId('tarifas'), id_cancha: idCancha, dia_semana: dia, franja, precio: round2(v) });
  }
  guardar('tarifas');
  return { ok: true };
}
function guardarConfig(d) {
  exigir('administrador');
  liberarVencidas();
  const dur = Number(d.duracionMin), plazo = Number(d.plazoSenaMin);
  if (!/^\d{2}:\d{2}$/.test(d.horaApertura || '') || !/^\d{2}:\d{2}$/.test(d.horaCierre || '')) return { ok: false, error: 'Indicá el horario de apertura y de cierre.' };
  if (!/^\d{2}:\d{2}$/.test(d.horaNocturna || '')) return { ok: false, error: 'Indicá la hora de inicio de la franja nocturna.' };
  if (!Number.isInteger(dur) || dur < 15 || dur > 240) return { ok: false, error: 'La duración del turno debe ser un número entero de minutos entre 15 y 240.' };
  if (!Number.isInteger(plazo) || plazo < 1) return { ok: false, error: 'El plazo para pagar la seña debe ser un número entero de minutos (1 o más).' };
  const previo = DB.config;
  DB.config = Object.assign({}, previo, { horaApertura: d.horaApertura, horaCierre: d.horaCierre, duracionMin: dur, horaNocturna: d.horaNocturna, plazoSenaMin: plazo });
  const nuevas = horasDelDia();
  if (!nuevas.length) { DB.config = previo; return { ok: false, error: 'Con esos valores no entra ningún turno en el horario.' }; }
  const fuera = DB.reservas.filter(r => (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && inicioDe(r.fecha, r.hora).getTime() > Date.now() && nuevas.indexOf(r.hora) < 0);
  const bfuera = DB.bloqueos.filter(b => b.fecha >= jornadaHoy() && nuevas.indexOf(b.hora) < 0);
  if (fuera.length || bfuera.length) { DB.config = previo; return { ok: false, error: 'No se puede aplicar: hay ' + fuera.length + ' reserva(s) activa(s) y ' + bfuera.length + ' bloqueo(s) futuros que no coinciden con la nueva grilla de horarios.' }; }
  guardar('config');
  return { ok: true };
}
function crearBloqueos(d) {
  exigir('administrador');
  liberarVencidas();
  if (!canchaDe(d.idCancha) || !canchaDe(d.idCancha).activa) return { ok: false, error: 'Elegí una cancha.' };
  if (!d.fecha) return { ok: false, error: 'Elegí la fecha.' };
  if (d.fecha < jornadaHoy()) return { ok: false, error: 'La fecha no puede ser anterior a hoy.' };
  const motivo = (d.motivo || '').trim();
  if (!motivo) return { ok: false, error: 'Indicá el motivo del bloqueo.' };
  const horas = horasDelDia(), i0 = horas.indexOf(d.desde), i1 = horas.indexOf(d.hasta);
  if (i0 < 0 || i1 < 0 || i1 < i0) return { ok: false, error: 'El rango de horarios no es válido.' };
  const sel = horas.slice(i0, i1 + 1);
  const choques = sel.filter(h => reservaOcupante(d.idCancha, d.fecha, h));
  if (choques.length) return { ok: false, error: 'Hay reservas en esos horarios (' + choques.join(', ') + '). No se pueden bloquear.' };
  let n = 0;
  sel.forEach(h => { if (!bloqueoEn(d.idCancha, d.fecha, h)) { DB.bloqueos.push({ id_bloqueo: nextId('bloqueos'), id_cancha: d.idCancha, fecha: d.fecha, hora: h, motivo }); n++; } });
  guardar('bloqueos');
  return { ok: true, cantidad: n };
}
function quitarBloqueo(id) {
  exigir('administrador');
  const i = DB.bloqueos.findIndex(b => b.id_bloqueo === id);
  if (i < 0) return { ok: false, error: 'El bloqueo no existe.' };
  DB.bloqueos.splice(i, 1); guardar('bloqueos');
  return { ok: true };
}

/* ===================== Reportes (RF15, CU11) ===================== */
function reporteOcupacion(desde, hasta) {
  const dias = Math.max(1, Math.round((parseFecha(hasta) - parseFecha(desde)) / 86400000) + 1), horas = horasDelDia();
  const filas = horas.map(h => ({ hora: h, celdas: {} }));
  const totales = {};
  const rs = DB.reservas.filter(r => r.fecha >= desde && r.fecha <= hasta && [ESTADOS.CONF, ESTADOS.REAL, ESTADOS.AUS].indexOf(r.estado) >= 0);
  DB.canchas.forEach(c => { totales[c.id_cancha] = 0; filas.forEach(f => { f.celdas[c.id_cancha] = 0; }); });
  rs.forEach(r => { const f = filas.find(x => x.hora === r.hora); if (f && f.celdas[r.id_cancha] != null) { f.celdas[r.id_cancha]++; totales[r.id_cancha]++; } });
  return { dias, filas, totales, turnosPorCancha: dias * horas.length, canchas: DB.canchas.filter(c => c.activa || totales[c.id_cancha] > 0) };
}
function reporteIngresos(desde, hasta) {
  const porDia = {}, porMes = {}; let total = 0;
  DB.pagos.forEach(p => {
    const d = fmtFecha(new Date(p.fecha));
    if (d < desde || d > hasta || !p.monto) return;
    porDia[d] = round2((porDia[d] || 0) + p.monto);
    const m = d.slice(0, 7); porMes[m] = round2((porMes[m] || 0) + p.monto);
    total = round2(total + p.monto);
  });
  return { porDia, porMes, total };
}
function reporteClientes(desde, hasta) {
  const mapa = {};
  DB.reservas.filter(r => r.fecha >= desde && r.fecha <= hasta).forEach(r => {
    const k = r.estado === ESTADOS.CCS ? 'ccs' : r.estado === ESTADOS.CSS ? 'css' : r.estado === ESTADOS.AUS ? 'aus' : null;
    if (!k) return;
    const m = mapa[r.id_cliente] || (mapa[r.id_cliente] = { cliente: clienteDe(r.id_cliente), ccs: 0, css: 0, aus: 0 });
    m[k]++;
  });
  return Object.keys(mapa).map(k => mapa[k]).sort((a, b) => (b.ccs + b.css + b.aus) - (a.ccs + a.css + a.aus) || a.cliente.nombre.localeCompare(b.cliente.nombre));
}

/* ===================== Datos de demostración (identificados como DEMO) ===================== */
function sembrarDemo() {
  DB.meta = { version: 1, seq: {}, demo: true, creado: new Date().toISOString() };
  DB.config = { horaApertura: '10:00', horaCierre: '01:00', duracionMin: 60, horaNocturna: '20:00', plazoSenaMin: 60 };
  COLECCIONES.forEach(c => { DB[c] = []; });
  const mk = (col, o) => { const x = Object.assign({}, o); DB[col].push(x); return x; };
  mk('personal', { id_personal: nextId('personal'), nombre: 'Administrador (demo)', usuario: 'admin', contrasena: hashClave('Admin123'), rol: 'administrador' });
  mk('personal', { id_personal: nextId('personal'), nombre: 'Empleado (demo)', usuario: 'empleado', contrasena: hashClave('Empleado123'), rol: 'empleado' });
  const c1 = mk('clientes', { id_cliente: nextId('clientes'), nombre: 'Cliente Uno (demo)', telefono: '261 000-0001', correo: 'cliente1@demo.local', contrasena: hashClave('Cliente123'), saldo_a_favor: 0 });
  const c2 = mk('clientes', { id_cliente: nextId('clientes'), nombre: 'Cliente Dos (demo)', telefono: '261 000-0002', correo: 'cliente2@demo.local', contrasena: hashClave('Cliente123'), saldo_a_favor: 0 });
  const k1 = mk('canchas', { id_cancha: nextId('canchas'), nombre: 'Cancha 1', superficie: 'Césped sintético', techada: false, activa: true });
  const k2 = mk('canchas', { id_cancha: nextId('canchas'), nombre: 'Cancha 2', superficie: 'Césped sintético', techada: false, activa: true });
  const k3 = mk('canchas', { id_cancha: nextId('canchas'), nombre: 'Cancha 3', superficie: 'Césped sintético', techada: true, activa: true });
  // Tarifas de demostración (valores ficticios, la techada cuesta un poco más)
  [k1, k2, k3].forEach(c => {
    for (let d = 0; d < 7; d++) {
      const finde = d === 0 || d === 6, extra = c.techada ? 2000 : 0;
      mk('tarifas', { id_tarifa: nextId('tarifas'), id_cancha: c.id_cancha, dia_semana: d, franja: 'diurna', precio: (finde ? 14000 : 12000) + extra });
      mk('tarifas', { id_tarifa: nextId('tarifas'), id_cancha: c.id_cancha, dia_semana: d, franja: 'nocturna', precio: (finde ? 18000 : 16000) + extra });
    }
  });
  const hoy = jornadaHoy(), ahoraIso = new Date().toISOString();
  const isoEn = (fecha, hora, offMin) => new Date(inicioDe(fecha, hora).getTime() + (offMin || 0) * 60000).toISOString();
  const res = (o) => {
    const precio = tarifaDe(o.cancha, o.fecha, o.hora);
    const r = mk('reservas', { id_reserva: nextId('reservas'), id_cliente: o.cliente, id_cancha: o.cancha, id_personal: o.personal || null, id_turno_fijo: o.tf || null, fecha: o.fecha, hora: o.hora, precio, estado: o.estado, tipo: o.tf ? 'fija' : 'única', asistencia: o.asistencia || null, canal: o.canal === undefined ? 'Web' : o.canal, creada_en: o.creada || isoEn(o.fecha, o.hora, -3 * 1440) });
    return r;
  };
  const pago = (r, tipo, medio, personal, fecha, aplicado) => {
    const monto = tipo === 'seña' ? senaDe(r.precio) : round2(r.precio - senaDe(r.precio));
    mk('pagos', { id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: personal || null, tipo, monto: round2(monto - (aplicado || 0)), medio_pago: medio, fecha, saldo_aplicado: aplicado || 0 });
  };
  // Historial (últimos 28 días): generado de forma determinística para poder probar los reportes
  let semilla = 67;
  const azar = () => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla / 0x7fffffff; };
  const horas = horasDelDia();
  for (let n = 28; n >= 1; n--) {
    const f = addDias(hoy, -n);
    [k1, k2, k3].forEach(c => {
      horas.forEach(h => {
        const noche = franjaDe(h) === 'nocturna', finde = diaSemana(f) === 0 || diaSemana(f) === 6;
        const prob = (noche ? 0.45 : 0.1) + (finde ? 0.15 : 0) + (c.techada ? 0.05 : 0);
        if (azar() > prob) return;
        const cli = azar() < 0.6 ? c1 : c2, x = azar(), web = azar() < 0.5;
        const estado = x < 0.72 ? ESTADOS.REAL : x < 0.82 ? ESTADOS.AUS : x < 0.92 ? ESTADOS.CSS : ESTADOS.LIB;
        const r = res({ cliente: cli.id_cliente, cancha: c.id_cancha, fecha: f, hora: h, estado, asistencia: estado === ESTADOS.REAL ? 'presente' : estado === ESTADOS.AUS ? 'ausente' : null, personal: web ? null : 2, canal: web ? 'Web' : (azar() < 0.5 ? 'Teléfono' : 'WhatsApp') });
        if (estado === ESTADOS.LIB) return;
        pago(r, 'seña', 'Mercado Pago', null, isoEn(f, h, -2 * 1440));
        if (estado === ESTADOS.REAL) pago(r, 'saldo', azar() < 0.6 ? 'Efectivo' : 'Transferencia', 2, isoEn(f, h, 70));
      });
    });
  }
  // Cliente 2: cancelación con 24 h o más (origina su saldo a favor de demostración)
  let fcc = addDias(hoy, -10), hcc = '21:00';
  while (reservaOcupante(k2.id_cancha, fcc, hcc)) hcc = horas[(horas.indexOf(hcc) + 1) % horas.length];
  const rcc = res({ cliente: c2.id_cliente, cancha: k2.id_cancha, fecha: fcc, hora: hcc, estado: ESTADOS.CCS });
  pago(rcc, 'seña', 'Mercado Pago', null, isoEn(fcc, hcc, -4 * 1440));
  c2.saldo_a_favor = senaDe(rcc.precio);
  // Reservas de hoy y próximas
  const hoyConf = [['22:00', k1, c1, null, 'Web'], ['23:00', k2, c2, 2, 'WhatsApp'], ['21:00', k3, c1, 2, 'Presencial']];
  hoyConf.forEach(a => {
    if (reservaOcupante(a[1].id_cancha, hoy, a[0])) return;
    const r = res({ cliente: a[2].id_cliente, cancha: a[1].id_cancha, fecha: hoy, hora: a[0], estado: ESTADOS.CONF, personal: a[3], canal: a[4], creada: isoEn(hoy, a[0], -2 * 1440) });
    pago(r, 'seña', 'Mercado Pago', null, isoEn(hoy, a[0], -2 * 1440));
  });
  const r3 = res({ cliente: c1.id_cliente, cancha: k2.id_cancha, fecha: addDias(hoy, 3), hora: '21:00', estado: ESTADOS.CONF, creada: ahoraIso });
  pago(r3, 'seña', 'Mercado Pago', null, ahoraIso);
  res({ cliente: c1.id_cliente, cancha: k3.id_cancha, fecha: addDias(hoy, 2), hora: '20:00', estado: ESTADOS.PEND, creada: ahoraIso });
  // Turno fijo de demostración: Cliente 2, Cancha 1, martes 21:00, 8 semanas
  const tf = mk('turnosFijos', { id_turno_fijo: nextId('turnosFijos'), id_cliente: c2.id_cliente, id_cancha: k1.id_cancha, dia_semana: 2, hora: '21:00', fecha_alta: hoy, fecha_baja: null });
  let f = hoy; while (diaSemana(f) !== 2 || inicioDe(f, '21:00').getTime() <= Date.now()) f = addDias(f, 1);
  for (let i = 0; i < 8; i++, f = addDias(f, 7)) {
    if (reservaOcupante(k1.id_cancha, f, '21:00')) continue;
    const r = res({ cliente: c2.id_cliente, cancha: k1.id_cancha, fecha: f, hora: '21:00', estado: ESTADOS.CONF, tf: tf.id_turno_fijo, personal: 2, canal: null, creada: ahoraIso });
    pago(r, 'seña', 'Mercado Pago', null, ahoraIso);
  }
  mk('bloqueos', { id_bloqueo: nextId('bloqueos'), id_cancha: k3.id_cancha, fecha: addDias(hoy, 5), hora: '10:00', motivo: 'Mantenimiento (demo)' });
  mk('bloqueos', { id_bloqueo: nextId('bloqueos'), id_cancha: k3.id_cancha, fecha: addDias(hoy, 5), hora: '11:00', motivo: 'Mantenimiento (demo)' });
  guardar();
}

/* ==========================================================================
   INTERFAZ
   ========================================================================== */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

const ui = {
  vista: null,
  authTab: 'login',
  wiz: { paso: 1, fecha: null, idCancha: null, hora: null, idReserva: null },
  dispFecha: null, agendaFecha: null, misTab: 'proximas',
  tarifaCancha: null, repDesde: null, repHasta: null,
  clienteSel: null, tfError: null, tfConflictos: null
};

const NAV = {
  cliente: [['reservar', 'Reservar'], ['canchas', 'Canchas'], ['mis', 'Mis reservas'], ['correos', 'Mis correos']],
  empleado: [['agenda', 'Agenda del día'], ['disponibilidad', 'Disponibilidad y reservas'], ['turnos', 'Turnos fijos'], ['canchas', 'Canchas']],
  administrador: [['agenda', 'Agenda del día'], ['disponibilidad', 'Disponibilidad y reservas'], ['turnos', 'Turnos fijos'], ['canchas', 'Canchas'], ['tarifas', 'Tarifas'], ['config', 'Horarios y duración'], ['bloqueos', 'Bloqueos'], ['reportes', 'Reportes'], ['correos', 'Correos simulados']]
};
const ROL_TXT = { cliente: 'Cliente', empleado: 'Empleado', administrador: 'Administrador' };
const BADGE = {};
BADGE[ESTADOS.PEND] = 'e-pend'; BADGE[ESTADOS.CONF] = 'e-conf'; BADGE[ESTADOS.REAL] = 'e-real'; BADGE[ESTADOS.AUS] = 'e-aus';
BADGE[ESTADOS.CCS] = 'e-ccs'; BADGE[ESTADOS.CSS] = 'e-css'; BADGE[ESTADOS.LIB] = 'e-lib';
const badge = est => '<span class="badge ' + BADGE[est] + '">' + esc(est) + '</span>';

/* ---------- avisos y modal ---------- */
function aviso(msg, tipo) {
  const t = document.createElement('div');
  t.className = 'toast ' + (tipo || 'ok'); t.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
  t.textContent = msg;
  $('#toast-root').appendChild(t);
  setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, tipo === 'error' ? 8000 : 5500);
}
function avisoCorreo(mail) { aviso('Correo simulado enviado a ' + mail.para + ': "' + mail.asunto + '". No se envía ningún correo real.', 'mail'); }
let ultimoFoco = null;
function abrirModal(titulo, cuerpo) {
  ultimoFoco = document.activeElement;
  $('#modal-root').innerHTML = '<div class="overlay" data-act="overlay"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-titulo"><div class="modal-head"><h2 id="modal-titulo">' + esc(titulo) + '</h2><button class="icono" data-act="cerrarModal" aria-label="Cerrar">&times;</button></div><div class="modal-body">' + cuerpo + '</div></div></div>';
  const f = $('#modal-root input, #modal-root select, #modal-root button.primary, #modal-root button');
  if (f) f.focus();
}
function cerrarModal() { $('#modal-root').innerHTML = ''; if (ultimoFoco && ultimoFoco.focus && document.body.contains(ultimoFoco)) ultimoFoco.focus(); }
const modalAbierto = () => !!$('#modal-root .modal');

/* ---------- componentes ---------- */
const MARCA_SVG = '<svg class="marca-logo" viewBox="0 0 48 48" aria-hidden="true"><rect x="3" y="7" width="42" height="34" rx="3" fill="none" stroke="currentColor" stroke-width="2.5"/><line x1="24" y1="7" x2="24" y2="41" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="6" fill="none" stroke="currentColor" stroke-width="2.5"/><rect x="3" y="17" width="7" height="14" fill="none" stroke="currentColor" stroke-width="2"/><rect x="38" y="17" width="7" height="14" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const vacio = (t, s) => '<div class="vacio"><strong>' + esc(t) + '</strong>' + (s ? '<p>' + esc(s) + '</p>' : '') + '</div>';
function controlFecha(valor, clave, min) {
  return '<div class="fecha-ctl"><button class="sec" data-act="mover" data-clave="' + clave + '" data-delta="-1" aria-label="Día anterior">&lsaquo;</button>' +
    '<input type="date" value="' + esc(valor) + '"' + (min ? ' min="' + min + '"' : '') + ' data-change="fecha" data-clave="' + clave + '" aria-label="Fecha">' +
    '<button class="sec" data-act="mover" data-clave="' + clave + '" data-delta="1" aria-label="Día siguiente">&rsaquo;</button></div>';
}
function leyenda() {
  return '<ul class="leyenda"><li><i class="sw libre"></i>Libre</li><li><i class="sw ocupado"></i>Ocupado</li><li><i class="sw bloqueado"></i>Bloqueada por mantenimiento</li><li><i class="sw pasado"></i>Turno pasado</li></ul>';
}
function gridHTML(fecha, modo) {
  liberarVencidas();
  const cans = canchasActivas(), horas = horasDelDia();
  if (!cans.length) return vacio('No hay canchas disponibles', 'El administrador todavía no cargó canchas.');
  let h = '<div class="grid-wrap" tabindex="0" role="region" aria-label="Grilla de disponibilidad"><table class="grid"><thead><tr><th class="g-hora">Hora</th>' +
    cans.map(c => '<th>' + esc(c.nombre) + '<small>' + (c.techada ? 'Techada' : 'Descubierta') + '</small></th>').join('') + '</tr></thead><tbody>';
  horas.forEach(hr => {
    h += '<tr><th class="g-hora" scope="row">' + hr + '<small>a ' + horaFin(hr) + '</small></th>';
    cans.forEach(c => {
      const s = estadoSlot(c.id_cancha, fecha, hr);
      let x;
      if (s.tipo === 'libre') x = '<button class="slot libre" data-act="pick" data-cancha="' + c.id_cancha + '" data-hora="' + hr + '" aria-label="' + esc(c.nombre + ' ' + hr + ' libre ' + money(s.precio)) + '"><span>Libre</span><b>' + money(s.precio) + '</b></button>';
      else if (s.tipo === 'ocupado') {
        let det = '';
        if (modo === 'personal') det = '<small>' + esc(clienteDe(s.reserva.id_cliente).nombre) + '</small><small>' + esc(s.reserva.estado) + '</small>';
        else if (sesion && s.reserva.id_cliente === sesion.id && sesion.rol === 'cliente') det = '<small>Tu reserva</small>';
        x = '<div class="slot ocupado"><span>Ocupado</span>' + det + '</div>';
      } else if (s.tipo === 'bloqueado') x = '<div class="slot bloqueado"><span>Bloqueada</span><small>Mantenimiento</small></div>';
      else if (s.tipo === 'pasado') x = '<div class="slot pasado"><span>Pasado</span></div>';
      else x = '<div class="slot sin"><span>Sin tarifa</span></div>';
      h += '<td>' + x + '</td>';
    });
    h += '</tr>';
  });
  return h + '</tbody></table></div>' + leyenda();
}
function buscadorCliente() {
  const sel = ui.clienteSel ? clienteDe(ui.clienteSel) : null;
  return '<div class="campo"><label for="buscar-cliente">Cliente (debe tener cuenta)</label><input id="buscar-cliente" type="search" placeholder="Buscar por nombre, teléfono o correo" autocomplete="off" data-input="buscarCliente">' +
    '<div id="res-buscador" class="resultados" role="listbox"></div><p id="sel-buscador" class="elegido">' + (sel ? 'Cliente elegido: <strong>' + esc(sel.nombre) + '</strong> - ' + esc(sel.telefono) : 'Todavía no elegiste un cliente.') + '</p>' +
    '<p class="ayuda">El personal no crea cuentas: si el cliente no aparece, tiene que registrarse él mismo.</p></div>';
}

/* ---------- pantalla de acceso (CU02) ---------- */
function vistaAuth() {
  const reg = ui.authTab === 'registro';
  return '<div class="auth"><section class="auth-hero"><div class="auth-hero-in">' + MARCA_SVG + '<h1>Club De Fútbol</h1><p class="lema">Reservá tu cancha de fútbol 5, pagá la seña y listo.</p>' +
    '<details class="demo" open><summary>Instrucciones y datos de demostración</summary><div class="demo-body">' +
    '<p>Esta versión usa <strong>datos de demostración</strong> (nombres con "(demo)"). Pagos con Mercado Pago y correos son <strong>simulados</strong>. Los datos se guardan solo en este navegador y dispositivo.</p>' +
    '<table class="cred"><thead><tr><th>Rol</th><th>Usuario o correo</th><th>Contraseña</th></tr></thead><tbody>' +
    '<tr><td>Cliente</td><td>cliente1@demo.local</td><td>Cliente123</td></tr>' +
    '<tr><td>Cliente (con saldo a favor)</td><td>cliente2@demo.local</td><td>Cliente123</td></tr>' +
    '<tr><td>Empleado</td><td>empleado</td><td>Empleado123</td></tr>' +
    '<tr><td>Administrador</td><td>admin</td><td>Admin123</td></tr></tbody></table>' +
    '<p>También podés registrarte como cliente nuevo desde la pestaña "Registrarme".</p></div></details></div></section>' +
    '<section class="auth-form"><div class="tarjeta"><div class="tabs" role="tablist"><button role="tab" aria-selected="' + !reg + '" class="' + (!reg ? 'on' : '') + '" data-act="authTab" data-tab="login">Iniciar sesión</button><button role="tab" aria-selected="' + reg + '" class="' + (reg ? 'on' : '') + '" data-act="authTab" data-tab="registro">Registrarme</button></div>' +
    (reg ?
      '<form data-form="registro" novalidate><div class="campo"><label for="r-nombre">Nombre y apellido</label><input id="r-nombre" name="nombre" autocomplete="name" required></div>' +
      '<div class="campo"><label for="r-tel">Teléfono</label><input id="r-tel" name="telefono" type="tel" autocomplete="tel" required></div>' +
      '<div class="campo"><label for="r-correo">Correo electrónico</label><input id="r-correo" name="correo" type="email" autocomplete="email" required></div>' +
      '<div class="campo"><label for="r-clave">Contraseña (8 caracteres o más)</label><input id="r-clave" name="clave" type="password" autocomplete="new-password" required></div>' +
      '<div class="campo"><label for="r-clave2">Repetir contraseña</label><input id="r-clave2" name="clave2" type="password" autocomplete="new-password" required></div>' +
      '<p class="error" id="auth-error" role="alert"></p><button class="primary ancho" type="submit">Crear cuenta</button></form>' :
      '<form data-form="login" novalidate><div class="campo"><label for="l-id">Usuario o correo electrónico</label><input id="l-id" name="ident" autocomplete="username" required></div>' +
      '<div class="campo"><label for="l-clave">Contraseña</label><input id="l-clave" name="clave" type="password" autocomplete="current-password" required></div>' +
      '<p class="error" id="auth-error" role="alert"></p><button class="primary ancho" type="submit">Entrar</button></form>') +
    '</div></section></div>';
}

/* ---------- armazón de la aplicación ---------- */
function layout() {
  const u = usuarioActual(), items = NAV[sesion.rol];
  if (!ui.vista || !items.some(i => i[0] === ui.vista)) ui.vista = items[0][0];
  const saldo = sesion.rol === 'cliente' ? '<span class="chip-saldo" title="Saldo a favor (no vence)">Saldo a favor <b>' + money(u.saldo_a_favor) + '</b></span>' : '';
  return '<header class="topbar"><div class="marca">' + MARCA_SVG + '<span>Club De Fútbol</span></div><div class="usuario">' + saldo +
    '<span class="quien"><span class="quien-n">' + esc(u.nombre) + '</span><span class="rol rol-' + sesion.rol + '">' + ROL_TXT[sesion.rol] + '</span></span><button class="sec chico" data-act="logout">Salir</button></div></header>' +
    '<div class="shell"><nav class="nav" aria-label="Secciones">' + items.map(i => '<button class="nav-i ' + (i[0] === ui.vista ? 'on' : '') + '" data-act="nav" data-vista="' + i[0] + '"' + (i[0] === ui.vista ? ' aria-current="page"' : '') + '>' + esc(i[1]) + '</button>').join('') + '</nav>' +
    '<main class="contenido" id="main">' + VISTAS[ui.vista]() + '</main></div>' +
    '<footer class="pie">Datos de demostración. La información se guarda solo en este navegador y dispositivo; no se sincroniza con otras computadoras. Mercado Pago y correos: simulados.' + (almacenamientoOk ? '' : ' <strong>Este navegador no permite guardar datos: se perderán al cerrar la página.</strong>') + '</footer>';
}
function render() {
  const app = $('#app');
  if (!sesion) { app.innerHTML = vistaAuth(); return; }
  liberarVencidas();
  const y = window.scrollY;
  app.innerHTML = layout();
  window.scrollTo(0, y);
}

/* ---------- vistas ---------- */
const VISTAS = {};

/* Cliente: reservar turno en pocos pasos (CU03, RNF01) */
VISTAS.reservar = function () {
  const w = ui.wiz, pasos = ['Fecha', 'Cancha y horario', 'Confirmar', 'Pagar seña'];
  let h = '<h1>Reservar turno</h1><ol class="pasos" aria-label="Pasos de la reserva">' + pasos.map((p, i) => '<li class="' + (i + 1 === w.paso ? 'on' : i + 1 < w.paso ? 'hecho' : '') + '"' + (i + 1 === w.paso ? ' aria-current="step"' : '') + '><span>' + (i + 1) + '</span>' + p + '</li>').join('') + '</ol>';
  if (w.paso === 1) {
    const hoy = jornadaHoy();
    h += '<section class="panel"><h2>¿Qué día querés jugar?</h2><div class="fila-fecha">' + controlFecha(w.fecha || hoy, 'wiz', hoy) + '</div>' +
      '<div class="acciones"><button class="sec" data-act="wizHoy">Hoy</button><button class="sec" data-act="wizManana">Mañana</button><button class="primary" data-act="wizFecha">Ver horarios libres</button></div></section>';
  } else if (w.paso === 2) {
    h += '<section class="panel"><div class="panel-cab"><h2>Elegí cancha y horario</h2><button class="sec chico" data-act="wizPaso" data-paso="1">Cambiar fecha</button></div><p class="sub">' + esc(fmtFechaLarga(w.fecha)) + '. Tocá un turno libre.</p>' + gridHTML(w.fecha, 'cliente') + '</section>';
  } else if (w.paso === 3) {
    const can = canchaDe(w.idCancha), precio = tarifaDe(w.idCancha, w.fecha, w.hora), cli = usuarioActual(), k = C();
    const sena = senaDe(precio), aplic = round2(Math.min(cli.saldo_a_favor || 0, sena));
    h += '<section class="panel"><h2>Confirmá tu reserva</h2>' + resumenTurno(can, w.fecha, w.hora, precio) +
      (aplic > 0 ? '<p class="nota">Tenés ' + money(cli.saldo_a_favor) + ' de saldo a favor: se descuenta de la seña al pagar.</p>' : '') +
      '<p class="nota">' + (k.plazo ? 'Después de confirmar tenés ' + k.plazo + ' minutos para pagar la seña; si no, el turno se libera.' : 'Configurá el plazo para pagar la seña.') + '</p>' +
      '<div class="acciones"><button class="sec" data-act="wizPaso" data-paso="2">Volver</button><button class="primary" data-act="wizConfirmar">Confirmar reserva</button></div></section>';
  } else {
    const r = reservaDe(w.idReserva);
    if (!r) { h += vacio('No se encontró la reserva'); }
    else {
      liberarVencidas();
      const can = canchaDe(r.id_cancha), plan = planSena(r);
      h += '<section class="panel"><div class="panel-cab"><h2>' + (r.estado === ESTADOS.CONF ? 'Reserva confirmada' : r.estado === ESTADOS.LIB ? 'Turno liberado' : 'Pagá la seña para confirmar') + '</h2>' + badge(r.estado) + '</div>' + resumenTurno(can, r.fecha, r.hora, r.precio);
      if (r.estado === ESTADOS.PEND) {
        h += '<p class="nota alerta">Pagá antes de las ' + horaDe(vencimientoDe(r)) + ' del ' + fmtFechaLarga(fmtFecha(vencimientoDe(r))) + ' o el turno se libera.</p>' +
          (plan.aplicado > 0 ? '<p class="nota">Saldo a favor aplicado: ' + money(plan.aplicado) + '. A pagar: ' + money(plan.aPagar) + '.</p>' : '') +
          '<div class="acciones"><button class="sec" data-act="nav" data-vista="mis">Pagar más tarde</button><button class="primary" data-act="pagar" data-id="' + r.id_reserva + '">' + (plan.aPagar > 0 ? 'Pagar seña con Mercado Pago' : 'Pagar seña con saldo a favor') + '</button></div>';
      } else if (r.estado === ESTADOS.CONF) {
        h += '<p class="nota ok">Tu reserva quedó confirmada. Te enviamos un correo de confirmación (simulado). El saldo se paga en el complejo.</p><div class="acciones"><button class="sec" data-act="nav" data-vista="mis">Ver mis reservas</button><button class="primary" data-act="wizNueva">Hacer otra reserva</button></div>';
      } else {
        h += '<p class="nota alerta">Venció el plazo para pagar la seña y el turno volvió a estar disponible.</p><div class="acciones"><button class="primary" data-act="wizNueva">Hacer otra reserva</button></div>';
      }
      h += '</section>';
    }
  }
  return h;
};
const horaDe = d => pad2(d.getHours()) + ':' + pad2(d.getMinutes());
function resumenTurno(can, fecha, hora, precio) {
  const sena = senaDe(precio);
  return '<dl class="resumen"><div><dt>Cancha</dt><dd>' + esc(can.nombre) + ' (' + (can.techada ? 'techada' : 'descubierta') + ')</dd></div><div><dt>Fecha</dt><dd>' + esc(fmtFechaLarga(fecha)) + '</dd></div><div><dt>Horario</dt><dd>' + hora + ' a ' + horaFin(hora) + '</dd></div>' +
    '<div><dt>Precio del turno</dt><dd>' + money(precio) + '</dd></div><div class="dest"><dt>Seña (50 %)</dt><dd>' + money(sena) + '</dd></div><div><dt>Saldo a pagar en el complejo</dt><dd>' + money(round2(precio - sena)) + '</dd></div></dl>';
}

/* Canchas (CU01 / RF01) y administración de canchas (CU08 / RF11) */
function precioVigente(c) {
  const hoy = jornadaHoy(), n = new Date(), hr = horasDelDia();
  let f = hoy, h = null;
  const ahoraMin = n.getHours() * 60 + n.getMinutes();
  for (let i = 0; i < hr.length; i++) { if (inicioDe(f, hr[i]).getTime() + C().dur * 60000 > n.getTime()) { h = hr[i]; break; } }
  if (!h) { f = addDias(hoy, 1); h = hr[0]; }
  const p = tarifaDe(c.id_cancha, f, h);
  return { precio: p, fecha: f, hora: h, franja: franjaDe(h), ahoraMin };
}
VISTAS.canchas = function () {
  const adm = sesion.rol === 'administrador', activas = canchasActivas(), bajas = DB.canchas.filter(c => !c.activa);
  let h = '<div class="panel-cab"><h1>Canchas</h1>' + (adm ? '<button class="primary" data-act="nuevaCancha">Dar de alta una cancha</button>' : '') + '</div>';
  if (!activas.length) h += vacio('No hay canchas cargadas', adm ? 'Dá de alta la primera cancha.' : 'El administrador todavía no cargó canchas.');
  h += '<div class="cards">' + activas.map(c => {
    const pv = precioVigente(c);
    let tabla = '<table class="mini"><thead><tr><th></th><th>Diurna</th><th>Nocturna</th></tr></thead><tbody>' + ORDEN_DIAS.map(d => {
      const t1 = DB.tarifas.find(t => t.id_cancha === c.id_cancha && t.dia_semana === d && t.franja === 'diurna'), t2 = DB.tarifas.find(t => t.id_cancha === c.id_cancha && t.dia_semana === d && t.franja === 'nocturna');
      return '<tr><th>' + DIAS[d] + '</th><td>' + (t1 ? money(t1.precio) : '-') + '</td><td>' + (t2 ? money(t2.precio) : '-') + '</td></tr>';
    }).join('') + '</tbody></table>';
    return '<article class="cancha"><div class="cancha-cab"><h2>' + esc(c.nombre) + '</h2><span class="tag ' + (c.techada ? 'techada' : '') + '">' + (c.techada ? 'Techada' : 'Descubierta') + '</span></div>' +
      '<p class="sup">' + esc(c.superficie) + '</p>' +
      '<p class="vigente">' + (pv.precio != null ? 'Precio vigente: <b>' + money(pv.precio) + '</b><small> turno ' + pv.franja + ' del ' + esc(fmtFechaLarga(pv.fecha)) + ' ' + pv.hora + '</small>' : 'Sin tarifa definida para el próximo turno') + '</p>' +
      '<details><summary>Ver tarifas por día y franja</summary>' + tabla + '</details>' +
      (adm ? '<div class="acciones"><button class="sec chico" data-act="editarCancha" data-id="' + c.id_cancha + '">Modificar</button><button class="peligro chico" data-act="bajaCancha" data-id="' + c.id_cancha + '">Dar de baja</button></div>' : '') + '</article>';
  }).join('') + '</div>';
  if (adm && bajas.length) h += '<h2 class="sec-t">Canchas dadas de baja</h2><ul class="lista-simple">' + bajas.map(c => '<li>' + esc(c.nombre) + ' - ' + esc(c.superficie) + '</li>').join('') + '</ul>';
  return h;
};

/* Disponibilidad / Cargar reserva telefónica o presencial (CU01, CU06) */
VISTAS.disponibilidad = function () {
  if (!ui.dispFecha) ui.dispFecha = jornadaHoy();
  return '<h1>Disponibilidad y reservas</h1><section class="panel"><div class="panel-cab"><h2>Grilla del día</h2>' + controlFecha(ui.dispFecha, 'disp') + '</div>' +
    '<p class="sub">' + esc(fmtFechaLarga(ui.dispFecha)) + '. Para cargar una reserva telefónica, de WhatsApp o presencial, tocá un turno libre.</p>' + gridHTML(ui.dispFecha, 'personal') + '</section>';
};
function modalCargarReserva(idCancha, hora) {
  const can = canchaDe(idCancha), precio = tarifaDe(idCancha, ui.dispFecha, hora);
  ui.clienteSel = null; ui.carga = { idCancha, hora };
  abrirModal('Cargar reserva', '<form data-form="cargarReserva" novalidate>' + resumenTurno(can, ui.dispFecha, hora, precio) + buscadorCliente() +
    '<div class="campo"><label for="canal">Canal por el que llegó la reserva</label><select id="canal" name="canal">' + CANALES.map(c => '<option>' + c + '</option>').join('') + '</select></div>' +
    '<p class="ayuda">La reserva queda pendiente de seña. El cliente paga la seña en línea desde su cuenta.</p><p class="error" id="form-error" role="alert"></p>' +
    '<div class="acciones"><button type="button" class="sec" data-act="cerrarModal">Cancelar</button><button class="primary" type="submit">Registrar reserva</button></div></form>');
}

/* Mis reservas (cliente): consultar, pagar seña (CU04), cancelar (CU05) */
function tarjetaReservaCliente(r) {
  const can = canchaDe(r.id_cancha), sena = senaDe(r.precio);
  let acc = '';
  if (r.estado === ESTADOS.PEND) acc = '<button class="primary chico" data-act="pagar" data-id="' + r.id_reserva + '">Pagar seña</button>';
  if (r.estado === ESTADOS.CONF && inicioDe(r.fecha, r.hora).getTime() > Date.now()) acc = '<button class="peligro chico" data-act="cancelar" data-id="' + r.id_reserva + '">Cancelar reserva</button>';
  return '<article class="res-card"><div class="res-head"><div><h3>' + esc(can.nombre) + '</h3><p>' + esc(fmtFechaLarga(r.fecha)) + ', de ' + r.hora + ' a ' + horaFin(r.hora) + '</p></div>' + badge(r.estado) + '</div>' +
    '<dl class="res-datos"><div><dt>Precio</dt><dd>' + money(r.precio) + '</dd></div><div><dt>Seña (50 %)</dt><dd>' + money(sena) + '</dd></div><div><dt>Saldo en el complejo</dt><dd>' + money(round2(r.precio - sena)) + '</dd></div><div><dt>Tipo</dt><dd>' + (r.tipo === 'fija' ? 'Turno fijo' : 'Única') + '</dd></div></dl>' +
    (r.estado === ESTADOS.PEND ? '<p class="nota alerta">Pagá la seña antes de las ' + horaDe(vencimientoDe(r)) + ' del ' + esc(fmtFechaLarga(fmtFecha(vencimientoDe(r)))) + ' o el turno se libera.</p>' : '') +
    (acc ? '<div class="acciones">' + acc + '</div>' : '') + '</article>';
}
VISTAS.mis = function () {
  liberarVencidas();
  const u = usuarioActual(), todas = DB.reservas.filter(r => r.id_cliente === u.id_cliente);
  const prox = todas.filter(r => (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && finDe(r.fecha, r.hora).getTime() > Date.now()).sort((a, b) => inicioDe(a.fecha, a.hora) - inicioDe(b.fecha, b.hora));
  const hist = todas.filter(r => prox.indexOf(r) < 0).sort((a, b) => inicioDe(b.fecha, b.hora) - inicioDe(a.fecha, a.hora));
  const lista = ui.misTab === 'proximas' ? prox : hist;
  return '<h1>Mis reservas</h1><section class="saldo-card"><div><span>Tu saldo a favor</span><strong>' + money(u.saldo_a_favor) + '</strong></div><p>No vence. Se descuenta solo al pagar la seña de una reserva o el saldo en el complejo.</p></section>' +
    '<div class="tabs" role="tablist"><button role="tab" aria-selected="' + (ui.misTab === 'proximas') + '" class="' + (ui.misTab === 'proximas' ? 'on' : '') + '" data-act="misTab" data-tab="proximas">Próximas (' + prox.length + ')</button><button role="tab" aria-selected="' + (ui.misTab === 'historial') + '" class="' + (ui.misTab === 'historial' ? 'on' : '') + '" data-act="misTab" data-tab="historial">Historial (' + hist.length + ')</button></div>' +
    (lista.length ? '<div class="res-lista">' + lista.map(tarjetaReservaCliente).join('') + '</div>' : vacio(ui.misTab === 'proximas' ? 'No tenés reservas próximas' : 'Todavía no tenés historial', ui.misTab === 'proximas' ? 'Elegí un turno libre en Reservar.' : '')) +
    (ui.misTab === 'proximas' ? '<div class="acciones"><button class="primary" data-act="nav" data-vista="reservar">Reservar un turno</button></div>' : '');
};

/* Agenda del día: cobro del saldo y asistencia (CU07) */
VISTAS.agenda = function () {
  if (!ui.agendaFecha) ui.agendaFecha = jornadaHoy();
  liberarVencidas();
  const f = ui.agendaFecha, rs = DB.reservas.filter(r => r.fecha === f && OCUPAN.concat([ESTADOS.CCS, ESTADOS.CSS]).indexOf(r.estado) >= 0)
    .sort((a, b) => canchaDe(a.id_cancha).nombre.localeCompare(canchaDe(b.id_cancha).nombre) || opMin(a.hora) - opMin(b.hora));
  let h = '<h1>Agenda del día</h1><section class="panel"><div class="panel-cab"><h2>' + esc(fmtFechaLarga(f)) + (f === jornadaHoy() ? ' (hoy)' : '') + '</h2>' + controlFecha(f, 'agenda') + '</div>';
  if (!rs.length) h += vacio('No hay reservas para este día', 'Podés cargar una desde Disponibilidad y reservas.');
  else h += '<div class="res-lista">' + rs.map(r => {
    const can = canchaDe(r.id_cancha), cli = clienteDe(r.id_cliente), sena = senaPagada(r), pend = round2(r.precio - senaDe(r.precio));
    let acc = '';
    if (puedeRegistrarAsistencia(r)) acc = '<button class="primary chico" data-act="cobrar" data-id="' + r.id_reserva + '">Presente y cobrar saldo</button><button class="sec chico" data-act="ausente" data-id="' + r.id_reserva + '">Marcar ausente</button>';
    else if (r.estado === ESTADOS.CONF) acc = '<span class="ayuda">La asistencia se registra el día del turno.</span>';
    const cobrado = pagosDe(r.id_reserva).filter(p => p.tipo === 'saldo');
    return '<article class="res-card"><div class="res-head"><div><h3>' + esc(can.nombre) + ' - ' + r.hora + ' a ' + horaFin(r.hora) + '</h3><p>' + esc(cli.nombre) + ', tel. ' + esc(cli.telefono) + (r.canal ? ' (' + esc(r.canal) + ')' : '') + '</p></div>' + badge(r.estado) + '</div>' +
      '<dl class="res-datos"><div><dt>Precio</dt><dd>' + money(r.precio) + '</dd></div><div><dt>Seña pagada</dt><dd>' + money(sena) + '</dd></div><div><dt>Saldo pendiente</dt><dd>' + (r.estado === ESTADOS.REAL ? money(0) : money(pend)) + '</dd></div><div><dt>Asistencia</dt><dd>' + (r.asistencia ? (r.asistencia === 'presente' ? 'Presente' : 'Ausente') : 'Sin registrar') + '</dd></div></dl>' +
      (cobrado.length ? '<p class="nota ok">Saldo cobrado: ' + cobrado.map(p => money(p.monto) + (p.medio_pago ? ' (' + esc(p.medio_pago) + ')' : '') + (p.saldo_aplicado ? ' + ' + money(p.saldo_aplicado) + ' de saldo a favor' : '')).join(', ') + '</p>' : '') +
      (acc ? '<div class="acciones">' + acc + '</div>' : '') + '</article>';
  }).join('') + '</div>';
  return h + '</section>';
};
function modalCobrar(id) {
  const r = reservaDe(id), cli = clienteDe(r.id_cliente), can = canchaDe(r.id_cancha), pl = planSaldo(r);
  abrirModal('Registrar presencia y cobro', '<form data-form="cobrar" data-id="' + id + '" novalidate><p class="sub">' + esc(can.nombre) + ', ' + r.hora + ' a ' + horaFin(r.hora) + ' - ' + esc(cli.nombre) + '</p>' +
    '<dl class="resumen"><div><dt>Precio del turno</dt><dd>' + money(pl.precio) + '</dd></div><div><dt>Seña pagada</dt><dd>' + money(pl.sena) + '</dd></div><div><dt>Saldo pendiente</dt><dd>' + money(pl.pendiente) + '</dd></div>' +
    (pl.aplicado > 0 ? '<div><dt>Saldo a favor del cliente (' + money(cli.saldo_a_favor) + ') que se descuenta</dt><dd>- ' + money(pl.aplicado) + '</dd></div>' : '') + '<div class="dest"><dt>A cobrar ahora</dt><dd>' + money(pl.aCobrar) + '</dd></div></dl>' +
    (pl.aCobrar > 0 ? '<div class="campo"><label for="medio">Medio de pago del saldo</label><select id="medio" name="medio">' + MEDIOS.map(m => '<option>' + m + '</option>').join('') + '</select></div>' : '<p class="nota ok">El saldo a favor cubre todo el saldo pendiente.</p>') +
    '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="button" class="sec" data-act="cerrarModal">Cancelar</button><button class="primary" type="submit">Marcar presente y registrar cobro</button></div></form>');
}

/* Turnos fijos (CU09) */
VISTAS.turnos = function () {
  const hoy = jornadaHoy(), horas = horasDelDia(), cans = canchasActivas();
  const tfs = DB.turnosFijos.slice().sort((a, b) => (a.fecha_baja ? 1 : 0) - (b.fecha_baja ? 1 : 0) || b.id_turno_fijo - a.id_turno_fijo);
  let h = '<h1>Turnos fijos</h1><section class="panel"><h2>Registrar turno fijo semanal</h2><form data-form="turnoFijo" novalidate>' + buscadorCliente() +
    '<div class="grid-form"><div class="campo"><label for="tf-cancha">Cancha</label><select id="tf-cancha" name="cancha">' + cans.map(c => '<option value="' + c.id_cancha + '">' + esc(c.nombre) + '</option>').join('') + '</select></div>' +
    '<div class="campo"><label for="tf-dia">Día de la semana</label><select id="tf-dia" name="dia">' + ORDEN_DIAS.map(d => '<option value="' + d + '">' + DIAS[d] + '</option>').join('') + '</select></div>' +
    '<div class="campo"><label for="tf-hora">Hora</label><select id="tf-hora" name="hora">' + horas.map(x => '<option>' + x + '</option>').join('') + '</select></div>' +
    '<div class="campo"><label for="tf-hasta">Se repite hasta</label><input id="tf-hasta" name="hasta" type="date" min="' + hoy + '"></div></div>' +
    '<p class="ayuda">Se crea una reserva por semana con el precio vigente de cada fecha, todas pendientes de seña. El cliente paga cada seña desde su cuenta.</p>' +
    (ui.tfError ? '<p class="error" role="alert">' + esc(ui.tfError) + '</p>' : '') +
    (ui.tfConflictos ? '<ul class="conflictos">' + ui.tfConflictos.map(c => '<li><b>' + esc(fmtFechaLarga(c.fecha)) + '</b>: ' + esc(c.motivo) + '</li>').join('') + '</ul>' : '') +
    '<div class="acciones"><button class="primary" type="submit">Verificar y crear turno fijo</button></div></form></section>' +
    '<h2 class="sec-t">Turnos fijos registrados</h2>';
  if (!tfs.length) return h + vacio('No hay turnos fijos registrados');
  return h + '<div class="res-lista">' + tfs.map(t => {
    const cli = clienteDe(t.id_cliente), can = canchaDe(t.id_cancha), rs = DB.reservas.filter(r => r.id_turno_fijo === t.id_turno_fijo);
    const fut = rs.filter(r => (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && inicioDe(r.fecha, r.hora).getTime() > Date.now()).length;
    const ult = rs.map(r => r.fecha).sort().pop();
    return '<article class="res-card"><div class="res-head"><div><h3>' + DIAS[t.dia_semana] + ' ' + t.hora + ' - ' + esc(can.nombre) + '</h3><p>' + esc(cli.nombre) + ', tel. ' + esc(cli.telefono) + '</p></div><span class="badge ' + (t.fecha_baja ? 'e-lib' : 'e-conf') + '">' + (t.fecha_baja ? 'Dado de baja' : 'Activo') + '</span></div>' +
      '<dl class="res-datos"><div><dt>Alta</dt><dd>' + esc(t.fecha_alta.split('-').reverse().join('/')) + '</dd></div><div><dt>Baja</dt><dd>' + (t.fecha_baja ? esc(t.fecha_baja.split('-').reverse().join('/')) : '-') + '</dd></div><div><dt>Reservas futuras activas</dt><dd>' + fut + '</dd></div><div><dt>Última fecha generada</dt><dd>' + (ult ? esc(ult.split('-').reverse().join('/')) : '-') + '</dd></div></dl>' +
      (t.fecha_baja ? '' : '<div class="acciones"><button class="peligro chico" data-act="bajaTF" data-id="' + t.id_turno_fijo + '">Dar de baja</button></div>') + '</article>';
  }).join('') + '</div>';
};

/* Tarifas (CU08 / RF12) */
VISTAS.tarifas = function () {
  const cans = canchasActivas();
  if (!cans.length) return '<h1>Tarifas</h1>' + vacio('No hay canchas', 'Primero dá de alta una cancha.');
  if (!ui.tarifaCancha || !cans.some(c => c.id_cancha === ui.tarifaCancha)) ui.tarifaCancha = cans[0].id_cancha;
  const k = C();
  return '<h1>Tarifas</h1><section class="panel"><form data-form="tarifas" novalidate><div class="campo corto"><label for="t-cancha">Cancha</label><select id="t-cancha" data-change="tarifaCancha">' + cans.map(c => '<option value="' + c.id_cancha + '"' + (c.id_cancha === ui.tarifaCancha ? ' selected' : '') + '>' + esc(c.nombre) + '</option>').join('') + '</select></div>' +
    '<p class="sub">Precio del turno según día y franja. Franja nocturna: desde las ' + (k.noct || 'sin definir') + ' hasta el cierre. Si dejás un precio vacío, ese turno no se puede reservar.</p>' +
    '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Día</th><th>Diurna</th><th>Nocturna</th></tr></thead><tbody>' + ORDEN_DIAS.map(d => {
      const f = fr => { const t = DB.tarifas.find(x => x.id_cancha === ui.tarifaCancha && x.dia_semana === d && x.franja === fr); return '<input type="number" min="1" step="0.01" inputmode="decimal" name="p_' + d + '_' + fr + '" aria-label="' + DIAS[d] + ' ' + fr + '" value="' + (t ? t.precio : '') + '">'; };
      return '<tr><th scope="row">' + DIAS[d] + '</th><td>' + f('diurna') + '</td><td>' + f('nocturna') + '</td></tr>';
    }).join('') + '</tbody></table></div><p class="error" id="form-error" role="alert"></p><div class="acciones"><button class="primary" type="submit">Guardar tarifas</button></div></form></section>';
};

/* Horarios, duración y plazos (CU08 / RF12) */
VISTAS.config = function () {
  const c = DB.config;
  return '<h1>Horarios y duración</h1><section class="panel"><form data-form="config" novalidate><div class="grid-form">' +
    '<div class="campo"><label for="c-ap">Horario de apertura</label><input id="c-ap" name="horaApertura" type="time" value="' + esc(c.horaApertura) + '" required></div>' +
    '<div class="campo"><label for="c-ci">Horario de cierre</label><input id="c-ci" name="horaCierre" type="time" value="' + esc(c.horaCierre) + '" required><p class="ayuda">Un cierre menor a la apertura es del día siguiente (01:00 = una de la madrugada).</p></div>' +
    '<div class="campo"><label for="c-du">Duración del turno (minutos)</label><input id="c-du" name="duracionMin" type="number" min="15" max="240" step="1" value="' + c.duracionMin + '" required><p class="ayuda">Por defecto 60 minutos (una hora).</p></div>' +
    '<div class="campo"><label for="c-no">Inicio de la franja nocturna' + '' + '</label><input id="c-no" name="horaNocturna" type="time" value="' + esc(c.horaNocturna || '') + '" required><p class="ayuda">Los turnos desde esta hora hasta el cierre usan la tarifa nocturna. Parámetro configurable (RF12).</p></div>' +
    '<div class="campo"><label for="c-pl">Plazo para pagar la seña (minutos)' + '' + '</label><input id="c-pl" name="plazoSenaMin" type="number" min="1" step="1" value="' + (c.plazoSenaMin || '') + '" required><p class="ayuda">Pasado este plazo desde la reserva, el turno se libera. Parámetro configurable (RF12).</p></div></div>' +
    '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button class="primary" type="submit">Guardar configuración</button></div></form></section>';
};

/* Bloqueos por mantenimiento (RF11) */
VISTAS.bloqueos = function () {
  const cans = canchasActivas(), horas = horasDelDia(), hoy = jornadaHoy();
  const lista = DB.bloqueos.filter(b => b.fecha >= hoy).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id_cancha - b.id_cancha || opMin(a.hora) - opMin(b.hora));
  return '<h1>Bloqueos por mantenimiento</h1><section class="panel"><form data-form="bloqueo" novalidate><div class="grid-form">' +
    '<div class="campo"><label for="b-can">Cancha</label><select id="b-can" name="cancha">' + cans.map(c => '<option value="' + c.id_cancha + '">' + esc(c.nombre) + '</option>').join('') + '</select></div>' +
    '<div class="campo"><label for="b-fe">Fecha</label><input id="b-fe" name="fecha" type="date" min="' + hoy + '" value="' + hoy + '"></div>' +
    '<div class="campo"><label for="b-de">Desde</label><select id="b-de" name="desde">' + horas.map(x => '<option>' + x + '</option>').join('') + '</select></div>' +
    '<div class="campo"><label for="b-ha">Hasta (turno inclusive)</label><select id="b-ha" name="hasta">' + horas.map((x, i) => '<option' + (i === horas.length - 1 ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div></div>' +
    '<div class="campo"><label for="b-mo">Motivo</label><input id="b-mo" name="motivo" placeholder="Ej.: Mantenimiento del césped" required></div><p class="error" id="form-error" role="alert"></p>' +
    '<div class="acciones"><button class="primary" type="submit">Bloquear cancha</button></div></form></section><h2 class="sec-t">Bloqueos vigentes</h2>' +
    (lista.length ? '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Fecha</th><th>Hora</th><th>Cancha</th><th>Motivo</th><th></th></tr></thead><tbody>' + lista.map(b => '<tr><td>' + esc(fmtFechaLarga(b.fecha)) + '</td><td>' + b.hora + ' a ' + horaFin(b.hora) + '</td><td>' + esc(canchaDe(b.id_cancha).nombre) + '</td><td>' + esc(b.motivo) + '</td><td><button class="sec chico" data-act="quitarBloqueo" data-id="' + b.id_bloqueo + '">Quitar</button></td></tr>').join('') + '</tbody></table></div>' : vacio('No hay bloqueos vigentes'));
};

/* Reportes (CU11 / RF15) */
VISTAS.reportes = function () {
  const hoy = jornadaHoy();
  if (!ui.repDesde) { ui.repDesde = addDias(hoy, -30); ui.repHasta = hoy; }
  const d = ui.repDesde, hs = ui.repHasta;
  let h = '<h1>Reportes</h1><section class="panel"><div class="grid-form"><div class="campo"><label for="rep-d">Desde</label><input id="rep-d" type="date" value="' + d + '" data-change="repDesde"></div><div class="campo"><label for="rep-h">Hasta</label><input id="rep-h" type="date" value="' + hs + '" data-change="repHasta"></div></div></section>';
  if (d > hs) return h + vacio('El rango de fechas no es válido', 'La fecha "Desde" no puede ser posterior a "Hasta".');
  const oc = reporteOcupacion(d, hs);
  h += '<section class="panel"><h2>Ocupación por cancha y horario</h2><p class="sub">Turnos confirmados, realizados o con ausencia, en ' + oc.dias + ' día(s). Entre paréntesis, el porcentaje de los días del rango.</p>' +
    '<div class="tabla-wrap"><table class="tabla calor"><thead><tr><th>Horario</th>' + oc.canchas.map(c => '<th>' + esc(c.nombre) + '</th>').join('') + '</tr></thead><tbody>' +
    oc.filas.map(f => '<tr><th scope="row">' + f.hora + '</th>' + oc.canchas.map(c => { const n = f.celdas[c.id_cancha] || 0, p = Math.round(n * 100 / oc.dias); return '<td style="--i:' + Math.min(1, p / 100).toFixed(2) + '">' + n + ' <small>(' + p + ' %)</small></td>'; }).join('') + '</tr>').join('') +
    '</tbody><tfoot><tr><th>Total</th>' + oc.canchas.map(c => '<td><b>' + oc.totales[c.id_cancha] + '</b> <small>(' + Math.round(oc.totales[c.id_cancha] * 100 / oc.turnosPorCancha) + ' %)</small></td>').join('') + '</tr></tfoot></table></div></section>';
  const ing = reporteIngresos(d, hs), dias = Object.keys(ing.porDia).sort(), meses = Object.keys(ing.porMes).sort();
  const maxD = Math.max.apply(null, dias.map(k => ing.porDia[k]).concat([1])), maxM = Math.max.apply(null, meses.map(k => ing.porMes[k]).concat([1]));
  h += '<section class="panel"><h2>Ingresos por día y por mes</h2><p class="sub">Dinero cobrado (señas y saldos) en el rango. El saldo a favor aplicado no cuenta como ingreso nuevo. Total: <b>' + money(ing.total) + '</b></p>';
  if (!dias.length) h += vacio('No hay cobros en el rango');
  else {
    h += '<div class="doble"><div><h3>Por mes</h3>' + meses.map(k => '<div class="barra"><span>' + k.split('-').reverse().join('/') + '</span><i style="width:' + Math.max(2, ing.porMes[k] * 100 / maxM) + '%"></i><b>' + money(ing.porMes[k]) + '</b></div>').join('') + '</div>' +
      '<div><h3>Por día</h3><div class="scroll-v">' + dias.map(k => '<div class="barra"><span>' + k.split('-').reverse().join('/') + '</span><i style="width:' + Math.max(2, ing.porDia[k] * 100 / maxD) + '%"></i><b>' + money(ing.porDia[k]) + '</b></div>').join('') + '</div></div></div>';
  }
  h += '</section>';
  const cl = reporteClientes(d, hs);
  h += '<section class="panel"><h2>Cancelaciones y ausencias por cliente</h2>' + (cl.length ? '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Cliente</th><th>Teléfono</th><th>Cancelaciones con saldo a favor</th><th>Cancelaciones sin saldo</th><th>Ausencias</th></tr></thead><tbody>' +
    cl.map(x => '<tr><td>' + esc(x.cliente.nombre) + '</td><td>' + esc(x.cliente.telefono) + '</td><td>' + x.ccs + '</td><td>' + x.css + '</td><td>' + x.aus + '</td></tr>').join('') + '</tbody></table></div>' : vacio('No hay cancelaciones ni ausencias en el rango')) + '</section>';
  return h;
};

/* Correos simulados (RF14 / CU10) */
VISTAS.correos = function () {
  const lista = DB.correos.filter(c => sesion.rol === 'administrador' || c.id_cliente === sesion.id).sort((a, b) => b.fecha.localeCompare(a.fecha));
  return '<h1>' + (sesion.rol === 'cliente' ? 'Mis correos' : 'Correos simulados') + '</h1><p class="sub">Simulación: ningún correo se envía de verdad. Acá se ven los mensajes que el sistema habría enviado.</p>' +
    (lista.length ? '<div class="res-lista">' + lista.map(c => '<details class="correo"><summary><span class="badge ' + (c.tipo === 'confirmacion' ? 'e-conf' : 'e-pend') + '">' + (c.tipo === 'confirmacion' ? 'Confirmación' : 'Recordatorio') + '</span> ' + esc(c.asunto) + '<small>' + esc(fmtFechaHora(c.fecha)) + (sesion.rol === 'administrador' ? ' - para ' + esc(c.para) : '') + '</small></summary><pre>' + esc(c.cuerpo) + '</pre></details>').join('') + '</div>' : vacio('Todavía no hay correos', 'Se generan al confirmar una reserva y el día del turno.'));
};

/* ==========================================================================
   ACCIONES, FORMULARIOS Y ARRANQUE
   ========================================================================== */
function confirmar(titulo, texto, boton, fn, peligro) {
  ui.confirmFn = fn;
  abrirModal(titulo, '<p>' + texto + '</p><div class="acciones"><button class="sec" data-act="cerrarModal">Volver</button><button class="' + (peligro ? 'peligro' : 'primary') + '" data-act="confirmOk">' + esc(boton) + '</button></div>');
}
const fmtDur = h => { const m = Math.max(0, Math.round(h * 60)); return Math.floor(m / 60) + ' h ' + pad2(m % 60) + ' min'; };
function irA(vista) { ui.vista = vista; ui.tfError = null; ui.tfConflictos = null; render(); window.scrollTo(0, 0); }

/* ----- Pago de seña con Mercado Pago simulado (CU04) ----- */
function abrirPago(id) {
  exigir('cliente');
  liberarVencidas();
  const r = reservaDe(id);
  if (!r || r.id_cliente !== sesion.id) return aviso('La reserva no existe.', 'error');
  if (r.estado !== ESTADOS.PEND) { render(); return aviso(r.estado === ESTADOS.LIB ? 'El plazo para pagar la seña venció y el turno fue liberado.' : 'La reserva no está pendiente de seña.', 'error'); }
  ui.pagoId = id; ui.mpBusy = false;
  const plan = planSena(r), can = canchaDe(r.id_cancha);
  const resumen = '<dl class="resumen"><div><dt>Turno</dt><dd>' + esc(can.nombre) + ', ' + esc(fmtFechaLarga(r.fecha)) + ' ' + r.hora + '</dd></div><div><dt>Precio del turno</dt><dd>' + money(r.precio) + '</dd></div><div><dt>Seña (50 %)</dt><dd>' + money(plan.sena) + '</dd></div>' +
    (plan.aplicado > 0 ? '<div><dt>Saldo a favor que se descuenta</dt><dd>- ' + money(plan.aplicado) + '</dd></div>' : '') + '<div class="dest"><dt>A pagar</dt><dd>' + money(plan.aPagar) + '</dd></div></dl>';
  if (plan.aPagar <= 0) abrirModal('Pagar seña con saldo a favor', resumen + '<p class="nota ok">Tu saldo a favor cubre toda la seña: no hace falta pagar con Mercado Pago.</p><div class="acciones"><button class="sec" data-act="cerrarModal">Volver</button><button class="primary" data-act="mpResultado" data-res="aprobado">Confirmar con saldo a favor</button></div>');
  else abrirModal('Mercado Pago (simulación)', '<div class="mp"><div class="mp-marca">Mercado Pago <small>simulación</small></div>' + resumen +
    '<p class="ayuda">Esto es una simulación: no se conecta con Mercado Pago, no se piden ni se guardan datos de tarjeta. Elegí el resultado que querés probar.</p>' +
    '<div class="acciones"><button class="sec" data-act="cerrarModal">Cancelar</button><button class="peligro" data-act="mpResultado" data-res="rechazado">Simular pago rechazado</button><button class="primary" data-act="mpResultado" data-res="aprobado">Simular pago aprobado</button></div></div>');
}
function ejecutarPago(res) {
  if (ui.mpBusy) return; ui.mpBusy = true;
  const cuerpo = $('#modal-root .modal-body'), plan0 = planSena(reservaDe(ui.pagoId));
  cuerpo.innerHTML = '<div class="procesando" role="status"><span class="spinner"></span><p>' + (plan0.aPagar > 0 ? 'Enviando el pedido de pago a Mercado Pago (simulado)...' : 'Registrando el pago con saldo a favor...') + '</p></div>';
  setTimeout(() => {
    ui.mpBusy = false;
    const out = pagarSena(ui.pagoId, res), cuerpo2 = $('#modal-root .modal-body');
    if (!cuerpo2) return;
    if (out.ok) {
      const op = 'MP-SIM-' + String(Math.floor(Math.random() * 90000000) + 10000000);
      cuerpo2.innerHTML = '<div class="resultado ok"><h3>' + (out.plan.aPagar > 0 ? 'Pago aprobado' : 'Seña pagada con saldo a favor') + '</h3>' + (out.plan.aPagar > 0 ? '<p>Operación ' + op + ' (simulada) por ' + money(out.plan.aPagar) + '.</p>' : '') + (out.plan.aplicado > 0 ? '<p>Saldo a favor aplicado: ' + money(out.plan.aplicado) + '.</p>' : '') + '<p>Tu reserva quedó <strong>confirmada</strong>.</p></div><div class="acciones"><button class="primary" data-act="cerrarModal">Listo</button></div>';
      avisoCorreo(out.mail);
    } else if (out.rechazado) {
      cuerpo2.innerHTML = '<div class="resultado mal"><h3>Pago rechazado</h3><p>' + esc(out.error) + '</p></div><div class="acciones"><button class="sec" data-act="cerrarModal">Cerrar</button><button class="primary" data-act="reintentarPago">Reintentar</button></div>';
    } else {
      cuerpo2.innerHTML = '<div class="resultado mal"><h3>No se pudo pagar</h3><p>' + esc(out.error) + '</p></div><div class="acciones"><button class="primary" data-act="cerrarModal">Cerrar</button></div>';
    }
    render();
  }, 900);
}

/* ----- Cancelación (CU05) ----- */
function abrirCancelar(id) {
  exigir('cliente');
  liberarVencidas();
  const r = reservaDe(id);
  if (!r || r.id_cliente !== sesion.id || r.estado !== ESTADOS.CONF) return aviso('Solo se pueden cancelar reservas confirmadas.', 'error');
  const p = previewCancelacion(r), can = canchaDe(r.id_cancha);
  ui.cancelId = id;
  abrirModal('Cancelar reserva', '<p class="sub">' + esc(can.nombre) + ', ' + esc(fmtFechaLarga(r.fecha)) + ' ' + r.hora + '</p><p>Faltan <strong>' + fmtDur(p.horas) + '</strong> para el turno.</p>' +
    (p.conSaldo ? '<p class="nota ok">Cancelás con 24 horas o más de anticipación: tu seña de <strong>' + money(p.sena) + '</strong> queda como saldo a favor, sin vencimiento. La reserva queda como "Cancelada con saldo a favor".</p>' :
      '<p class="nota alerta">Cancelás con menos de 24 horas: <strong>perdés la seña de ' + money(p.sena) + '</strong>. La reserva queda como "Cancelada sin saldo".</p>') +
    '<div class="acciones"><button class="sec" data-act="cerrarModal">No cancelar</button><button class="peligro" data-act="cancelarOk">Confirmar cancelación</button></div>');
}

/* ----- Altas y modificaciones de canchas ----- */
function modalCancha(id) {
  const c = id ? canchaDe(id) : { nombre: '', superficie: 'Césped sintético', techada: false };
  abrirModal(id ? 'Modificar cancha' : 'Dar de alta una cancha', '<form data-form="cancha" data-id="' + (id || '') + '" novalidate><div class="campo"><label for="k-nom">Nombre</label><input id="k-nom" name="nombre" value="' + esc(c.nombre) + '" required></div>' +
    '<div class="campo"><label for="k-sup">Superficie</label><input id="k-sup" name="superficie" value="' + esc(c.superficie) + '" required></div>' +
    '<label class="check"><input type="checkbox" name="techada"' + (c.techada ? ' checked' : '') + '> Cancha techada</label>' + (id ? '' : '<p class="ayuda">Después de crearla, cargá sus precios en Tarifas. Sin tarifa, sus turnos no se pueden reservar.</p>') +
    '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="button" class="sec" data-act="cerrarModal">Cancelar</button><button class="primary" type="submit">Guardar</button></div></form>');
}

/* ----- Despachador de clics ----- */
const ACT = {
  overlay() { cerrarModal(); },
  cerrarModal() { cerrarModal(); },
  confirmOk() { const fn = ui.confirmFn; ui.confirmFn = null; cerrarModal(); if (fn) fn(); },
  authTab(t) { ui.authTab = t.dataset.tab; render(); },
  nav(t) { if (!NAV[sesion.rol].some(i => i[0] === t.dataset.vista)) return aviso('No tenés permiso para ver esa sección.', 'error'); if (t.dataset.vista === 'reservar') ui.wiz = { paso: 1, fecha: null, idCancha: null, hora: null, idReserva: null }; irA(t.dataset.vista); },
  logout() { cerrarSesion(); ui.authTab = 'login'; ui.vista = null; ui.wiz = { paso: 1, fecha: null, idCancha: null, hora: null, idReserva: null }; ui.dispFecha = ui.agendaFecha = null; render(); },
  mover(t) {
    const k = t.dataset.clave, dlt = Number(t.dataset.delta);
    if (k === 'disp') ui.dispFecha = addDias(ui.dispFecha, dlt);
    else if (k === 'agenda') ui.agendaFecha = addDias(ui.agendaFecha, dlt);
    else if (k === 'wiz') { const nf = addDias(ui.wiz.fecha || jornadaHoy(), dlt); ui.wiz.fecha = nf < jornadaHoy() ? jornadaHoy() : nf; }
    render();
  },
  wizHoy() { ui.wiz.fecha = jornadaHoy(); ui.wiz.paso = 2; render(); },
  wizManana() { ui.wiz.fecha = addDias(jornadaHoy(), 1); ui.wiz.paso = 2; render(); },
  wizFecha() {
    const v = ($('[data-clave="wiz"][data-change="fecha"]') || {}).value;
    if (!v) return aviso('Elegí una fecha.', 'error');
    if (v < jornadaHoy()) return aviso('Elegí una fecha de hoy en adelante.', 'error');
    ui.wiz.fecha = v; ui.wiz.paso = 2; render();
  },
  wizPaso(t) { ui.wiz.paso = Number(t.dataset.paso); render(); },
  wizNueva() { ui.wiz = { paso: 1, fecha: null, idCancha: null, hora: null, idReserva: null }; render(); },
  pick(t) {
    const idCancha = Number(t.dataset.cancha), hora = t.dataset.hora;
    if (sesion.rol === 'cliente') {
      const e = validarSlot(idCancha, ui.wiz.fecha, hora);
      if (e) { aviso(e + ' Elegí otro turno.', 'error'); return render(); }
      ui.wiz.idCancha = idCancha; ui.wiz.hora = hora; ui.wiz.paso = 3; render();
    } else {
      exigir('empleado', 'administrador');
      const e = validarSlot(idCancha, ui.dispFecha, hora);
      if (e) { aviso(e, 'error'); return render(); }
      modalCargarReserva(idCancha, hora);
    }
  },
  wizConfirmar() {
    const w = ui.wiz, out = crearReservaCliente(w.idCancha, w.fecha, w.hora);
    if (!out.ok) { aviso(out.error + ' Elegí otro turno.', 'error'); w.paso = 2; return render(); }
    w.idReserva = out.reserva.id_reserva; w.paso = 4; render();
  },
  pagar(t) { abrirPago(Number(t.dataset.id)); },
  mpResultado(t) { ejecutarPago(t.dataset.res); },
  reintentarPago() { cerrarModal(); abrirPago(ui.pagoId); },
  cancelar(t) { abrirCancelar(Number(t.dataset.id)); },
  cancelarOk() {
    const out = cancelarReserva(ui.cancelId); cerrarModal();
    if (!out.ok) aviso(out.error, 'error');
    else aviso(out.resultado.conSaldo ? 'Reserva cancelada. ' + money(out.resultado.sena) + ' quedaron como saldo a favor.' : 'Reserva cancelada. Se perdió la seña.', out.resultado.conSaldo ? 'ok' : 'error');
    render();
  },
  misTab(t) { ui.misTab = t.dataset.tab; render(); },
  cobrar(t) { exigir('empleado', 'administrador'); modalCobrar(Number(t.dataset.id)); },
  ausente(t) {
    const id = Number(t.dataset.id), r = reservaDe(id), cli = clienteDe(r.id_cliente);
    confirmar('Marcar ausente', 'El grupo de <strong>' + esc(cli.nombre) + '</strong> no se presentó. La seña no se devuelve y la ausencia se suma al reporte por cliente.', 'Marcar ausente', () => {
      const out = registrarAusente(id); aviso(out.ok ? 'Reserva marcada como ausente.' : out.error, out.ok ? 'ok' : 'error'); render();
    }, true);
  },
  bajaTF(t) {
    const id = Number(t.dataset.id);
    confirmar('Dar de baja el turno fijo', 'Se cancelan las reservas futuras que todavía no se jugaron (las confirmadas siguen la política de 24 horas) y se registra la fecha de baja.', 'Dar de baja', () => {
      const out = bajaTurnoFijo(id);
      aviso(out.ok ? 'Turno fijo dado de baja. Reservas liberadas: ' + out.liberadas + '. Canceladas con saldo a favor: ' + out.conSaldo + '. Canceladas sin saldo: ' + out.sinSaldo + '.' : out.error, out.ok ? 'ok' : 'error'); render();
    }, true);
  },
  nuevaCancha() { exigir('administrador'); modalCancha(null); },
  editarCancha(t) { exigir('administrador'); modalCancha(Number(t.dataset.id)); },
  bajaCancha(t) {
    exigir('administrador');
    const id = Number(t.dataset.id), c = canchaDe(id);
    confirmar('Dar de baja la cancha', 'La cancha <strong>' + esc(c.nombre) + '</strong> deja de aparecer para reservar. Se conserva el historial.', 'Dar de baja', () => { const out = bajaCancha(id); aviso(out.ok ? 'Cancha dada de baja.' : out.error, out.ok ? 'ok' : 'error'); render(); }, true);
  },
  quitarBloqueo(t) { const out = quitarBloqueo(Number(t.dataset.id)); aviso(out.ok ? 'Bloqueo quitado.' : out.error, out.ok ? 'ok' : 'error'); render(); },
  elegirCliente(t) {
    ui.clienteSel = Number(t.dataset.id); const c = clienteDe(ui.clienteSel);
    $('#sel-buscador').innerHTML = 'Cliente elegido: <strong>' + esc(c.nombre) + '</strong> - ' + esc(c.telefono);
    $('#res-buscador').innerHTML = ''; $('#buscar-cliente').value = '';
  }
};
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  if (t.dataset.act === 'overlay' && e.target !== t) return;
  try { ACT[t.dataset.act](t, e); } catch (err) { aviso(err.message, 'error'); }
});

/* ----- Cambios en campos ----- */
document.addEventListener('change', e => {
  const t = e.target.closest('[data-change]');
  if (!t) return;
  const k = t.dataset.change;
  if (k === 'fecha') {
    if (!t.value) return;
    const c = t.dataset.clave;
    if (c === 'disp') ui.dispFecha = t.value; else if (c === 'agenda') ui.agendaFecha = t.value; else if (c === 'wiz') { ui.wiz.fecha = t.value; return; }
    render();
  } else if (k === 'tarifaCancha') { ui.tarifaCancha = Number(t.value); render(); }
  else if (k === 'repDesde') { if (t.value) { ui.repDesde = t.value; render(); } }
  else if (k === 'repHasta') { if (t.value) { ui.repHasta = t.value; render(); } }
});
document.addEventListener('input', e => {
  const t = e.target.closest('[data-input="buscarCliente"]');
  if (!t) return;
  const q = normaliza(t.value).trim(), box = $('#res-buscador');
  if (!q) { box.innerHTML = ''; return; }
  const m = DB.clientes.filter(c => normaliza(c.nombre + ' ' + c.telefono + ' ' + c.correo).indexOf(q) >= 0).slice(0, 8);
  box.innerHTML = m.length ? m.map(c => '<button type="button" class="res-item" role="option" data-act="elegirCliente" data-id="' + c.id_cliente + '"><b>' + esc(c.nombre) + '</b><small>' + esc(c.telefono) + ' - ' + esc(c.correo) + '</small></button>').join('') : '<p class="ayuda">No hay clientes con esos datos. El cliente debe registrarse desde el sitio.</p>';
});

/* ----- Formularios ----- */
const datosForm = f => { const o = {}; $$('input,select,textarea', f).forEach(i => { if (!i.name) return; o[i.name] = i.type === 'checkbox' ? i.checked : i.value; }); return o; };
const errorForm = (msg, f) => { const e = (f && $('#form-error', f)) || $('#form-error') || $('#auth-error'); if (e) e.textContent = msg || ''; };
function ingresarAlSistema() {
  ui.vista = null; render(); window.scrollTo(0, 0);
  procesarRecordatorios().forEach(m => { if (sesion && sesion.rol === 'cliente' && m.id_cliente === sesion.id) avisoCorreo(m); });
}
const FORMS = {
  login(f) {
    const d = datosForm(f), out = iniciarSesion(d.ident, d.clave);
    if (!out.ok) return errorForm(out.error);
    ingresarAlSistema();
  },
  registro(f) {
    const d = datosForm(f), out = registrarCliente(d);
    if (!out.ok) return errorForm(out.error);
    sesion = { rol: 'cliente', id: out.cliente.id_cliente }; guardarSesion(); ingresarAlSistema();
    aviso('Cuenta creada. Ya podés reservar un turno.');
  },
  cargarReserva(f) {
    const d = datosForm(f);
    if (!ui.clienteSel) return errorForm('Buscá y elegí un cliente existente.', f);
    const out = crearReservaPersonal(ui.clienteSel, ui.carga.idCancha, ui.dispFecha, ui.carga.hora, d.canal);
    if (!out.ok) { errorForm(out.error, f); return render(); }
    cerrarModal(); aviso('Reserva cargada (' + d.canal + '). Queda pendiente de seña: el cliente la paga desde su cuenta.'); render();
  },
  cobrar(f) {
    const d = datosForm(f), out = registrarPresenteYCobro(Number(f.dataset.id), d.medio);
    if (!out.ok) return errorForm(out.error, f);
    cerrarModal(); aviso('Cobro registrado. La reserva quedó como Realizada.'); render();
  },
  turnoFijo(f) {
    const d = datosForm(f);
    ui.tfForm = d; ui.tfError = null; ui.tfConflictos = null;
    if (!ui.clienteSel) ui.tfError = 'Buscá y elegí un cliente existente.';
    else {
      const out = crearTurnoFijo({ idCliente: ui.clienteSel, idCancha: Number(d.cancha), dia: Number(d.dia), hora: d.hora, hasta: d.hasta });
      if (out.ok) { ui.tfForm = null; ui.clienteSel = null; render(); return aviso('Turno fijo creado: ' + out.cantidad + ' reservas semanales pendientes de seña.'); }
      ui.tfError = out.error; ui.tfConflictos = out.conflictos || null;
    }
    render(); aplicarTfForm();
  },
  tarifas(f) {
    const precios = {};
    $$('input[name^="p_"]', f).forEach(i => { const p = i.name.split('_'); precios[p[1] + '|' + p[2]] = i.value === '' ? null : Number(i.value); });
    const out = guardarTarifas(ui.tarifaCancha, precios);
    if (!out.ok) return errorForm(out.error, f);
    aviso('Tarifas guardadas.'); render();
  },
  config(f) {
    const out = guardarConfig(datosForm(f));
    if (!out.ok) return errorForm(out.error, f);
    aviso('Configuración guardada.'); render();
  },
  bloqueo(f) {
    const d = datosForm(f), out = crearBloqueos({ idCancha: Number(d.cancha), fecha: d.fecha, desde: d.desde, hasta: d.hasta, motivo: d.motivo });
    if (!out.ok) return errorForm(out.error, f);
    aviso('Bloqueo creado (' + out.cantidad + ' turno/s).'); render();
  },
  cancha(f) {
    const d = datosForm(f), out = guardarCancha({ id: f.dataset.id ? Number(f.dataset.id) : null, nombre: d.nombre, superficie: d.superficie, techada: d.techada });
    if (!out.ok) return errorForm(out.error, f);
    cerrarModal(); aviso('Cancha guardada.'); render();
  }
};
function aplicarTfForm() {
  const f = $('[data-form="turnoFijo"]'), d = ui.tfForm;
  if (!f || !d) return;
  ['cancha', 'dia', 'hora', 'hasta'].forEach(k => { const i = $('[name="' + k + '"]', f); if (i && d[k] != null) i.value = d[k]; });
}
document.addEventListener('submit', e => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  try { FORMS[f.dataset.form](f); } catch (err) { aviso(err.message, 'error'); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && modalAbierto()) cerrarModal(); });

/* ----- Temporizador (liberación de señas y recordatorios) ----- */
function tick() {
  if (!DB.config) return;
  const n = liberarVencidas(), mails = procesarRecordatorios();
  mails.forEach(m => { if (sesion && sesion.rol === 'cliente' && m.id_cliente === sesion.id) avisoCorreo(m); });
  const ae = document.activeElement, escribiendo = ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName);
  if ((n || mails.length) && sesion && !modalAbierto() && !escribiendo) render();
}

/* ----- Arranque ----- */
function iniciar() {
  cargarDB();
  if (!DB.meta || !DB.config) sembrarDemo();
  restaurarSesion();
  liberarVencidas();
  procesarRecordatorios();
  render();
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  window.addEventListener('storage', ev => {
    if (!ev.key || ev.key.indexOf(PREFIX) !== 0) return;
    cargarDB(); restaurarSesion();
    if (!modalAbierto()) render();
  });
}
iniciar();
})();
