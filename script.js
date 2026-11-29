/* ==========================================================================
   Club De Fútbol - Sistema web de reservas de canchas de fútbol 5
   Implementación del documento "Requerimientos - Reservas de canchas de
   fútbol 5" (modelo en cascada). HTML5 + CSS3 + JavaScript puro.
   Persistencia: localStorage (solo en este navegador y dispositivo).
   Mercado Pago: SIMULADO en esta primera versión. El sistema no envía
   correos ni SMS: los avisos se muestran dentro de la página (RF14).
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
const DURACION_MIN = 60;         // RN01: cada turno dura una hora
const SEMANAS_FIJO = 4;          // RF13: reservas creadas por adelantado de cada turno fijo
const HORAS_SENA_FIJO = 24;      // RF06: la seña de un turno fijo vence 24 h antes
const PIN_INTENTOS = 5;          // RNF04
const PIN_ESPERA_MIN = 15;       // RNF04
const SESION_DIAS = 90;          // RF18
const JUGADORES = 10;            // RF19: precio por jugador
const DIAS_A_LA_VISTA = 14;
const TEXTO_POLITICA = 'Si cancelás con 24 h o más de anticipación, la seña te queda como saldo a favor. Con menos de 24 h, la perdés.';
const PBKDF2_ITER = 10000;
const COLORES = [['var(--c1)', '#fff'], ['var(--c2)', 'var(--tx)'], ['var(--c3)', '#fff'], ['var(--c4)', '#fff']];

/* ===================== Utilidades generales ===================== */
const pad2 = n => String(n).padStart(2, '0');
const round2 = n => Math.round(n * 100) / 100;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Espacio duro: el monto no se corta en dos líneas.
const money = n => '$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: Number.isInteger(Number(n || 0)) ? 0 : 2, maximumFractionDigits: 2 });
const milCorto = n => '$ ' + (n / 1000).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' mil';
const fmtFecha = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const parseFecha = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const addDias = (s, n) => { const d = parseFecha(s); d.setDate(d.getDate() + n); return fmtFecha(d); };
const diaSemana = s => parseFecha(s).getDay();
const fmtFechaLarga = s => DIAS[diaSemana(s)] + ' ' + s.split('-').reverse().join('/');
const toMin = h => { const p = h.split(':').map(Number); return p[0] * 60 + p[1]; };
const minToHora = m => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
const horaDe = d => pad2(d.getHours()) + ':' + pad2(d.getMinutes());
const normaliza = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const soloDig = s => String(s == null ? '' : s).replace(/\D/g, '');
const dniLindo = d => String(d || '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const telLindo = t => (t && t.length >= 10 ? t.slice(0, 3) + ' ' + t.slice(3, 6) + '-' + t.slice(6) : t || '');

/* ===================== Almacenamiento (localStorage) ===================== */
const PREFIX = 'sr6.';
const COLECCIONES = ['clientes', 'personal', 'canchas', 'tarifas', 'reservas', 'pagos', 'turnosFijos', 'bloqueos', 'avisos', 'esperas'];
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

/* ===================== Claves y PIN: PBKDF2-HMAC-SHA256 en JS puro (RNF04) ===================== */
// En JavaScript puro para que funcione igual al abrir index.html con doble clic.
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
function azarBytes(n) {
  const b = new Uint8Array(n);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b);
  else for (let i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256);
  return b;
}
function hashClave(clave) {
  const salt = azarBytes(16);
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
function pinAlAzar() { const b = azarBytes(2); return pad2(Math.floor(((b[0] << 8) | b[1]) % 10000 / 100)) + pad2(((b[0] << 8) | b[1]) % 100); }

/* ===================== Configuración y tiempo ===================== */
function C() {
  const c = DB.config;
  const open = toMin(c.horaApertura);
  let close = toMin(c.horaCierre); if (close <= open) close += 1440;
  return { open, close, dur: DURACION_MIN, noct: c.horaNocturna || null, plazo: c.plazoSenaMin || null };
}
function horasDelDia() { const k = C(), r = []; for (let m = k.open; m + k.dur <= k.close; m += k.dur) r.push(minToHora(m % 1440)); return r; }
function opMin(hora) { let m = toMin(hora); if (m < C().open) m += 1440; return m; }
function inicioDe(fecha, hora) { const d = parseFecha(fecha); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, opMin(hora), 0, 0); }
function finDe(fecha, hora) { return new Date(inicioDe(fecha, hora).getTime() + C().dur * 60000); }
function horaFin(hora) { return minToHora((toMin(hora) + C().dur) % 1440); }
// "Hoy" operativo: los turnos posteriores a medianoche pertenecen a la jornada del día anterior (RF02).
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
function diaAmigable(fecha, mayus) {
  const dif = Math.round((parseFecha(fecha) - parseFecha(jornadaHoy())) / 86400000);
  const p = fecha.split('-');
  const t = dif === 0 ? 'hoy' : dif === 1 ? 'mañana' : dif === -1 ? 'ayer' : DIAS[diaSemana(fecha)].toLowerCase() + ' ' + Number(p[2]) + '/' + Number(p[1]);
  return mayus ? t[0].toUpperCase() + t.slice(1) : t;
}

/* ===================== Búsquedas ===================== */
const clienteDe = id => DB.clientes.find(c => c.id_cliente === id);
const personalDe = id => DB.personal.find(p => p.id_personal === id);
const canchaDe = id => DB.canchas.find(c => c.id_cancha === id);
const reservaDe = id => DB.reservas.find(r => r.id_reserva === id);
const canchasActivas = () => DB.canchas.filter(c => c.activa);
const pagosDe = id => DB.pagos.filter(p => p.id_reserva === id);
const senaDe = precio => round2(precio * PORC_SENA);
const MEDIO_SALDO = 'Saldo a favor';
const senaPagada = r => round2(pagosDe(r.id_reserva).filter(p => p.tipo === 'seña').reduce((a, p) => a + p.monto, 0));
// El uso del saldo a favor queda como un pago propio, con medio "saldo a favor" (casos de uso 9.4 y 9.5).
function registrarPagos(r, tipo, aPagar, medio, aplicado, idPersonal) {
  const fecha = new Date().toISOString();
  if (aplicado > 0) DB.pagos.push({ id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: idPersonal, tipo, monto: aplicado, medio_pago: MEDIO_SALDO, fecha });
  if (aPagar > 0) DB.pagos.push({ id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: idPersonal, tipo, monto: aPagar, medio_pago: medio, fecha });
}
const nombreCompleto = c => c ? c.nombre + ' ' + c.apellido : '';
const colorDe = c => COLORES[(c.id_cancha - 1) % COLORES.length];

/* ===================== Sesión y permisos (RF08, RF18, RNF04) ===================== */
let sesion = null; // { rol: 'cliente'|'empleado'|'administrador', id }
function usuarioActual() {
  if (!sesion) return null;
  return sesion.rol === 'cliente' ? clienteDe(sesion.id) : personalDe(sesion.id);
}
const esPersonal = () => !!sesion && (sesion.rol === 'empleado' || sesion.rol === 'administrador');
const esCliente = () => !!sesion && sesion.rol === 'cliente';
function exigir() {
  const roles = Array.prototype.slice.call(arguments);
  if (!sesion || roles.indexOf(sesion.rol) < 0) throw new Error('No tenés permiso para realizar esta acción.');
}
// El cliente queda conectado en su dispositivo (RF18). El personal, solo mientras la pestaña esté abierta.
function guardarSesion() {
  try {
    localStorage.removeItem(PREFIX + 'sesion'); sessionStorage.removeItem(PREFIX + 'sesion');
    if (!sesion) return;
    const s = JSON.stringify({ rol: sesion.rol, id: sesion.id, ultimo: Date.now() });
    if (sesion.rol === 'cliente') localStorage.setItem(PREFIX + 'sesion', s); else sessionStorage.setItem(PREFIX + 'sesion', s);
  } catch (e) { /* sin almacenamiento */ }
}
function restaurarSesion() {
  sesion = null;
  try {
    const s = JSON.parse(sessionStorage.getItem(PREFIX + 'sesion') || localStorage.getItem(PREFIX + 'sesion') || 'null');
    if (!s) return;
    if (s.rol === 'cliente') {
      const c = clienteDe(s.id);
      if (!c || c.bloqueado || Date.now() - (s.ultimo || 0) > SESION_DIAS * 86400000) { guardarSesion(); return; }
    } else {
      const p = personalDe(s.id);
      if (!p || p.activo === false || p.rol !== s.rol) return;
    }
    sesion = { rol: s.rol, id: s.id };
    guardarSesion();
  } catch (e) { sesion = null; }
}
function registrarCliente(d) {
  const nombre = (d.nombre || '').trim(), apellido = (d.apellido || '').trim(), dni = soloDig(d.dni), tel = soloDig(d.telefono), pin = String(d.pin || '');
  if (!nombre) return { ok: false, error: 'Escribí tu nombre.', campo: 'nombre' };
  if (!apellido) return { ok: false, error: 'Escribí tu apellido.', campo: 'apellido' };
  if (dni.length < 7 || dni.length > 8) return { ok: false, error: 'El DNI tiene 7 u 8 números, sin puntos.', campo: 'dni' };
  if (tel.length < 8) return { ok: false, error: 'Escribí tu teléfono con característica, solo números.', campo: 'telefono' };
  if (!/^\d{4}$/.test(pin)) return { ok: false, error: 'Elegí un PIN de 4 números.', campo: 'pin' };
  if (!d.datos) return { ok: false, error: 'Para crear la cuenta tenés que aceptar el uso de tus datos.', campo: 'datos' };
  if (DB.clientes.some(c => c.dni === dni)) return { ok: false, error: 'Ya existe una cuenta con ese DNI. Si te olvidaste el PIN, te lo restablecen en el complejo.', campo: 'dni' };
  const c = { id_cliente: nextId('clientes'), nombre, apellido, dni, telefono: tel, pin: hashClave(pin), saldo_a_favor: 0, verificado: false, bloqueado: false, motivo_bloqueo: null, consentimiento: new Date().toISOString(), intentos: 0, ingreso_bloqueado_hasta: null };
  DB.clientes.push(c); guardar('clientes');
  sesion = { rol: 'cliente', id: c.id_cliente }; guardarSesion();
  return { ok: true, cliente: c };
}
function iniciarSesionCliente(dniRaw, pin) {
  const dni = soloDig(dniRaw);
  if (dni.length < 7) return { ok: false, error: 'Escribí tu DNI, sin puntos.', campo: 'dni' };
  if (!/^\d{4}$/.test(String(pin || ''))) return { ok: false, error: 'El PIN tiene 4 números.', campo: 'pin' };
  const c = DB.clientes.find(x => x.dni === dni);
  if (!c) return { ok: false, error: 'DNI o PIN incorrectos.', campo: 'dni' };
  if (c.ingreso_bloqueado_hasta && Date.now() < new Date(c.ingreso_bloqueado_hasta).getTime()) {
    return { ok: false, error: 'Por seguridad, el ingreso a esta cuenta está bloqueado hasta las ' + horaDe(new Date(c.ingreso_bloqueado_hasta)) + '.', campo: 'dni' };
  }
  if (!verificaClave(pin, c.pin)) {
    c.intentos = (c.intentos || 0) + 1;
    let msg = 'DNI o PIN incorrectos.';
    if (c.intentos >= PIN_INTENTOS) {
      c.intentos = 0; c.ingreso_bloqueado_hasta = new Date(Date.now() + PIN_ESPERA_MIN * 60000).toISOString();
      msg = 'Hubo ' + PIN_INTENTOS + ' intentos fallidos. El ingreso queda bloqueado ' + PIN_ESPERA_MIN + ' minutos.';
    } else if (PIN_INTENTOS - c.intentos <= 2) msg += PIN_INTENTOS - c.intentos === 1 ? ' Te queda 1 intento.' : ' Te quedan ' + (PIN_INTENTOS - c.intentos) + ' intentos.';
    guardar('clientes');
    return { ok: false, error: msg, campo: 'pin' };
  }
  if (c.bloqueado) return { ok: false, error: 'El complejo bloqueó esta cuenta' + (c.motivo_bloqueo ? ' (' + c.motivo_bloqueo + ')' : '') + '. Acercate al complejo.', campo: 'dni' };
  c.intentos = 0; c.ingreso_bloqueado_hasta = null; guardar('clientes');
  sesion = { rol: 'cliente', id: c.id_cliente }; guardarSesion();
  return { ok: true };
}
function iniciarSesionPersonal(usuario, clave) {
  const u = (usuario || '').trim().toLowerCase();
  if (!u || !clave) return { ok: false, error: 'Escribí tu usuario y tu contraseña.' };
  const p = DB.personal.find(x => x.usuario.toLowerCase() === u && x.activo !== false);
  if (!p) return { ok: false, error: 'Usuario o contraseña incorrectos.' };
  // RNF04: el bloqueo por intentos fallidos vale también para las cuentas del personal.
  if (p.ingreso_bloqueado_hasta && Date.now() < new Date(p.ingreso_bloqueado_hasta).getTime()) {
    return { ok: false, error: 'Por seguridad, el ingreso a esta cuenta está bloqueado hasta las ' + horaDe(new Date(p.ingreso_bloqueado_hasta)) + '.' };
  }
  if (!verificaClave(clave, p.contrasena)) {
    p.intentos = (p.intentos || 0) + 1;
    let msg = 'Usuario o contraseña incorrectos.';
    if (p.intentos >= PIN_INTENTOS) { p.intentos = 0; p.ingreso_bloqueado_hasta = new Date(Date.now() + PIN_ESPERA_MIN * 60000).toISOString(); msg = 'Hubo ' + PIN_INTENTOS + ' intentos fallidos. El ingreso queda bloqueado ' + PIN_ESPERA_MIN + ' minutos.'; }
    else if (PIN_INTENTOS - p.intentos <= 2) msg += PIN_INTENTOS - p.intentos === 1 ? ' Te queda 1 intento.' : ' Te quedan ' + (PIN_INTENTOS - p.intentos) + ' intentos.';
    guardar('personal');
    return { ok: false, error: msg };
  }
  p.intentos = 0; p.ingreso_bloqueado_hasta = null; guardar('personal');
  sesion = { rol: p.rol, id: p.id_personal }; guardarSesion();
  return { ok: true };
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
// Un turno fijo vigente toma su horario aunque la reserva de esa semana todavía no se haya generado.
// Si la reserva de una fecha se canceló o se liberó, esa fecha queda libre para otros.
function turnoFijoEn(idCancha, fecha, hora, ignorarTf) {
  return DB.turnosFijos.find(t => !t.fecha_baja && t.id_turno_fijo !== ignorarTf && t.id_cancha === idCancha && t.hora === hora &&
    t.dia_semana === diaSemana(fecha) && fecha >= t.fecha_alta && !DB.reservas.some(r => r.id_turno_fijo === t.id_turno_fijo && r.fecha === fecha));
}
function estadoSlot(idCancha, fecha, hora) {
  const bl = bloqueoEn(idCancha, fecha, hora);
  if (bl) return { tipo: 'bloqueado', bloqueo: bl };
  const rs = reservaOcupante(idCancha, fecha, hora);
  if (rs) return { tipo: 'ocupado', reserva: rs };
  const precio = tarifaDe(idCancha, fecha, hora);
  if (inicioDe(fecha, hora).getTime() <= Date.now()) return { tipo: 'pasado', precio };
  const tf = turnoFijoEn(idCancha, fecha, hora);
  if (tf) return { tipo: 'fijo', turno: tf };
  if (precio == null) return { tipo: 'sin_tarifa' };
  return { tipo: 'libre', precio };
}
function validarSlot(idCancha, fecha, hora, opt) {
  const can = canchaDe(idCancha);
  if (!can || !can.activa) return 'La cancha no está disponible.';
  if (!fecha || horasDelDia().indexOf(hora) < 0) return 'El horario elegido no existe en la grilla.';
  const bl = bloqueoEn(idCancha, fecha, hora);
  if (bl) return bl.tipo === 'lluvia' ? 'La cancha está suspendida por lluvia en ese horario.' : 'La cancha está bloqueada en ese horario.';
  if (reservaOcupante(idCancha, fecha, hora)) return 'Ese turno ya está ocupado.';
  if (inicioDe(fecha, hora).getTime() <= Date.now()) return 'Ese turno ya comenzó o pasó.';
  if (turnoFijoEn(idCancha, fecha, hora, opt && opt.ignorarTf)) return 'Ese horario es de un turno fijo.';
  if (tarifaDe(idCancha, fecha, hora) == null) return 'No hay una tarifa definida para ese turno.';
  return null;
}

/* ===================== Avisos dentro de la página (RF14) y lista de espera (RF22) ===================== */
function crearAviso(idCliente, tipo, texto, accion) {
  const a = { id_aviso: nextId('avisos'), id_cliente: idCliente, tipo, texto, fecha: new Date().toISOString(), leido: false, accion: accion || null };
  DB.avisos.push(a); guardar('avisos');
  // Notificación del navegador, solo si el cliente la activó en este dispositivo.
  try {
    if (sesion && sesion.rol === 'cliente' && sesion.id === idCliente && localStorage.getItem(PREFIX + 'notif') === '1' &&
      window.Notification && Notification.permission === 'granted') new Notification('Club De Fútbol', { body: texto });
  } catch (e) { /* sin notificaciones */ }
  return a;
}
function turnoLiberado(idCancha, fecha, hora) {
  if (validarSlot(idCancha, fecha, hora)) return;   // sigue sin poder reservarse (bloqueo, turno pasado...)
  const can = canchaDe(idCancha);
  DB.esperas.filter(w => w.id_cancha === idCancha && w.fecha === fecha && w.hora === hora).forEach(w => {
    crearAviso(w.id_cliente, 'espera', 'Se liberó la ' + can.nombre + ' ' + diaAmigable(fecha) + ' a las ' + hora + ', de tu lista de espera. Se la queda el primero que la reserve.', { fecha, hora, id_cancha: idCancha });
  });
}
function anotarEspera(idCancha, fecha, hora) {
  exigir('cliente');
  const s = estadoSlot(idCancha, fecha, hora);
  if (s.tipo !== 'ocupado' && s.tipo !== 'fijo') return { ok: false, error: 'Solo podés anotarte en la lista de espera de un turno ocupado.' };
  if (s.reserva && s.reserva.id_cliente === sesion.id) return { ok: false, error: 'Ese turno ya es tuyo.' };
  if (DB.esperas.some(w => w.id_cliente === sesion.id && w.id_cancha === idCancha && w.fecha === fecha && w.hora === hora)) return { ok: true };
  DB.esperas.push({ id_espera: nextId('esperas'), id_cliente: sesion.id, id_cancha: idCancha, fecha, hora, fecha_anotacion: new Date().toISOString() });
  guardar('esperas');
  return { ok: true };
}
function salirEspera(id) {
  exigir('cliente');
  const i = DB.esperas.findIndex(w => w.id_espera === id && w.id_cliente === sesion.id);
  if (i < 0) return { ok: false, error: 'No estás en esa lista de espera.' };
  DB.esperas.splice(i, 1); guardar('esperas');
  return { ok: true };
}
const esperaDe = (idCli, idCancha, fecha, hora) => DB.esperas.find(w => w.id_cliente === idCli && w.id_cancha === idCancha && w.fecha === fecha && w.hora === hora);

/* ===================== Vencimiento de señas (RF06) ===================== */
function vencimientoDe(r) {
  const ini = inicioDe(r.fecha, r.hora).getTime(), creada = new Date(r.creada_en).getTime(), plazo = (C().plazo || 0) * 60000;
  // Turno fijo: vence 24 h antes del turno (si se generó más tarde, tiene al menos el plazo normal).
  if (r.id_turno_fijo) return new Date(Math.min(ini, Math.max(ini - HORAS_SENA_FIJO * 3600000, creada + plazo)));
  return new Date(Math.min(creada + plazo, ini));
}
function liberarVencidas() {
  const ahora = Date.now(), libres = [];
  DB.reservas.forEach(r => { if (r.estado === ESTADOS.PEND && vencimientoDe(r).getTime() <= ahora) { r.estado = ESTADOS.LIB; libres.push(r); } });
  if (libres.length) { guardar('reservas'); libres.forEach(r => turnoLiberado(r.id_cancha, r.fecha, r.hora)); }
  return libres.length;
}

/* ===================== Reservas (RF03, RF04, RF06, RF09, RF16, RF17) ===================== */
function limitesCliente(cli, personal) {
  if (cli.bloqueado) return personal ? 'El cliente está bloqueado por el administrador: no se le pueden cargar reservas.' : 'Tu cuenta está bloqueada: acercate al complejo.';
  const futuras = DB.reservas.filter(r => r.id_cliente === cli.id_cliente && (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && finDe(r.fecha, r.hora).getTime() > Date.now());
  if (futuras.some(r => r.estado === ESTADOS.PEND && !r.id_turno_fijo)) {
    return personal ? 'El cliente ya tiene una reserva sin seña. Tiene que pagarla o cancelarla antes de hacer otra.' : 'Ya tenés una reserva sin pagar. Pagala o cancelala antes de hacer otra.';
  }
  if (!cli.verificado && futuras.length) {
    return personal ? 'El DNI del cliente no está verificado y ya tiene una reserva. Hasta que lo verifiquen en el complejo puede tener una sola.' : 'Hasta que verifiquen tu DNI en el complejo podés tener una sola reserva a la vez.';
  }
  return null;
}
function nuevaReserva(d) {
  return {
    id_reserva: nextId('reservas'), id_cliente: d.idCliente, id_cancha: d.idCancha, id_personal: d.idPersonal || null,
    id_turno_fijo: d.idTurnoFijo || null, fecha: d.fecha, hora: d.hora, precio: tarifaDe(d.idCancha, d.fecha, d.hora),
    estado: ESTADOS.PEND, canal: d.canal || null, creada_en: new Date().toISOString()
  };
}
function crearReserva(d) {
  liberarVencidas();
  const err = validarSlot(d.idCancha, d.fecha, d.hora);
  if (err) return { ok: false, error: err };
  const cli = clienteDe(d.idCliente);
  if (!cli) return { ok: false, error: 'El cliente no existe.' };
  const lim = limitesCliente(cli, !!d.idPersonal);
  if (lim) return { ok: false, error: lim };
  const r = nuevaReserva(d);
  DB.reservas.push(r);
  // Si estaba en la lista de espera de ese turno, sale de la lista.
  DB.esperas = DB.esperas.filter(w => !(w.id_cliente === d.idCliente && w.id_cancha === d.idCancha && w.fecha === d.fecha && w.hora === d.hora));
  guardar('reservas', 'esperas');
  return { ok: true, reserva: r };
}
// aceptoPolitica: el cliente ya aceptó la política de cancelación en la página (RF23).
function crearReservaCliente(idCancha, fecha, hora, aceptoPolitica) {
  exigir('cliente');
  const out = crearReserva({ idCliente: sesion.id, idCancha, fecha, hora, canal: 'Web' });
  if (out.ok && aceptoPolitica) { out.reserva.politica_aceptada = new Date().toISOString(); guardar('reservas'); }
  return out;
}
function crearReservaPersonal(idCliente, idCancha, fecha, hora, canal) {
  exigir('empleado', 'administrador');
  if (CANALES.indexOf(canal) < 0) return { ok: false, error: 'Elegí por dónde llegó la reserva.' };
  if (!clienteDe(idCliente)) return { ok: false, error: 'Elegí un cliente con cuenta. El personal no crea cuentas.' };
  return crearReserva({ idCliente, idCancha, fecha, hora, canal, idPersonal: sesion.id });
}

/* ===================== Pago de la seña (RF06, CU04) ===================== */
function planSena(r) {
  const cli = clienteDe(r.id_cliente), sena = senaDe(r.precio);
  const aplicado = round2(Math.min(cli.saldo_a_favor || 0, sena));
  return { sena, aplicado, aPagar: round2(sena - aplicado) };
}
// resultadoMP: 'aprobado' | 'rechazado' (Mercado Pago simulado)
function pagarSena(idReserva, resultadoMP, aceptoPolitica) {
  exigir('cliente');
  liberarVencidas();
  const r = reservaDe(idReserva);
  if (!r || r.id_cliente !== sesion.id) return { ok: false, error: 'La reserva no existe.' };
  if (r.estado === ESTADOS.LIB) return { ok: false, error: 'El plazo para pagar la seña venció y el turno se liberó.' };
  if (r.estado !== ESTADOS.PEND) return { ok: false, error: 'La reserva no está pendiente de seña.' };
  // RF23: antes de pagar, el cliente tiene que haber aceptado la política de cancelación.
  if (!r.politica_aceptada) {
    if (!aceptoPolitica) return { ok: false, politica: true, error: 'Para pagar tenés que aceptar la política de cancelación.' };
    r.politica_aceptada = new Date().toISOString(); guardar('reservas');
  }
  const plan = planSena(r);
  if (plan.aPagar > 0 && resultadoMP !== 'aprobado') return { ok: false, rechazado: true, error: 'Mercado Pago rechazó el pago. La reserva sigue pendiente hasta que venza el plazo.' };
  const cli = clienteDe(r.id_cliente);
  cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) - plan.aplicado);
  registrarPagos(r, 'seña', plan.aPagar, 'Mercado Pago', plan.aplicado, null);
  r.estado = ESTADOS.CONF;
  guardar('clientes', 'pagos', 'reservas');
  crearAviso(r.id_cliente, 'confirmada', 'Reserva confirmada: ' + canchaDe(r.id_cancha).nombre + ', ' + diaAmigable(r.fecha) + ' a las ' + r.hora + '.' + (plan.aPagar ? '' : ' La seña se pagó con tu saldo a favor.'));
  return { ok: true, plan };
}

/* ===================== Cancelación (RF07, RN04, CU05) ===================== */
function horasHasta(r) { return (inicioDe(r.fecha, r.hora).getTime() - Date.now()) / 3600000; }
function previewCancelacion(r) {
  const horas = horasHasta(r);
  return { horas, pendiente: r.estado === ESTADOS.PEND, conSaldo: horas >= HORAS_CANCELACION, sena: senaPagada(r) };
}
function aplicarCancelacion(r, porComplejo, motivo) {
  const p = previewCancelacion(r), cli = clienteDe(r.id_cliente);
  if (r.estado === ESTADOS.PEND) r.estado = ESTADOS.LIB;
  else if (porComplejo || p.conSaldo) { cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) + p.sena); r.estado = ESTADOS.CCS; }
  else r.estado = ESTADOS.CSS;
  r.cancelada_por = porComplejo ? 'complejo' : 'cliente';
  r.motivo_cancelacion = motivo || null;
  r.cancelada_en = new Date().toISOString();
  guardar('clientes', 'reservas');
  return { estado: r.estado, sena: p.sena, conSaldo: r.estado === ESTADOS.CCS, horas: p.horas };
}
// El cliente cancela, o el personal cancela a pedido del cliente: misma política.
function cancelarReserva(idReserva) {
  exigir('cliente', 'empleado', 'administrador');
  liberarVencidas();
  const r = reservaDe(idReserva);
  if (!r || (esCliente() && r.id_cliente !== sesion.id)) return { ok: false, error: 'La reserva no existe.' };
  if (r.estado !== ESTADOS.CONF && r.estado !== ESTADOS.PEND) return { ok: false, error: 'Solo se pueden cancelar reservas pendientes o confirmadas.' };
  if (inicioDe(r.fecha, r.hora).getTime() <= Date.now()) return { ok: false, error: 'El turno ya comenzó o pasó.' };
  const res = aplicarCancelacion(r, false);
  if (esPersonal()) { r.cancelada_por_personal = sesion.id; guardar('reservas'); }
  turnoLiberado(r.id_cancha, r.fecha, r.hora);
  return { ok: true, resultado: res };
}
// El complejo cancela (lluvia, mantenimiento): la seña queda siempre a favor (RF07).
function cancelarPorComplejo(r, motivo, texto) {
  const res = aplicarCancelacion(r, true, motivo);
  crearAviso(r.id_cliente, motivo === 'lluvia' ? 'lluvia' : 'complejo', 'El complejo suspendió tu turno ' + diaAmigable(r.fecha) + ' a las ' + r.hora + ' (' + canchaDe(r.id_cancha).nombre + ') por ' + texto + '.' +
    (res.conSaldo && res.sena ? ' La seña de ' + money(res.sena) + ' quedó como saldo a favor.' : ''));
  return res;
}

/* ===================== Cobro del saldo, asistencia y verificación (RF10, RF16, CU07) ===================== */
function planSaldo(r) {
  const cli = clienteDe(r.id_cliente), sena = senaPagada(r);
  const pendiente = round2(r.precio - sena);
  const aplicado = round2(Math.min(cli.saldo_a_favor || 0, pendiente));
  return { precio: r.precio, sena, pendiente, aplicado, aCobrar: round2(pendiente - aplicado) };
}
function puedeRegistrarAsistencia(r) { return r.estado === ESTADOS.CONF && r.fecha <= jornadaHoy(); }
function marcarVerificado(cli) { cli.verificado = true; cli.verificado_en = new Date().toISOString(); cli.verificado_por = sesion.id; }
function registrarPresenteYCobro(idReserva, medio, dniVisto) {
  exigir('empleado', 'administrador');
  const r = reservaDe(idReserva);
  if (!r || r.estado !== ESTADOS.CONF) return { ok: false, error: 'La reserva no está confirmada.' };
  if (!puedeRegistrarAsistencia(r)) return { ok: false, error: 'Solo se registra la asistencia de turnos de hoy o anteriores.' };
  const cli = clienteDe(r.id_cliente);
  if (!cli.verificado && !dniVisto) return { ok: false, error: 'Primero verificá el DNI del cliente.', campo: 'verif' };
  const plan = planSaldo(r);
  if (plan.aCobrar > 0 && MEDIOS.indexOf(medio) < 0) return { ok: false, error: 'Elegí cómo paga.', campo: 'medio' };
  if (!cli.verificado) marcarVerificado(cli);
  cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) - plan.aplicado);
  registrarPagos(r, 'saldo', plan.aCobrar, medio, plan.aplicado, sesion.id);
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
// Para corregir un error del mostrador: el mismo día, un turno jugado o ausente vuelve a Confirmada.
// Se anulan los cobros del saldo y se devuelve al cliente el saldo a favor que se había usado.
function corregirAsistencia(idReserva) {
  exigir('empleado', 'administrador');
  const r = reservaDe(idReserva);
  if (!r || (r.estado !== ESTADOS.REAL && r.estado !== ESTADOS.AUS)) return { ok: false, error: 'Solo se corrige un turno jugado o ausente.' };
  if (r.fecha !== jornadaHoy()) return { ok: false, error: 'Solo se pueden corregir los turnos de hoy.' };
  const cobros = pagosDe(r.id_reserva).filter(p => p.tipo === 'saldo'), cli = clienteDe(r.id_cliente);
  cli.saldo_a_favor = round2((cli.saldo_a_favor || 0) + cobros.filter(p => p.medio_pago === MEDIO_SALDO).reduce((a, p) => a + p.monto, 0));
  DB.pagos = DB.pagos.filter(p => cobros.indexOf(p) < 0);
  r.estado = ESTADOS.CONF; r.asistencia = null;
  guardar('clientes', 'pagos', 'reservas');
  return { ok: true, anulado: cobros.filter(p => p.medio_pago !== MEDIO_SALDO).reduce((a, p) => a + p.monto, 0) };
}
function verificarCliente(id) {
  exigir('empleado', 'administrador');
  const c = clienteDe(id);
  if (!c) return { ok: false, error: 'El cliente no existe.' };
  marcarVerificado(c); guardar('clientes');
  return { ok: true };
}
function restablecerPin(id) {
  exigir('empleado', 'administrador');
  const c = clienteDe(id);
  if (!c) return { ok: false, error: 'El cliente no existe.' };
  const pin = pinAlAzar();
  c.pin = hashClave(pin); c.intentos = 0; c.ingreso_bloqueado_hasta = null;
  guardar('clientes');
  return { ok: true, pin };
}
function bloquearCliente(id, motivo) {
  exigir('administrador');
  const c = clienteDe(id), m = (motivo || '').trim();
  if (!c) return { ok: false, error: 'El cliente no existe.' };
  if (!m) return { ok: false, error: 'Escribí el motivo del bloqueo.' };
  c.bloqueado = true; c.motivo_bloqueo = m; c.bloqueado_en = new Date().toISOString();
  guardar('clientes');
  return { ok: true };
}
function desbloquearCliente(id) {
  exigir('administrador');
  const c = clienteDe(id);
  if (!c) return { ok: false, error: 'El cliente no existe.' };
  c.bloqueado = false; c.motivo_bloqueo = null; guardar('clientes');
  return { ok: true };
}

/* ===================== Turnos fijos (RF13, RN06, CU09) ===================== */
function proximasFechas(dia, hora, n) {
  let f = jornadaHoy();
  while (diaSemana(f) !== dia || inicioDe(f, hora).getTime() <= Date.now()) f = addDias(f, 1);
  const r = [];
  for (let i = 0; i < n; i++, f = addDias(f, 7)) r.push(f);
  return r;
}
function crearTurnoFijo(d) {
  exigir('empleado', 'administrador');
  liberarVencidas();
  const cli = clienteDe(d.idCliente);
  if (!cli) return { ok: false, error: 'Elegí un cliente con cuenta.' };
  if (cli.bloqueado) return { ok: false, error: 'El cliente está bloqueado.' };
  if (!cli.verificado) return { ok: false, error: 'Para un turno fijo el DNI del cliente tiene que estar verificado.' };
  const can = canchaDe(d.idCancha);
  if (!can || !can.activa) return { ok: false, error: 'Elegí una cancha disponible.' };
  if (horasDelDia().indexOf(d.hora) < 0) return { ok: false, error: 'Elegí un horario válido.' };
  if (DB.turnosFijos.some(t => !t.fecha_baja && t.id_cancha === d.idCancha && t.dia_semana === d.dia && t.hora === d.hora)) return { ok: false, error: 'Ya hay un turno fijo en esa cancha, día y horario.' };
  const fechas = proximasFechas(d.dia, d.hora, SEMANAS_FIJO);
  const conflictos = [];
  fechas.forEach(f => { const e = validarSlot(d.idCancha, f, d.hora); if (e) conflictos.push({ fecha: f, motivo: e }); });
  if (conflictos.length) return { ok: false, error: 'No se creó el turno fijo: hay fechas de las próximas ' + SEMANAS_FIJO + ' semanas que no están libres.', conflictos };
  const tf = { id_turno_fijo: nextId('turnosFijos'), id_cliente: d.idCliente, id_cancha: d.idCancha, dia_semana: d.dia, hora: d.hora, fecha_alta: fechas[0], fecha_baja: null, id_personal: sesion.id };
  DB.turnosFijos.push(tf); guardar('turnosFijos');
  generarTurnosFijos();
  return { ok: true, turno: tf, fechas };
}
// El sistema mantiene creadas las reservas de las próximas 4 semanas y genera cada semana la siguiente,
// con el precio vigente en el momento de generarla (RF12, RF13).
function generarTurnosFijos() {
  if (!DB.turnosFijos.length) return 0;
  const hoy = jornadaHoy(), limite = addDias(hoy, 7 * SEMANAS_FIJO);
  let n = 0;
  DB.turnosFijos.forEach(t => {
    if (t.fecha_baja) return;
    let f = hoy > t.fecha_alta ? hoy : t.fecha_alta;
    while (diaSemana(f) !== t.dia_semana) f = addDias(f, 1);
    for (; f < limite; f = addDias(f, 7)) {
      if (DB.reservas.some(r => r.id_turno_fijo === t.id_turno_fijo && r.fecha === f)) continue;
      if (validarSlot(t.id_cancha, f, t.hora, { ignorarTf: t.id_turno_fijo })) continue;
      DB.reservas.push(nuevaReserva({ idCliente: t.id_cliente, idCancha: t.id_cancha, fecha: f, hora: t.hora, idTurnoFijo: t.id_turno_fijo, idPersonal: t.id_personal, canal: null }));
      n++;
    }
  });
  if (n) guardar('reservas');
  return n;
}
function bajaTurnoFijo(id) {
  exigir('empleado', 'administrador');
  const tf = DB.turnosFijos.find(t => t.id_turno_fijo === id);
  if (!tf || tf.fecha_baja) return { ok: false, error: 'El turno fijo no existe o ya está dado de baja.' };
  let liberadas = 0, conSaldo = 0, sinSaldo = 0;
  const afectadas = DB.reservas.filter(r => r.id_turno_fijo === id && (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && inicioDe(r.fecha, r.hora).getTime() > Date.now());
  tf.fecha_baja = jornadaHoy();
  afectadas.forEach(r => {
    const res = aplicarCancelacion(r, false);
    if (res.estado === ESTADOS.LIB) liberadas++; else if (res.conSaldo) conSaldo++; else sinSaldo++;
  });
  guardar('turnosFijos', 'reservas');
  afectadas.forEach(r => turnoLiberado(r.id_cancha, r.fecha, r.hora));
  return { ok: true, liberadas, conSaldo, sinSaldo };
}

/* ===================== Suspensión por lluvia (RF07) ===================== */
function afectadosPorLluvia(idCancha) {
  const hoy = jornadaHoy(), ahora = Date.now();
  return horasDelDia().filter(h => inicioDe(hoy, h).getTime() > ahora).map(h => reservaOcupante(idCancha, hoy, h))
    .filter(r => r && (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF));
}
function suspenderPorLluvia(idCancha) {
  exigir('empleado', 'administrador');
  const can = canchaDe(idCancha);
  if (!can || can.techada) return { ok: false, error: 'Solo se suspenden por lluvia las canchas descubiertas.' };
  const hoy = jornadaHoy(), ahora = Date.now();
  let reservas = 0, turnos = 0;
  horasDelDia().forEach(h => {
    if (inicioDe(hoy, h).getTime() <= ahora) return;
    const r = reservaOcupante(idCancha, hoy, h);
    if (r && (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF)) { cancelarPorComplejo(r, 'lluvia', 'lluvia'); reservas++; }
    // Un turno que ya se cobró (jugado o ausente) queda como está.
    if (!bloqueoEn(idCancha, hoy, h) && !reservaOcupante(idCancha, hoy, h)) { DB.bloqueos.push({ id_bloqueo: nextId('bloqueos'), id_cancha: idCancha, fecha: hoy, hora: h, motivo: 'Suspendida por lluvia', tipo: 'lluvia', id_personal: sesion.id }); turnos++; }
  });
  guardar('bloqueos');
  return { ok: true, reservas, turnos };
}
// Turnos de hoy que siguen suspendidos por lluvia (los que todavía no empezaron).
const suspendidosHoy = idCancha => DB.bloqueos.filter(b => b.id_cancha === idCancha && b.fecha === jornadaHoy() && b.tipo === 'lluvia' && inicioDe(b.fecha, b.hora).getTime() > Date.now());
// Si para de llover, el personal levanta la suspensión: los turnos vuelven a estar libres y se avisa a la lista de espera.
// Las reservas que ya se cancelaron por la lluvia no vuelven: la seña quedó como saldo a favor de cada cliente (RF07).
function levantarSuspension(idCancha) {
  exigir('empleado', 'administrador');
  const quitar = suspendidosHoy(idCancha);
  if (!quitar.length) return { ok: false, error: 'La cancha no tiene turnos suspendidos por lluvia.' };
  DB.bloqueos = DB.bloqueos.filter(b => quitar.indexOf(b) < 0);
  guardar('bloqueos');
  quitar.forEach(b => turnoLiberado(b.id_cancha, b.fecha, b.hora));
  return { ok: true, turnos: quitar.length };
}

/* ===================== Administración (RF08, RF11, RF12, CU08) ===================== */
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
  if (futuras.length) return { ok: false, error: 'No se puede dar de baja: tiene ' + futuras.length + ' reserva(s) futura(s) activa(s).' };
  if (DB.turnosFijos.some(t => !t.fecha_baja && t.id_cancha === id)) return { ok: false, error: 'No se puede dar de baja: tiene turnos fijos vigentes.' };
  c.activa = false; guardar('canchas');
  return { ok: true };
}
function reactivarCancha(id) {
  exigir('administrador');
  const c = canchaDe(id);
  if (!c || c.activa) return { ok: false, error: 'La cancha no está dada de baja.' };
  if (DB.canchas.some(x => x.activa && normaliza(x.nombre) === normaliza(c.nombre))) return { ok: false, error: 'Ya hay una cancha activa con ese nombre. Cambiale el nombre a una de las dos.' };
  c.activa = true; guardar('canchas');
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
  const plazo = Number(d.plazoSenaMin);
  if (!/^\d{2}:\d{2}$/.test(d.horaApertura || '') || !/^\d{2}:\d{2}$/.test(d.horaCierre || '')) return { ok: false, error: 'Indicá el horario de apertura y de cierre.' };
  if (!/^\d{2}:\d{2}$/.test(d.horaNocturna || '')) return { ok: false, error: 'Indicá la hora de inicio de la franja nocturna.' };
  if (!Number.isInteger(plazo) || plazo < 1) return { ok: false, error: 'El plazo para pagar la seña debe ser un número entero de minutos (1 o más).' };
  if (toMin(d.horaApertura) % 60 || toMin(d.horaCierre) % 60) return { ok: false, error: 'Los turnos duran una hora: la apertura y el cierre tienen que ser en punto.' };
  const previo = DB.config;
  DB.config = Object.assign({}, previo, { horaApertura: d.horaApertura, horaCierre: d.horaCierre, horaNocturna: d.horaNocturna, plazoSenaMin: plazo });
  const nuevas = horasDelDia();
  if (!nuevas.length) { DB.config = previo; return { ok: false, error: 'Con esos valores no entra ningún turno.' }; }
  const fuera = DB.reservas.filter(r => (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && inicioDe(r.fecha, r.hora).getTime() > Date.now() && nuevas.indexOf(r.hora) < 0);
  if (fuera.length) { DB.config = previo; return { ok: false, error: 'No se puede aplicar: hay ' + fuera.length + ' reserva(s) activa(s) fuera del nuevo horario.' }; }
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
  const conflictos = sel.map(h => reservaOcupante(d.idCancha, d.fecha, h)).filter(r => r && (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF));
  // RF11: si hay reservas, se avisa antes; si el administrador confirma, se cancelan como cancelación del complejo.
  if (conflictos.length && !d.forzar) return { ok: false, conflictos };
  conflictos.forEach(r => cancelarPorComplejo(r, 'mantenimiento', motivo.toLowerCase()));
  let n = 0;
  sel.forEach(h => { if (!bloqueoEn(d.idCancha, d.fecha, h)) { DB.bloqueos.push({ id_bloqueo: nextId('bloqueos'), id_cancha: d.idCancha, fecha: d.fecha, hora: h, motivo, tipo: 'mantenimiento' }); n++; } });
  guardar('bloqueos');
  return { ok: true, cantidad: n, canceladas: conflictos.length };
}
function quitarBloqueo(id) {
  exigir('administrador');
  const i = DB.bloqueos.findIndex(b => b.id_bloqueo === id);
  if (i < 0) return { ok: false, error: 'El bloqueo no existe.' };
  const b = DB.bloqueos.splice(i, 1)[0]; guardar('bloqueos');
  turnoLiberado(b.id_cancha, b.fecha, b.hora);
  return { ok: true };
}
function crearEmpleado(d) {
  exigir('administrador');
  const nombre = (d.nombre || '').trim(), usuario = (d.usuario || '').trim().toLowerCase(), clave = d.clave || '';
  if (!nombre) return { ok: false, error: 'Escribí el nombre.' };
  if (!/^[a-z0-9._-]{3,}$/.test(usuario)) return { ok: false, error: 'El usuario tiene que tener 3 caracteres o más (letras, números, punto o guion).' };
  if (DB.personal.some(p => p.usuario.toLowerCase() === usuario)) return { ok: false, error: 'Ya existe ese usuario.' };
  if (clave.length < 8) return { ok: false, error: 'La contraseña tiene que tener 8 caracteres o más.' };
  DB.personal.push({ id_personal: nextId('personal'), nombre, usuario, contrasena: hashClave(clave), rol: 'empleado', activo: true });
  guardar('personal');
  return { ok: true };
}
// RF08: el administrador modifica la cuenta de un empleado (nombre, usuario y, si se escribe, una contraseña nueva).
function modificarEmpleado(id, d) {
  exigir('administrador');
  const p = personalDe(id);
  if (!p || p.activo === false || p.rol !== 'empleado') return { ok: false, error: 'El empleado no existe.' };
  const nombre = (d.nombre || '').trim(), usuario = (d.usuario || '').trim().toLowerCase(), clave = d.clave || '';
  if (!nombre) return { ok: false, error: 'Escribí el nombre.' };
  if (!/^[a-z0-9._-]{3,}$/.test(usuario)) return { ok: false, error: 'El usuario tiene que tener 3 caracteres o más (letras, números, punto o guion).' };
  if (DB.personal.some(x => x.id_personal !== id && x.usuario.toLowerCase() === usuario)) return { ok: false, error: 'Ya existe ese usuario.' };
  if (clave && clave.length < 8) return { ok: false, error: 'La contraseña nueva tiene que tener 8 caracteres o más.' };
  p.nombre = nombre; p.usuario = usuario;
  if (clave) { p.contrasena = hashClave(clave); p.intentos = 0; p.ingreso_bloqueado_hasta = null; }
  guardar('personal');
  return { ok: true };
}
function bajaEmpleado(id) {
  exigir('administrador');
  const p = personalDe(id);
  if (!p || p.activo === false) return { ok: false, error: 'El empleado no existe.' };
  if (p.rol === 'administrador') return { ok: false, error: 'No se puede dar de baja al administrador.' };
  p.activo = false; guardar('personal');
  return { ok: true };
}
function reactivarEmpleado(id) {
  exigir('administrador');
  const p = personalDe(id);
  if (!p || p.activo !== false) return { ok: false, error: 'El empleado no está dado de baja.' };
  p.activo = true; p.intentos = 0; p.ingreso_bloqueado_hasta = null; guardar('personal');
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
    if (d < desde || d > hasta || !p.monto || p.medio_pago === MEDIO_SALDO) return;   // el saldo a favor usado no es ingreso nuevo
    porDia[d] = round2((porDia[d] || 0) + p.monto);
    const m = d.slice(0, 7); porMes[m] = round2((porMes[m] || 0) + p.monto);
    total = round2(total + p.monto);
  });
  return { porDia, porMes, total };
}
// Solo cuentan las cancelaciones del cliente: las del complejo (lluvia, mantenimiento) no son culpa suya.
function reporteClientes(desde, hasta) {
  const mapa = {};
  DB.reservas.filter(r => r.fecha >= desde && r.fecha <= hasta && r.cancelada_por !== 'complejo').forEach(r => {
    const k = r.estado === ESTADOS.CCS ? 'ccs' : r.estado === ESTADOS.CSS ? 'css' : r.estado === ESTADOS.AUS ? 'aus' : null;
    if (!k) return;
    const m = mapa[r.id_cliente] || (mapa[r.id_cliente] = { cliente: clienteDe(r.id_cliente), ccs: 0, css: 0, aus: 0 });
    m[k]++;
  });
  return Object.keys(mapa).map(k => mapa[k]).sort((a, b) => (b.ccs + b.css + b.aus) - (a.ccs + a.css + a.aus) || a.cliente.apellido.localeCompare(b.cliente.apellido));
}

/* ===================== Datos de demostración ===================== */
function sembrarDemo() {
  DB.meta = { version: 2, seq: {}, demo: true, creado: new Date().toISOString() };
  DB.config = { horaApertura: '10:00', horaCierre: '01:00', horaNocturna: '20:00', plazoSenaMin: 15 };
  COLECCIONES.forEach(c => { DB[c] = []; });
  const mk = (col, o) => { const x = Object.assign({}, o); DB[col].push(x); return x; };
  mk('personal', { id_personal: nextId('personal'), nombre: 'Administrador (demo)', usuario: 'admin', contrasena: hashClave('Admin123'), rol: 'administrador', activo: true });
  const emp = mk('personal', { id_personal: nextId('personal'), nombre: 'Empleado (demo)', usuario: 'empleado', contrasena: hashClave('Empleado123'), rol: 'empleado', activo: true });
  const cli = (nombre, apellido, dni, tel, extra) => mk('clientes', Object.assign({ id_cliente: nextId('clientes'), nombre, apellido, dni, telefono: tel, pin: hashClave('1234'), saldo_a_favor: 0, verificado: true, bloqueado: false, motivo_bloqueo: null, consentimiento: new Date().toISOString(), intentos: 0, ingreso_bloqueado_hasta: null }, extra || {}));
  const c1 = cli('Cliente', 'Uno', '30111222', '2615550101');
  const c2 = cli('Cliente', 'Dos', '30222333', '2615550102');
  const c3 = cli('Cliente', 'Tres', '40333444', '2615550103', { verificado: false });
  cli('Cliente', 'Cuatro', '39444555', '2615550104', { bloqueado: true, motivo_bloqueo: 'Faltó 4 veces sin avisar (demo)' });
  const k1 = mk('canchas', { id_cancha: nextId('canchas'), nombre: 'Cancha 1', superficie: 'Césped sintético', techada: false, activa: true });
  const k2 = mk('canchas', { id_cancha: nextId('canchas'), nombre: 'Cancha 2', superficie: 'Césped sintético', techada: false, activa: true });
  const k3 = mk('canchas', { id_cancha: nextId('canchas'), nombre: 'Cancha 3', superficie: 'Césped sintético', techada: true, activa: true });
  // Tarifas de demostración (la techada cuesta un poco más)
  [k1, k2, k3].forEach(c => {
    for (let d = 0; d < 7; d++) {
      const finde = d === 0 || d === 6, extra = c.techada ? 2000 : 0;
      mk('tarifas', { id_tarifa: nextId('tarifas'), id_cancha: c.id_cancha, dia_semana: d, franja: 'diurna', precio: (finde ? 14000 : 12000) + extra });
      mk('tarifas', { id_tarifa: nextId('tarifas'), id_cancha: c.id_cancha, dia_semana: d, franja: 'nocturna', precio: (finde ? 18000 : 16000) + extra });
    }
  });
  const hoy = jornadaHoy(), ahoraIso = new Date().toISOString();
  const isoEn = (fecha, hora, offMin) => new Date(inicioDe(fecha, hora).getTime() + (offMin || 0) * 60000).toISOString();
  const res = o => mk('reservas', { id_reserva: nextId('reservas'), id_cliente: o.cliente, id_cancha: o.cancha, id_personal: o.personal || null, id_turno_fijo: o.tf || null, fecha: o.fecha, hora: o.hora, precio: tarifaDe(o.cancha, o.fecha, o.hora), estado: o.estado, asistencia: o.asistencia || null, canal: o.canal === undefined ? 'Web' : o.canal, creada_en: o.creada || isoEn(o.fecha, o.hora, -3 * 1440), cancelada_por: o.cancelada_por || null, motivo_cancelacion: o.motivo || null });
  const pago = (r, tipo, medio, personal, fecha, aplicado) => {
    const monto = tipo === 'seña' ? senaDe(r.precio) : round2(r.precio - senaDe(r.precio));
    if (aplicado) mk('pagos', { id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: personal || null, tipo, monto: aplicado, medio_pago: MEDIO_SALDO, fecha });
    mk('pagos', { id_pago: nextId('pagos'), id_reserva: r.id_reserva, id_personal: personal || null, tipo, monto: round2(monto - (aplicado || 0)), medio_pago: medio, fecha });
  };
  // Historial (últimos 28 días), determinístico para poder probar los reportes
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
        const quien = azar() < 0.6 ? c1 : c2, x = azar(), web = azar() < 0.5;
        const estado = x < 0.72 ? ESTADOS.REAL : x < 0.82 ? ESTADOS.AUS : x < 0.92 ? ESTADOS.CSS : ESTADOS.LIB;
        const r = res({ cliente: quien.id_cliente, cancha: c.id_cancha, fecha: f, hora: h, estado, asistencia: estado === ESTADOS.REAL ? 'presente' : estado === ESTADOS.AUS ? 'ausente' : null, personal: web ? null : emp.id_personal, canal: web ? 'Web' : (azar() < 0.5 ? 'Teléfono' : 'WhatsApp'), cancelada_por: estado === ESTADOS.CSS ? 'cliente' : null });
        if (estado === ESTADOS.LIB) return;
        pago(r, 'seña', 'Mercado Pago', null, isoEn(f, h, -2 * 1440));
        if (estado === ESTADOS.REAL) pago(r, 'saldo', azar() < 0.6 ? 'Efectivo' : 'Transferencia', emp.id_personal, isoEn(f, h, 70));
      });
    });
  }
  const libreEn = (cancha, fecha, hora) => { let h = hora; while (reservaOcupante(cancha.id_cancha, fecha, h)) h = horas[(horas.indexOf(h) + 1) % horas.length]; return h; };
  // Cliente 2: cancelación con más de 24 h (origina su saldo a favor)
  const fcc = addDias(hoy, -10), hcc = libreEn(k2, fcc, '21:00');
  const rcc = res({ cliente: c2.id_cliente, cancha: k2.id_cancha, fecha: fcc, hora: hcc, estado: ESTADOS.CCS, cancelada_por: 'cliente' });
  pago(rcc, 'seña', 'Mercado Pago', null, isoEn(fcc, hcc, -4 * 1440));
  c2.saldo_a_favor = senaDe(rcc.precio);
  // Cliente 1: turno suspendido por lluvia hace 3 días (seña a favor y aviso)
  const fll = addDias(hoy, -3), hll = libreEn(k1, fll, '20:00');
  const rll = res({ cliente: c1.id_cliente, cancha: k1.id_cancha, fecha: fll, hora: hll, estado: ESTADOS.CCS, cancelada_por: 'complejo', motivo: 'lluvia' });
  pago(rll, 'seña', 'Mercado Pago', null, isoEn(fll, hll, -2 * 1440));
  c1.saldo_a_favor = round2(senaDe(rll.precio) / 4);   // ya usó parte del saldo
  mk('avisos', { id_aviso: nextId('avisos'), id_cliente: c1.id_cliente, tipo: 'lluvia', texto: 'El complejo suspendió tu turno del ' + diaAmigable(fll) + ' a las ' + hll + ' (Cancha 1) por lluvia. La seña de ' + money(senaDe(rll.precio)) + ' quedó como saldo a favor.', fecha: isoEn(fll, hll, -60), leido: true, accion: null });
  // Reservas de hoy y próximas
  const hoyConf = [['22:00', k1, c1, null, 'Web'], ['23:00', k2, c2, emp.id_personal, 'WhatsApp'], ['21:00', k3, c2, emp.id_personal, 'Presencial'], ['19:00', k1, c2, null, 'Web'], ['19:00', k2, c1, emp.id_personal, 'Teléfono']];
  hoyConf.forEach(a => {
    if (reservaOcupante(a[1].id_cancha, hoy, a[0]) || inicioDe(hoy, a[0]).getTime() <= Date.now()) return;
    const r = res({ cliente: a[2].id_cliente, cancha: a[1].id_cancha, fecha: hoy, hora: a[0], estado: ESTADOS.CONF, personal: a[3], canal: a[4], creada: isoEn(hoy, a[0], -2 * 1440) });
    pago(r, 'seña', 'Mercado Pago', null, isoEn(hoy, a[0], -2 * 1440));
  });
  const r3 = res({ cliente: c1.id_cliente, cancha: k2.id_cancha, fecha: addDias(hoy, 3), hora: '21:00', estado: ESTADOS.CONF, creada: ahoraIso });
  pago(r3, 'seña', 'Mercado Pago', null, ahoraIso);
  mk('avisos', { id_aviso: nextId('avisos'), id_cliente: c1.id_cliente, tipo: 'confirmada', texto: 'Reserva confirmada: Cancha 2, ' + diaAmigable(r3.fecha) + ' a las 21:00.', fecha: ahoraIso, leido: false, accion: null });
  // Cliente 3 (sin verificar): reserva sin seña de hoy, para ver la cuenta regresiva
  const hpend = horas.find(h => inicioDe(hoy, h).getTime() > Date.now() + 3600000 && !reservaOcupante(k3.id_cancha, hoy, h));
  if (hpend) res({ cliente: c3.id_cliente, cancha: k3.id_cancha, fecha: hoy, hora: hpend, estado: ESTADOS.PEND, creada: ahoraIso, personal: emp.id_personal, canal: 'Teléfono' });
  // Turno fijo de demostración: Cliente 2, Cancha 1, martes 21:00
  const fechasTf = proximasFechas(2, '21:00', SEMANAS_FIJO);
  const tf = mk('turnosFijos', { id_turno_fijo: nextId('turnosFijos'), id_cliente: c2.id_cliente, id_cancha: k1.id_cancha, dia_semana: 2, hora: '21:00', fecha_alta: fechasTf[0], fecha_baja: null, id_personal: emp.id_personal });
  fechasTf.forEach((f, i) => {
    if (reservaOcupante(k1.id_cancha, f, '21:00')) return;
    const r = res({ cliente: c2.id_cliente, cancha: k1.id_cancha, fecha: f, hora: '21:00', estado: i < 2 ? ESTADOS.CONF : ESTADOS.PEND, tf: tf.id_turno_fijo, personal: emp.id_personal, canal: null, creada: ahoraIso });
    if (i < 2) pago(r, 'seña', 'Mercado Pago', null, ahoraIso);
  });
  // Cliente 1 en lista de espera de un turno ocupado de hoy
  const ocup = DB.reservas.find(r => r.fecha === hoy && r.id_cliente === c2.id_cliente && r.estado === ESTADOS.CONF);
  if (ocup) mk('esperas', { id_espera: nextId('esperas'), id_cliente: c1.id_cliente, id_cancha: ocup.id_cancha, fecha: hoy, hora: ocup.hora, fecha_anotacion: ahoraIso });
  mk('bloqueos', { id_bloqueo: nextId('bloqueos'), id_cancha: k3.id_cancha, fecha: addDias(hoy, 5), hora: '10:00', motivo: 'Mantenimiento del césped (demo)', tipo: 'mantenimiento' });
  mk('bloqueos', { id_bloqueo: nextId('bloqueos'), id_cancha: k3.id_cancha, fecha: addDias(hoy, 5), hora: '11:00', motivo: 'Mantenimiento del césped (demo)', tipo: 'mantenimiento' });
  guardar();
}

/* ==========================================================================
   INTERFAZ
   ========================================================================== */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

const nuevoRes = fecha => ({ fecha: fecha || null, hora: null, idCancha: null, idReserva: null, acepta: false, errorPolitica: false, fase: 'eligiendo' });
const ui = {
  vista: null,
  res: nuevoRes(),
  abierto: false,                                   // detalle del resumen en celular
  ingreso: { vista: 'ingresar', error: '', campo: null, tras: null },
  confirmando: null,                                // reserva con la confirmación de cancelación abierta
  ag: { fecha: null, modo: 'inicio' },              // agenda del personal
  registro: [],                                     // lo que hizo el personal en esta sesión
  cli: { q: '', sel: null, pin: null, verif: false, error: '' },
  tarifaCancha: null, repDesde: null, repHasta: null, tfError: null
};

const NAV = {
  publico: [['reservar', 'Reservar'], ['mis', 'Mis reservas'], ['canchas', 'Canchas']],
  empleado: [['agenda', 'Agenda'], ['turnos', 'Turnos fijos'], ['clientes', 'Clientes'], ['canchas', 'Canchas']],
  administrador: [['agenda', 'Agenda'], ['turnos', 'Turnos fijos'], ['clientes', 'Clientes'], ['canchasAdm', 'Canchas'], ['tarifas', 'Tarifas'], ['config', 'Horarios'], ['bloqueos', 'Bloqueos'], ['reportes', 'Reportes'], ['personal', 'Personal']]
};
const navDe = () => esPersonal() ? NAV[sesion.rol] : NAV.publico;
const ROL_TXT = { cliente: 'Cliente', empleado: 'Empleado', administrador: 'Administrador' };

const I = {
  sol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  techo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-6 9 6"/><path d="M5 10v9h14v-9"/></svg>',
  tilde: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>',
  reloj: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  doble: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12.5l4.5 4.5L15 8.5M10 16l1 1L21 8"/></svg>',
  cruz: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  candado: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="1"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  mas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  lluvia: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15a4.5 4.5 0 1 1 1-8.9A6 6 0 0 1 19 9a4 4 0 0 1-1 6"/><path d="M9 18l-1 2M13 18l-1 2M17 18l-1 2"/></svg>',
  campana: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.5L3 21l2-5.5A8.4 8.4 0 1 1 21 11.5z"/></svg>',
  dni: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.7-1.5 1.8-2 3-2s2.3.5 3 2M14 10h4M14 13h3"/></svg>'
};
const AVISO_IC = { espera: 'campana', confirmada: 'ok', lluvia: 'lluvia', complejo: 'cruz' };

/* ---------- avisos flotantes, anuncios para lectores de pantalla y modal ---------- */
function aviso(msg, tipo) {
  const t = document.createElement('div');
  t.className = 'toast ' + (tipo || 'ok'); t.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
  t.textContent = msg;
  $('#toast-root').appendChild(t);
  setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, tipo === 'error' ? 8000 : 5500);
}
function anunciar(t) { const v = $('#vivo'); if (!v) return; v.textContent = ''; setTimeout(() => { v.textContent = t; }, 50); }
function foco(sel) { setTimeout(() => { const e = $(sel); if (e) e.focus(); }, 0); }
let ultimoFoco = null;
function abrirModal(titulo, cuerpo) {
  ultimoFoco = document.activeElement;
  $('#modal-root').innerHTML = '<div class="overlay" data-act="overlay"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-titulo"><div class="modal-head"><h2 id="modal-titulo">' + esc(titulo) + '</h2><button type="button" data-act="cerrarModal" aria-label="Cerrar">&times;</button></div><div class="modal-body">' + cuerpo + '</div></div></div>';
  const f = $('#modal-root input, #modal-root select, #modal-root .btn, #modal-root button');
  if (f) f.focus();
}
function cerrarModal() { $('#modal-root').innerHTML = ''; if (ultimoFoco && ultimoFoco.focus && document.body.contains(ultimoFoco)) ultimoFoco.focus(); }
const modalAbierto = () => !!$('#modal-root .modal');
function confirmar(titulo, texto, boton, fn, peligro) {
  ui.confirmFn = fn;
  abrirModal(titulo, '<p>' + texto + '</p><div class="acciones"><button type="button" class="btn-s" data-act="cerrarModal">Volver</button><button type="button" class="btn' + (peligro ? ' rojo' : '') + '" data-act="confirmOk">' + esc(boton) + '</button></div>');
}

/* ---------- componentes ---------- */
const vacio = (t, s) => '<div class="vacio"><strong>' + esc(t) + '</strong>' + (s ? esc(s) : '') + '</div>';
const cuadro = (c, clase) => { const col = colorDe(c); return '<div class="n cond ' + (clase || '') + '" style="background:' + col[0] + ';color:' + col[1] + '" aria-hidden="true">' + esc(c.nombre.replace(/^Cancha\s+/i, '').slice(0, 2)) + '</div>'; };
const tipoCancha = c => c.techada ? I.techo + 'Techada' : I.sol + 'Descubierta';
function mmss(seg) { const h = Math.floor(seg / 3600), m = Math.floor(seg % 3600 / 60), s = seg % 60; return (h ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(s); }
function faltan(ms) {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000);
  return h >= 48 ? Math.floor(h / 24) + ' días' : h ? h + ' h ' + m + ' min' : m + ' min';
}
function enlaceWhatsApp(r) {
  // Solo abre WhatsApp con el texto armado; el sistema no envía mensajes (RF19).
  const c = canchaDe(r.id_cancha);
  const t = 'Reservé la ' + c.nombre + ' (' + (c.techada ? 'techada' : 'descubierta') + ') para ' + diaAmigable(r.fecha) + ' de ' + r.hora + ' a ' + horaFin(r.hora) +
    '. Sale ' + money(r.precio) + ': ' + money(round2(r.precio / JUGADORES)) + ' por jugador. La seña ya está paga; el resto lo juntamos en el complejo.';
  return 'https://wa.me/?text=' + encodeURIComponent(t);
}
function whatsappCliente(cli, texto) { return 'https://wa.me/549' + soloDig(cli.telefono).replace(/^0/, '') + '?text=' + encodeURIComponent(texto); }
function descargarCalendario(r) {
  const fmt = d => d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + pad2(d.getMinutes()) + '00';
  const can = canchaDe(r.id_cancha);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Club De Futbol//Reservas//ES', 'BEGIN:VEVENT',
    'UID:reserva-' + r.id_reserva + '@club-de-futbol', 'DTSTAMP:' + fmt(new Date()),
    'DTSTART:' + fmt(inicioDe(r.fecha, r.hora)), 'DTEND:' + fmt(finDe(r.fecha, r.hora)),
    'SUMMARY:Fútbol 5 - ' + can.nombre, 'DESCRIPTION:Saldo a pagar en el complejo: ' + money(round2(r.precio - senaDe(r.precio))).replace(' ', ' ') + '.',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = 'turno-futbol-' + r.fecha + '.ics';
  document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- formularios de ingreso y registro del cliente (RF08) ---------- */
function formIngreso(para) {
  const g = ui.ingreso, err = '<p class="error" id="i-err" role="alert">' + esc(g.error) + '</p>';
  if (g.vista !== 'registro') {
    return '<h2 id="res-titulo" tabindex="-1">Ingresá para ' + esc(para) + '</h2>' +
      '<form class="form" data-form="ingresar" novalidate>' +
        '<label class="campo">DNI<input name="dni" id="i-dni" inputmode="numeric" autocomplete="username" maxlength="10"' + (g.campo === 'dni' ? ' aria-invalid="true" aria-describedby="i-err"' : '') + '></label>' +
        '<label class="campo">PIN de 4 números<input name="pin" id="i-pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="4"' + (g.campo === 'pin' ? ' aria-invalid="true" aria-describedby="i-err"' : '') + '></label>' +
        err + '<button type="submit" class="btn grande ancho" style="margin-top:12px">Ingresar</button></form>' +
      '<p class="nota" style="margin-top:10px">Vas a quedar conectado en este dispositivo.</p>' +
      '<p class="nota">¿Te olvidaste el PIN? Te lo restablecen en el complejo mostrando tu DNI.</p>' +
      '<div class="pila"><button type="button" class="btn-s ancho" data-act="ingresoVista" data-v="registro">Crear cuenta</button></div>';
  }
  return '<h2 id="res-titulo" tabindex="-1">Creá tu cuenta</h2>' +
    '<form class="form" data-form="registro" novalidate>' +
      '<div class="dos"><label class="campo">Nombre<input name="nombre" id="r-nombre" autocomplete="given-name"></label>' +
      '<label class="campo">Apellido<input name="apellido" id="r-apellido" autocomplete="family-name"></label></div>' +
      '<label class="campo">DNI<input name="dni" id="r-dni" inputmode="numeric" maxlength="10"></label>' +
      '<label class="campo">Teléfono<input name="telefono" id="r-telefono" type="tel" inputmode="tel" autocomplete="tel"><span class="ayuda">Con característica, por ejemplo 261 555-0101.</span></label>' +
      '<label class="campo">PIN de 4 números<input name="pin" id="r-pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4"></label>' +
      '<label class="tilde"><input type="checkbox" name="datos" id="r-datos"><span>Acepto que el complejo guarde mis datos para identificarme (Ley 25.326).</span></label>' +
      err + '<button type="submit" class="btn grande ancho" style="margin-top:8px">Crear cuenta</button></form>' +
    '<p class="nota" style="margin-top:10px">La primera vez que vayas al complejo, mostrá tu DNI para verificar la cuenta.</p>' +
    '<button type="button" class="enlace" data-act="ingresoVista" data-v="ingresar">Ya tengo cuenta</button>';
}
function pedirIngreso(tras) {
  ui.ingreso = { vista: 'ingresar', error: '', campo: null, tras };
  if (tras && (tras.tipo === 'reservar' || tras.tipo === 'espera')) ui.res.fase = 'ingreso';
  render();
  foco('#res-titulo');
}
function despuesDeIngresar() {
  const tras = ui.ingreso.tras;
  ui.ingreso = { vista: 'ingresar', error: '', campo: null, tras: null };
  ui.res.fase = 'eligiendo';
  const u = usuarioActual();
  aviso('Hola, ' + u.nombre + '. Ya ingresaste.');
  if (tras && tras.tipo === 'reservar') return accionReservar();
  if (tras && tras.tipo === 'espera') return alternarEspera(tras.idCancha);
  render();
}

/* ---------- encabezado y pie ---------- */
function encabezado() {
  const items = navDe(), staff = esPersonal(), u = usuarioActual();
  const pend = esCliente() ? DB.reservas.filter(r => r.id_cliente === sesion.id && r.estado === ESTADOS.PEND).length : 0;
  const nuevos = esCliente() ? DB.avisos.filter(a => a.id_cliente === sesion.id && !a.leido).length : 0;
  const globo = pend ? '<span class="globo">' + pend + ' sin pagar</span>' : nuevos ? '<span class="globo">' + nuevos + (nuevos > 1 ? ' avisos' : ' aviso') + '</span>' : '';
  let cuenta = '';
  if (staff) cuenta = '<span class="yo">' + esc(u.nombre) + ' · ' + ROL_TXT[sesion.rol] + '</span><button type="button" data-act="salir">Salir</button>';
  else if (esCliente()) cuenta = '<span class="yo">' + esc(nombreCompleto(u)) + '</span>';
  else cuenta = '<button type="button" data-act="nav" data-vista="mis">Ingresar</button>';
  const marca = '<button type="button" class="marca" data-act="nav" data-vista="' + items[0][0] + '">Club De Fútbol' + (staff ? '<small>personal</small>' : '') + '</button>';
  const nav = '<nav aria-label="Secciones">' + items.map(i => '<button type="button" data-act="nav" data-vista="' + i[0] + '"' + (i[0] === ui.vista ? ' aria-current="page"' : '') + '>' + esc(i[1]) + (i[0] === 'mis' ? globo : '') + '</button>').join('') + (staff ? '' : cuenta) + '</nav>';
  // El personal tiene muchas secciones: el menú va en una fila propia, debajo del nombre y la cuenta.
  return '<header class="top' + (staff ? ' staff' : '') + '">' +
    (staff ? '<div class="top-in">' + marca + '<div class="cuenta">' + cuenta + '</div></div><div class="top-in nav-fila">' + nav + '</div>' : '<div class="top-in">' + marca + nav + '</div>') +
    '</header>' +
    (DB.meta && DB.meta.demo ? '<div class="aviso-demo"><div>Versión de demostración: los datos se guardan solo en este navegador. Mercado Pago está simulado.' + (almacenamientoOk ? '' : ' <strong>Este navegador no permite guardar datos: se pierden al cerrar la página.</strong>') + '</div></div>' : '');
}
function pie() {
  return '<footer class="pie">Club De Fútbol · Reservas de fútbol 5' + (esPersonal() ? '' : ' · <button type="button" data-act="nav" data-vista="ingresoPersonal">Ingreso del personal</button>') + '</footer>';
}
function render() {
  liberarVencidas();
  generarTurnosFijos();
  const items = navDe();
  if (!ui.vista || (ui.vista !== 'ingresoPersonal' && !items.some(i => i[0] === ui.vista))) ui.vista = items[0][0];
  if (ui.vista === 'ingresoPersonal' && esPersonal()) ui.vista = items[0][0];
  const y = window.scrollY;
  $('#app').innerHTML = encabezado() + '<main id="main">' + VISTAS[ui.vista]() + '</main>' + pie();
  window.scrollTo(0, y);
  relojes();
}
// Cada sección queda en el historial del navegador: el botón Atrás vuelve a la sección anterior en lugar de salir del sitio.
function irA(vista, sinHistorial) {
  if (!sinHistorial && vista !== ui.vista) { try { history.pushState({ vista }, '', location.pathname + location.search); } catch (e) { /* file:// sin historial */ } }
  ui.vista = vista; ui.confirmando = null; ui.tfError = null; render(); window.scrollTo(0, 0); foco('main h1');
}
window.addEventListener('popstate', ev => {
  if (modalAbierto()) cerrarModal();
  const v = ev.state && ev.state.vista;
  if (v && (v === 'ingresoPersonal' || navDe().some(i => i[0] === v))) irA(v, true);
  else irA(navDe()[0][0], true);
});

/* ---------- vistas ---------- */
const VISTAS = {};

/* ===== Cliente: reservar turno (RF01 a RF06, RF19 a RF23, RNF01) ===== */
function horaCercana(fecha, hora) {
  const horas = horasDelDia(), cans = canchasActivas();
  const libres = h => cans.filter(c => estadoSlot(c.id_cancha, fecha, h).tipo === 'libre').length;
  if (hora && libres(hora)) return hora;
  const base = hora ? opMin(hora) : opMin(C().noct || horas[0]);
  const op = horas.filter(h => libres(h)).sort((a, b) => Math.abs(opMin(a) - base) - Math.abs(opMin(b) - base) || opMin(b) - opMin(a));
  return op[0] || hora || horas[0];
}
VISTAS.reservar = function () {
  const R = ui.res, hoy = jornadaHoy(), cans = canchasActivas();
  if (!R.fecha || R.fecha < hoy) R.fecha = hoy;
  if (!R.hora || horasDelDia().indexOf(R.hora) < 0) R.hora = horaCercana(R.fecha, null);
  const dias = []; for (let i = 0; i < DIAS_A_LA_VISTA; i++) dias.push(addDias(hoy, i));
  const noct = C().noct;
  let h = '<div class="pagina"><section aria-labelledby="titulo"><h1 id="titulo" tabindex="-1">Reservar turno</h1>';
  h += '<div class="bloque"><p class="q" id="q-dia">Qué día</p><div class="tira" role="radiogroup" aria-labelledby="q-dia">' + dias.map(f => {
    const sel = f === R.fecha, p = f.split('-'), dif = Math.round((parseFecha(f) - parseFecha(hoy)) / 86400000);
    const txt = dif === 0 ? 'hoy' : dif === 1 ? 'mañana' : DIAS[diaSemana(f)].slice(0, 3).toLowerCase();
    return '<button type="button" role="radio" class="chip dia" data-act="resDia" data-fecha="' + f + '" aria-checked="' + sel + '" tabindex="' + (sel ? 0 : -1) + '" aria-label="' + esc(fmtFechaLarga(f)) + '">' + txt + '<b class="cond">' + Number(p[2]) + '</b></button>';
  }).join('') + '</div></div>';
  // Horas: cuántas canchas libres hay y desde qué precio (RF02)
  h += '<div class="bloque"><p class="q" id="q-hora">A qué hora</p><div class="tira horas" role="radiogroup" aria-labelledby="q-hora">' + horasDelDia().map(hr => {
    const ss = cans.map(c => estadoSlot(c.id_cancha, R.fecha, hr));
    const pasada = ss.length && ss.every(s => s.tipo === 'pasado'), lib = ss.filter(s => s.tipo === 'libre'), n = lib.length;
    const desde = n ? Math.min.apply(null, lib.map(s => s.precio)) : null, sel = hr === R.hora, noche = franjaDe(hr) === 'nocturna';
    const label = hr + ', ' + (pasada ? 'ya pasó' : n === 0 ? 'completo, con lista de espera' : n + (n > 1 ? ' canchas libres' : ' cancha libre') + ', desde ' + money(desde)) + (noche ? ', tarifa nocturna' : '');
    return '<button type="button" role="radio" class="chip hora' + (noche ? ' noche' : '') + (!pasada && !n ? ' lleno' : '') + '" data-act="resHora" data-hora="' + hr + '" aria-checked="' + sel + '" tabindex="' + (sel ? 0 : -1) + '" aria-disabled="' + pasada + '" aria-label="' + esc(label) + '">' +
      '<b class="cond">' + hr + '</b><small>' + (pasada ? 'pasó' : n === 0 ? 'completo' : n + (n > 1 ? ' libres' : ' libre')) + '</small><small class="pre cond">' + (desde ? milCorto(desde) : '') + '</small></button>';
  }).join('') + '</div>' +
    (noct ? '<p class="leyenda-l"><i aria-hidden="true"></i>Desde las ' + noct + ' se juega con luces: tarifa nocturna.' + (C().close > 1440 ? ' El turno de las 00:00 ya es del día siguiente.' : '') + '</p>' : '') + '</div>';
  // Canchas
  h += '<div class="bloque"><p class="q" id="q-cancha">Cancha</p><div class="canchas" role="radiogroup" aria-labelledby="q-cancha">';
  if (!cans.length) h += vacio('No hay canchas disponibles', 'El administrador todavía no cargó canchas.');
  cans.forEach(c => {
    const s = estadoSlot(c.id_cancha, R.fecha, R.hora), sel = R.idCancha === c.id_cancha && s.tipo === 'libre';
    const luces = franjaDe(R.hora) === 'nocturna' ? ', con luces' : '';
    const det = '<div><div class="nom">' + esc(c.nombre) + '</div><div class="det"><span>' + tipoCancha(c) + '</span>, fútbol 5, ' + esc(c.superficie.toLowerCase()) + luces + '</div></div>';
    if (s.tipo === 'libre') {
      h += '<div class="cancha' + (sel ? ' sel' : '') + '" role="radio" tabindex="' + (sel || (!R.idCancha) ? 0 : -1) + '" aria-checked="' + sel + '" data-act="resCancha" data-cancha="' + c.id_cancha + '" aria-label="' + esc(c.nombre + ', ' + (c.techada ? 'techada' : 'descubierta') + ', ' + money(s.precio)) + '">' +
        cuadro(c) + det + '<div class="pr cond">' + money(s.precio) + '</div><button type="button" class="elegir" tabindex="-1" aria-hidden="true">' + (sel ? 'Elegida' : 'Elegir') + '</button></div>';
    } else {
      const mia = s.reserva && esCliente() && s.reserva.id_cliente === sesion.id;
      const anotado = esCliente() && esperaDe(sesion.id, c.id_cancha, R.fecha, R.hora);
      const puedeEsperar = (s.tipo === 'ocupado' || s.tipo === 'fijo') && !mia;
      const txt = mia ? 'Tu reserva' : s.tipo === 'pasado' ? 'Ya pasó' : s.tipo === 'bloqueado' ? (s.bloqueo.tipo === 'lluvia' ? 'Suspendida' : 'Bloqueada') : s.tipo === 'sin_tarifa' ? 'Sin tarifa' : 'Ocupada';
      h += '<div class="cancha ocupada">' + cuadro(c) + det + '<div class="pr">' + txt + '</div>' +
        '<button type="button" class="elegir" data-act="espera" data-cancha="' + c.id_cancha + '"' + (puedeEsperar ? '' : ' hidden') + ' aria-pressed="' + !!anotado + '" aria-label="' + (anotado ? 'Anotado en la lista de espera' : 'Avisarme si se libera') + ', ' + esc(c.nombre) + ' a las ' + R.hora + '">' + (anotado ? '✓ Te avisamos' : 'Avisarme si se libera') + '</button></div>';
    }
  });
  h += '</div></div></section>' + resumenReserva() + '</div>';
  return h;
};
function resumenReserva() {
  const R = ui.res;
  if (R.fase === 'ingreso') return '<aside class="resumen con-turno abierto" aria-labelledby="res-titulo"><div class="completo">' + formIngreso(ui.ingreso.tras && ui.ingreso.tras.tipo === 'espera' ? 'anotarte en la lista de espera' : 'reservar') + '<button type="button" class="enlace" data-act="volverReserva" style="margin-top:12px">Volver</button></div></aside>';
  const r = R.idReserva ? reservaDe(R.idReserva) : null;
  let fase = 'eligiendo';
  if (r) fase = r.estado === ESTADOS.PEND ? 'retenido' : r.estado === ESTADOS.CONF ? 'confirmado' : 'liberado';
  if (fase === 'eligiendo' && R.idCancha && estadoSlot(R.idCancha, R.fecha, R.hora).tipo !== 'libre') R.idCancha = null;
  const misEsperas = esCliente() ? DB.esperas.filter(w => w.id_cliente === sesion.id && inicioDe(w.fecha, w.hora).getTime() > Date.now()).length : 0;
  if (fase === 'liberado') {
    return '<aside class="resumen" aria-labelledby="res-titulo"><h2 id="res-titulo" tabindex="-1">El turno se liberó</h2><p class="vacio-t">Venció el plazo para pagar la seña o se canceló, y el turno volvió a estar disponible.</p><div class="pila"><button type="button" class="btn ancho" data-act="otraReserva">Hacer otra reserva</button></div></aside>';
  }
  const idC = r ? r.id_cancha : R.idCancha;
  if (!idC) {
    return '<aside class="resumen" aria-labelledby="res-titulo"><h2 id="res-titulo" tabindex="-1">Tu turno</h2><p class="vacio-t">Elegí una cancha libre. Pagás la mitad de seña ahora y el resto en el complejo.</p>' +
      (misEsperas ? '<p class="nota" style="margin-top:10px">Estás en ' + misEsperas + (misEsperas > 1 ? ' listas' : ' lista') + ' de espera. Si se libera un turno, te avisamos en Mis reservas.</p>' : '') + '</aside>';
  }
  const c = canchaDe(idC), fecha = r ? r.fecha : R.fecha, hora = r ? r.hora : R.hora;
  const p = r ? r.precio : tarifaDe(idC, fecha, hora), sena = senaDe(p);
  const u = esCliente() ? usuarioActual() : null;
  const saldo = fase === 'confirmado' ? 0 : round2(Math.min(u ? u.saldo_a_favor || 0 : 0, sena)), aPagar = round2(sena - saldo);
  const abierto = fase !== 'eligiendo' || ui.abierto;
  const cuando = diaAmigable(fecha, true) + ', ' + hora + ' a ' + horaFin(hora) + (opMin(hora) >= 1440 ? ' (pasada la medianoche)' : '');
  const lluvia = c.techada ? '' : '<p class="nota">Si el complejo suspende el turno por lluvia, la seña te queda como saldo a favor.</p>';
  const compacto = '<div class="compacto"><button type="button" class="txt" data-act="expandir" aria-expanded="' + abierto + '" aria-controls="res-completo">' +
    '<b>' + esc(c.nombre) + ', ' + diaAmigable(fecha) + ' ' + hora + '</b><small>Seña ' + money(aPagar) + (abierto ? ', ocultar detalle' : ', ver detalle') + '</small></button>' +
    (fase === 'eligiendo' ? '<button type="button" class="btn" data-act="reservar">Reservar</button>' : '') + '</div>';
  const filas = '<dl class="filas">' +
    '<div><dt>Cancha</dt><dd>' + esc(c.nombre) + ', ' + (c.techada ? 'techada' : 'descubierta') + '</dd></div>' +
    '<div><dt>Cuándo</dt><dd>' + cuando + '</dd></div>' +
    '<div><dt>Precio del turno</dt><dd>' + money(p) + '</dd></div>' +
    '<div><dt>Por jugador (' + JUGADORES + ')</dt><dd>' + money(round2(p / JUGADORES)) + '</dd></div>' +
    (saldo ? '<div class="menos"><dt>Saldo a favor</dt><dd>− ' + money(saldo) + '</dd></div>' : '') + '</dl>';
  let cuerpo;
  if (fase === 'confirmado') {
    const pagos = pagosDe(r.id_reserva).filter(x => x.tipo === 'seña');
    const pagado = pagos.filter(x => x.medio_pago !== MEDIO_SALDO).reduce((a, x) => a + x.monto, 0), usado = pagos.filter(x => x.medio_pago === MEDIO_SALDO).reduce((a, x) => a + x.monto, 0);
    cuerpo = '<div class="ok-cab">' + I.tilde + '<h2 id="res-titulo" tabindex="-1">Reserva confirmada</h2></div>' + filas +
      '<p class="nota">Pagaste ' + money(pagado) + ' de seña' + (usado ? ' y usaste ' + money(usado) + ' de saldo a favor' : '') + '. Los otros ' + money(round2(p - sena)) + ' los pagás en el complejo.</p>' + lluvia +
      '<p class="nota">En el complejo te buscan por tu DNI.</p>' +
      '<div class="pila"><a class="btn wa grande ancho" href="' + enlaceWhatsApp(r) + '" target="_blank" rel="noopener">' + I.chat + 'Compartir por WhatsApp</a>' +
      '<button type="button" class="btn-s ancho" data-act="calendario" data-id="' + r.id_reserva + '">Agregar al calendario</button>' +
      '<button type="button" class="btn-s ancho" data-act="otraReserva">Hacer otra reserva</button></div>';
  } else if (fase === 'eligiendo') {
    cuerpo = '<h2 id="res-titulo" tabindex="-1">Tu turno</h2>' + filas +
      '<div class="sena"><span>Seña ahora</span><b class="cond">' + money(aPagar) + '</b></div>' +
      '<p class="nota">Los otros ' + money(round2(p - sena)) + ' los pagás en el complejo.</p>' + lluvia +
      '<div class="politica"><p><b>Política de cancelación.</b> ' + TEXTO_POLITICA + '</p>' +
        '<label class="tilde"><input type="checkbox" id="acepto"' + (R.acepta ? ' checked' : '') + (R.errorPolitica ? ' aria-invalid="true" aria-describedby="pol-err"' : '') + '><span>Acepto la política de cancelación</span></label>' +
        '<p class="error" id="pol-err">' + (R.errorPolitica ? 'Marcá la casilla para seguir.' : '') + '</p></div>' +
      '<p class="nota">Al reservar, el turno queda retenido ' + (C().plazo || 0) + ' minutos mientras pagás.</p>' +
      '<button type="button" class="btn grande ancho" data-act="reservar">Reservar</button>';
  } else {
    cuerpo = '<h2 id="res-titulo" tabindex="-1">' + (R.despues ? 'Turno sin pagar' : 'Tu turno') + '</h2>' +
      '<div class="reloj"><b class="cond" data-vence="' + vencimientoDe(r).getTime() + '" aria-hidden="true"></b><span>para pagar la seña. Si no, el turno se libera a las ' + horaDe(vencimientoDe(r)) + '.</span></div>' +
      filas + '<div class="sena"><span>Seña ahora</span><b class="cond">' + money(aPagar) + '</b></div>' +
      '<p class="nota">Los otros ' + money(round2(p - sena)) + ' los pagás en el complejo.</p>' + lluvia +
      '<div class="pila"><button type="button" class="btn grande ancho" id="pagar" data-act="pagar" data-id="' + r.id_reserva + '">' + (aPagar ? 'Pagar ' + money(aPagar) + ' con Mercado Pago' : 'Confirmar con saldo a favor') + '</button>' +
      (R.despues ? '<p class="nota" style="margin:4px 0 0">También lo encontrás en Mis reservas.</p>' : '<button type="button" class="btn-s ancho" data-act="pagarDespues">Pagar más tarde</button>') +
      '<button type="button" class="btn-s ancho" data-act="cancelarRetenido" data-id="' + r.id_reserva + '">Cancelar turno</button></div>';
  }
  return '<aside class="resumen con-turno' + (abierto ? ' abierto' : '') + '" aria-labelledby="res-titulo">' + compacto + '<div class="completo" id="res-completo">' + cuerpo + '</div></aside>';
}
function accionReservar() {
  const R = ui.res;
  if (!R.idCancha) return;
  if (!R.acepta) { R.errorPolitica = true; ui.abierto = true; render(); foco('#acepto'); return; }
  if (!esCliente()) return pedirIngreso({ tipo: 'reservar' });
  const out = crearReservaCliente(R.idCancha, R.fecha, R.hora, true);
  if (!out.ok) { aviso(out.error, 'error'); render(); return; }
  R.idReserva = out.reserva.id_reserva; R.despues = false;
  anunciar('Turno retenido. Tenés ' + C().plazo + ' minutos para pagar la seña.');
  render(); foco('#pagar');
}
function alternarEspera(idCancha) {
  if (!esCliente()) return pedirIngreso({ tipo: 'espera', idCancha });
  const R = ui.res, w = esperaDe(sesion.id, idCancha, R.fecha, R.hora), can = canchaDe(idCancha);
  if (w) { salirEspera(w.id_espera); anunciar('Saliste de la lista de espera de la ' + can.nombre + '.'); }
  else {
    const out = anotarEspera(idCancha, R.fecha, R.hora);
    if (!out.ok) aviso(out.error, 'error');
    else aviso('Te anotamos en la lista de espera de la ' + can.nombre + ', ' + diaAmigable(R.fecha) + ' a las ' + R.hora + '. Si se libera, te avisamos en Mis reservas.');
  }
  render();
}

/* ===== Cliente: Mis reservas (RF07, RF14, RF18 a RF22, RF25) ===== */
const ESTADO_UI = {};
ESTADO_UI[ESTADOS.PEND] = { txt: 'Falta pagar la seña', cls: 'e-pend', ic: 'reloj' };
ESTADO_UI[ESTADOS.CONF] = { txt: 'Confirmada', cls: 'e-ok', ic: 'ok' };
ESTADO_UI[ESTADOS.REAL] = { txt: 'Jugado', cls: 'e-gris', ic: 'ok' };
ESTADO_UI[ESTADOS.AUS] = { txt: 'No te presentaste', cls: 'e-perdida', ic: 'cruz' };
ESTADO_UI[ESTADOS.CCS] = { txt: 'Cancelada · seña a favor', cls: 'e-favor', ic: 'cruz' };
ESTADO_UI[ESTADOS.CSS] = { txt: 'Cancelada · seña perdida', cls: 'e-perdida', ic: 'cruz' };
ESTADO_UI[ESTADOS.LIB] = { txt: 'Liberada sin cargo', cls: 'e-gris', ic: 'cruz' };
function estadoChip(r) {
  let e = ESTADO_UI[r.estado];
  if (r.estado === ESTADOS.CCS && r.cancelada_por === 'complejo') e = { txt: r.motivo_cancelacion === 'lluvia' ? 'Suspendida por lluvia · seña a favor' : 'Suspendida por el complejo · seña a favor', cls: 'e-favor', ic: r.motivo_cancelacion === 'lluvia' ? 'lluvia' : 'cruz' };
  return '<p class="estado ' + e.cls + '">' + I[e.ic] + e.txt + '</p>';
}
function tarjetaReserva(r) {
  const c = canchaDe(r.id_cancha), p = r.precio, sena = senaDe(p), tf = r.id_turno_fijo ? DB.turnosFijos.find(t => t.id_turno_fijo === r.id_turno_fijo) : null;
  const proxima = (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && finDe(r.fecha, r.hora).getTime() > Date.now();
  const tId = 'r' + r.id_reserva + '-t';
  let medio = '', acc = '';
  if (r.estado === ESTADOS.PEND) {
    const pl = planSena(r), v = vencimientoDe(r);
    medio = r.id_turno_fijo && v.getTime() - Date.now() > 3 * 3600000
      ? '<p class="plazo">Te quedan <b>' + faltan(v.getTime() - Date.now()) + '</b> para pagar la seña: vence ' + diaAmigable(fmtFecha(v)) + ' a las ' + horaDe(v) + ', 24 h antes del turno. Si no, se libera solo esta fecha.</p>'
      : '<div class="reloj"><b class="cond" data-vence="' + v.getTime() + '" aria-hidden="true"></b><span>para pagar la seña. Si no, el turno se libera a las ' + horaDe(v) + '.</span></div>';
    medio += '<p class="plata-l">Seña ' + money(pl.sena) + (pl.aplicado ? (pl.aPagar ? ' − ' + money(pl.aplicado) + ' de saldo a favor = <b>' + money(pl.aPagar) + '</b>' : ', la cubre toda tu saldo a favor') : '') + '. El resto, ' + money(round2(p - sena)) + ', en el complejo.</p>';
    acc = '<button type="button" class="btn" data-act="pagar" data-id="' + r.id_reserva + '">' + (pl.aPagar ? 'Pagar ' + money(pl.aPagar) + ' con Mercado Pago' : 'Confirmar con saldo a favor') + '</button>' +
      '<button type="button" class="btn-s peligro" data-act="pedirCancelar" data-id="' + r.id_reserva + '" aria-expanded="' + (ui.confirmando === r.id_reserva) + '">Cancelar</button>';
  } else if (r.estado === ESTADOS.CONF) {
    const pagos = pagosDe(r.id_reserva).filter(x => x.tipo === 'seña'), conSaldo = pagos.length && pagos.every(x => x.medio_pago === MEDIO_SALDO);
    medio = '<p class="plata-l">' + (conSaldo ? 'Seña pagada con saldo a favor (' + money(sena) + ')' : 'Seña pagada: ' + money(sena)) + '. Te quedan ' + money(round2(p - sena)) + ' para pagar en el complejo.</p>';
    if (proxima) acc = '<a class="btn wa" href="' + enlaceWhatsApp(r) + '" target="_blank" rel="noopener">' + I.chat + 'Compartir por WhatsApp</a>' +
      '<button type="button" class="btn-s" data-act="calendario" data-id="' + r.id_reserva + '">Agregar al calendario</button>' +
      (inicioDe(r.fecha, r.hora).getTime() > Date.now() ? '<button type="button" class="btn-s peligro" data-act="pedirCancelar" data-id="' + r.id_reserva + '" aria-expanded="' + (ui.confirmando === r.id_reserva) + '">Cancelar</button>' : '');
  } else if (r.estado === ESTADOS.REAL) {
    // RF21: el mismo horario de la semana siguiente (si ya pasó, la próxima semana que todavía no pasó).
    let sig = addDias(r.fecha, 7);
    while (inicioDe(sig, r.hora).getTime() <= Date.now()) sig = addDias(sig, 7);
    acc = '<button type="button" class="btn-s" data-act="repetir" data-fecha="' + sig + '" data-hora="' + r.hora + '" data-cancha="' + r.id_cancha + '">Repetir: ' + diaAmigable(sig) + ' a las ' + r.hora + '</button>';
  } else if (r.estado === ESTADOS.AUS) {
    medio = '<p class="plata-l">La seña no se devuelve. Si faltás seguido, el complejo puede bloquear la cuenta.</p>';
  } else if (r.estado === ESTADOS.CCS) {
    medio = '<p class="plata-l">' + (r.cancelada_por === 'complejo' ? 'El complejo suspendió el turno. ' : '') + 'La seña de ' + money(senaPagada(r)) + ' quedó como saldo a favor.</p>';
  }
  let conf = '';
  if (ui.confirmando === r.id_reserva && proxima) {
    const pv = previewCancelacion(r), resta = inicioDe(r.fecha, r.hora).getTime() - Date.now();
    let txt, bien = true;
    if (pv.pendiente) txt = 'Todavía no pagaste la seña, así que se cancela sin cargo.' + (tf ? ' Se cancela solo esta fecha; tu turno fijo de los ' + DIAS[tf.dia_semana].toLowerCase() + ' sigue.' : '');
    else if (pv.conSaldo) txt = 'Faltan ' + faltan(resta) + '. Como es con más de 24 h, la seña de ' + money(pv.sena) + ' te queda como saldo a favor.' + (tf ? ' Se cancela solo esta fecha.' : '');
    else { txt = 'Faltan ' + faltan(resta) + '. Como es con menos de 24 h, <b>perdés la seña de ' + money(pv.sena) + '</b>.'; bien = false; }
    conf = '<div class="confirma' + (bien ? ' bien' : '') + '" role="group" aria-labelledby="c' + r.id_reserva + '"><p id="c' + r.id_reserva + '"><b>¿Cancelar este turno?</b></p><p>' + txt + '</p>' +
      '<div class="acciones"><button type="button" class="btn' + (bien ? '' : ' rojo') + '" data-act="siCancelar" data-id="' + r.id_reserva + '">Sí, cancelar</button>' +
      '<button type="button" class="btn-s" data-act="noCancelar" data-id="' + r.id_reserva + '">No, mantener</button></div></div>';
  }
  return '<article class="res' + (proxima ? '' : ' pasada') + '" aria-labelledby="' + tId + '" id="res-' + r.id_reserva + '">' + cuadro(c) +
    '<div><div class="tags">' + estadoChip(r) + (tf ? '<span class="fijo">Turno fijo de los ' + DIAS[tf.dia_semana].toLowerCase() + '</span>' : '') + '</div>' +
    '<h3 id="' + tId + '" tabindex="-1">' + diaAmigable(r.fecha, true) + ', ' + r.hora + ' a ' + horaFin(r.hora) + '</h3>' +
    '<p class="det">' + esc(c.nombre) + ', ' + (c.techada ? 'techada' : 'descubierta') + ' · ' + money(p) + ' (' + money(round2(p / JUGADORES)) + ' por jugador)</p>' +
    medio + (acc ? '<div class="acciones">' + acc + '</div>' : '') + conf + '</div></article>';
}
VISTAS.mis = function () {
  if (!esCliente()) {
    if (!ui.ingreso.tras || ui.ingreso.tras.tipo !== 'mis') ui.ingreso = { vista: ui.ingreso.vista, error: ui.ingreso.error, campo: ui.ingreso.campo, tras: { tipo: 'mis' } };
    return '<div class="pagina una" style="max-width:460px"><h1>Mis reservas</h1><div class="hoja">' + formIngreso('ver tus reservas') + '</div></div>';
  }
  const u = usuarioActual(), todas = DB.reservas.filter(r => r.id_cliente === u.id_cliente);
  const prox = todas.filter(r => (r.estado === ESTADOS.PEND || r.estado === ESTADOS.CONF) && finDe(r.fecha, r.hora).getTime() > Date.now()).sort((a, b) => inicioDe(a.fecha, a.hora) - inicioDe(b.fecha, b.hora));
  const ant = todas.filter(r => prox.indexOf(r) < 0).sort((a, b) => inicioDe(b.fecha, b.hora) - inicioDe(a.fecha, a.hora));
  const avs = DB.avisos.filter(a => a.id_cliente === u.id_cliente).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 10);
  const nuevos = avs.filter(a => !a.leido).length;
  const esps = DB.esperas.filter(w => w.id_cliente === u.id_cliente && inicioDe(w.fecha, w.hora).getTime() > Date.now()).sort((a, b) => inicioDe(a.fecha, a.hora) - inicioDe(b.fecha, b.hora));
  const MAX_ANT = 12;
  let h = '<div class="pagina"><div><h1 id="titulo" tabindex="-1">Mis reservas</h1>';
  h += '<h2 class="sec-t" id="t-avisos">Avisos ' + (nuevos ? '<small>' + nuevos + (nuevos > 1 ? ' nuevos' : ' nuevo') + '</small><button type="button" class="enlace" style="margin-left:auto" data-act="leidos">Marcar como leídos</button>' : '') + '</h2>';
  h += avs.length ? '<div class="avisos" aria-labelledby="t-avisos">' + avs.map(a => {
    const libre = a.accion && estadoSlot(a.accion.id_cancha, a.accion.fecha, a.accion.hora).tipo === 'libre';
    return '<div class="aviso' + (a.leido ? '' : ' nuevo') + '">' + I[AVISO_IC[a.tipo] || 'campana'] +
      '<div><p>' + (a.leido ? '' : '<span class="etq">Nuevo</span>') + esc(a.texto) + '</p><span class="cuando">' + esc(cuandoFue(a.fecha)) + '</span></div>' +
      (libre ? '<button type="button" class="btn-s" data-act="irATurno" data-fecha="' + a.accion.fecha + '" data-hora="' + a.accion.hora + '" data-cancha="' + a.accion.id_cancha + '">Reservarla</button>' : '') + '</div>';
  }).join('') + '</div>' : vacio('No tenés avisos', 'Acá aparecen las confirmaciones, los turnos suspendidos y los que se liberan de tu lista de espera.');
  h += '<h2 class="sec-t" id="t-prox">Próximas</h2><div class="lista" aria-labelledby="t-prox">' + (prox.length ? prox.map(tarjetaReserva).join('') : '<p class="vacio">No tenés turnos reservados. <button type="button" class="enlace" data-act="nav" data-vista="reservar">Reservá uno</button>.</p>') + '</div>';
  h += '<h2 class="sec-t" id="t-esp">Listas de espera</h2><div class="espera" aria-labelledby="t-esp"><ul>' + (esps.length ? esps.map(w => {
    const libre = estadoSlot(w.id_cancha, w.fecha, w.hora).tipo === 'libre';
    return '<li><span class="que">' + esc(canchaDe(w.id_cancha).nombre) + ', ' + diaAmigable(w.fecha) + ' a las ' + w.hora +
      '<small>' + (libre ? 'Se liberó. Se la queda el primero que la reserve.' : 'Esperando. Si se libera, te avisamos.') + '</small></span>' +
      (libre ? '<button type="button" class="btn" data-act="irATurno" data-fecha="' + w.fecha + '" data-hora="' + w.hora + '" data-cancha="' + w.id_cancha + '">Reservarla</button>' : '') +
      '<button type="button" class="btn-s" data-act="salirEspera" data-id="' + w.id_espera + '">Salir de la lista</button></li>';
  }).join('') : '<li><span class="que">No estás en ninguna lista de espera. Si un turno está ocupado, tocá "Avisarme si se libera".</span></li>') + '</ul></div>';
  h += '<h2 class="sec-t" id="t-ant" tabindex="-1">Anteriores' + (ant.length > MAX_ANT ? ' <small>las últimas ' + MAX_ANT + ' de ' + ant.length + '</small>' : '') + '</h2><div class="lista">' + (ant.length ? ant.slice(0, MAX_ANT).map(tarjetaReserva).join('') : '<p class="vacio">Todavía no tenés reservas anteriores.</p>') + '</div></div>';
  const notifOn = localStorage.getItem(PREFIX + 'notif') === '1' && window.Notification && Notification.permission === 'granted';
  h += '<aside class="lado" aria-label="Tu cuenta"><section class="caja saldo" aria-labelledby="t-saldo"><h2 id="t-saldo">Saldo a favor</h2><p class="grande cond">' + money(u.saldo_a_favor) + '</p><p class="nota">Se descuenta solo de tu próxima seña o del saldo en el complejo. No vence.</p></section>' +
    '<section class="caja" aria-labelledby="t-cuenta"><h2 id="t-cuenta">Tu cuenta</h2>' +
    (u.verificado ? '<p class="verif ok">' + I.tilde + 'DNI verificado en el complejo</p>' : '<p class="verif no">' + I.dni + 'DNI sin verificar</p><p class="nota">La primera vez que vayas, mostrá tu DNI. Hasta entonces podés tener una sola reserva a la vez.</p>') +
    '<dl class="filas"><div><dt>Nombre</dt><dd>' + esc(nombreCompleto(u)) + '</dd></div><div><dt>DNI</dt><dd>' + dniLindo(u.dni) + '</dd></div><div><dt>Teléfono</dt><dd>' + esc(telLindo(u.telefono)) + '</dd></div></dl>' +
    '<p class="nota">' + (notifOn ? 'Te avisamos cuando se confirme una reserva, cuando el complejo suspenda un turno o cuando se libere uno de tu lista de espera.' : 'Activá los avisos para enterarte aunque no tengas la página abierta. En iPhone, primero agregá la página a la pantalla de inicio.') + '</p>' +
    '<div class="pila"><button type="button" class="btn ancho" data-act="notif" aria-pressed="' + !!notifOn + '">' + (notifOn ? '✓ Avisos activados' : 'Activar avisos en este dispositivo') + '</button>' +
    '<button type="button" class="btn-s ancho" data-act="salir">Cerrar sesión</button></div>' +
    '<p class="nota" style="margin-top:10px">¿Te olvidaste el PIN? Te lo restablecen en el complejo mostrando tu DNI.</p></section></aside></div>';
  return h;
};
function cuandoFue(iso) {
  const d = new Date(iso), min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return 'Recién';
  if (min < 60) return 'Hace ' + min + ' min';
  const f = fmtFecha(d);
  return f === fmtFecha(new Date()) ? 'Hoy a las ' + horaDe(d) : f.split('-').reverse().slice(0, 2).join('/');
}

/* ===== Canchas (RF01) ===== */
function tablaTarifas(c) {
  return '<table class="tabla"><thead><tr><th>Día</th><th>Diurna</th><th>Nocturna</th></tr></thead><tbody>' + ORDEN_DIAS.map(d => {
    const t1 = DB.tarifas.find(t => t.id_cancha === c.id_cancha && t.dia_semana === d && t.franja === 'diurna'), t2 = DB.tarifas.find(t => t.id_cancha === c.id_cancha && t.dia_semana === d && t.franja === 'nocturna');
    return '<tr><th scope="row">' + DIAS[d] + '</th><td>' + (t1 ? money(t1.precio) : '-') + '</td><td>' + (t2 ? money(t2.precio) : '-') + '</td></tr>';
  }).join('') + '</tbody></table>';
}
function fichasCanchas(adm) {
  const activas = canchasActivas();
  if (!activas.length) return vacio('No hay canchas cargadas', adm ? 'Dá de alta la primera cancha.' : 'El administrador todavía no cargó canchas.');
  return '<div class="ficha-c">' + activas.map(c => {
    const hoy = jornadaHoy(), hr = horasDelDia(), dia = tarifaDe(c.id_cancha, hoy, hr[0]), noche = C().noct ? tarifaDe(c.id_cancha, hoy, C().noct) : null;
    return '<article class="ficha"><div class="cab-f">' + cuadro(c) + '<div><h2>' + esc(c.nombre) + '</h2><div class="det sub" style="margin:0">' + tipoCancha(c) + ' · ' + esc(c.superficie) + '</div></div></div>' +
      '<p style="margin:0">Hoy: ' + (dia != null ? money(dia) + ' de día' : 'sin tarifa de día') + (noche != null ? ', ' + money(noche) + ' de noche (desde las ' + C().noct + ')' : '') + '</p>' +
      '<details><summary>Ver precios por día y franja</summary>' + tablaTarifas(c) + '</details>' +
      (adm ? '<div class="acciones"><button type="button" class="btn-s chico" data-act="editarCancha" data-id="' + c.id_cancha + '">Modificar</button><button type="button" class="btn-s chico peligro" data-act="bajaCancha" data-id="' + c.id_cancha + '">Dar de baja</button></div>' : '') + '</article>';
  }).join('') + '</div>';
}
VISTAS.canchas = function () {
  return '<div class="pagina una"><h1 id="titulo" tabindex="-1">Canchas<small>Fútbol 5 de césped sintético. Los precios cambian según el día y la franja horaria.</small></h1>' + fichasCanchas(false) + '</div>';
};

/* ===== Ingreso del personal ===== */
VISTAS.ingresoPersonal = function () {
  return '<div class="pagina una" style="max-width:460px"><h1 id="titulo" tabindex="-1">Ingreso del personal</h1><div class="hoja"><form data-form="ingresoPersonal" novalidate>' +
    '<label class="campo">Usuario<input name="usuario" autocomplete="username"></label>' +
    '<label class="campo">Contraseña<input name="clave" type="password" autocomplete="current-password"></label>' +
    '<p class="error" id="p-err" role="alert"></p><button type="submit" class="btn grande ancho" style="margin-top:8px">Ingresar</button></form>' +
    '<p class="prueba" style="margin-top:14px">Demostración: <b>empleado</b> / Empleado123 o <b>admin</b> / Admin123.</p>' +
    '<button type="button" class="enlace" data-act="nav" data-vista="reservar">Volver a la página de reservas</button></div></div>';
};

/* ===== Personal: agenda del día (RF09, RF10, RF16, RF24, RF26, CU06, CU07) ===== */
const ESTADO_AG = {
  libre: { txt: 'Libre', cls: 's-libre', ic: 'mas' },
  pend: { txt: 'Falta seña', cls: 's-pend', ic: 'reloj' },
  conf: { txt: 'Confirmada', cls: 's-ok', ic: 'ok' },
  real: { txt: 'Jugado y cobrado', cls: 's-hecho', ic: 'doble' },
  aus: { txt: 'Ausente', cls: 's-ausente', ic: 'cruz' },
  bloq: { txt: 'Bloqueada', cls: 's-bloq', ic: 'candado' },
  lluvia: { txt: 'Suspendida por lluvia', cls: 's-lluvia', ic: 'lluvia' },
  fijo: { txt: 'Turno fijo', cls: 's-bloq', ic: 'candado' },
  sin: { txt: 'Sin tarifa', cls: 's-bloq', ic: 'candado' }
};
function claveAg(r) { return r.estado === ESTADOS.PEND ? 'pend' : r.estado === ESTADOS.CONF ? 'conf' : r.estado === ESTADOS.REAL ? 'real' : 'aus'; }
function anotar(t) { ui.registro.unshift({ t, h: horaDe(new Date()) }); ui.registro = ui.registro.slice(0, 12); }
function enCurso(fecha, hora) { const n = Date.now(); return inicioDe(fecha, hora).getTime() <= n && finDe(fecha, hora).getTime() > n; }
VISTAS.agenda = function () {
  const A = ui.ag;
  if (!A.fecha) A.fecha = jornadaHoy();
  const f = A.fecha, cans = canchasActivas(), esHoy = f === jornadaHoy();
  const delDia = DB.reservas.filter(r => r.fecha === f && OCUPAN.indexOf(r.estado) >= 0);
  const cobrado = DB.pagos.filter(p => p.id_personal && p.medio_pago !== MEDIO_SALDO && fmtFecha(new Date(p.fecha)) === fmtFecha(new Date())).reduce((a, p) => a + p.monto, 0);
  let h = '<div class="pagina agenda"><section aria-labelledby="titulo"><div class="cab"><h1 id="titulo" tabindex="-1">' + (esHoy ? 'Agenda de hoy' : 'Agenda') + '<small>' + esc(fmtFechaLarga(f)) + '</small></h1>' +
    '<div class="numeros" aria-label="Resumen"><div class="num"><b class="cond">' + delDia.length + '</b><span>reservas</span></div><div class="num"><b class="cond">' + delDia.filter(r => r.estado === ESTADOS.PEND).length + '</b><span>sin seña</span></div><div class="num"><b class="cond">' + money(cobrado) + '</b><span>cobrado hoy</span></div></div></div>' +
    '<div class="fecha-ctl"><button type="button" class="btn-s chico" data-act="agMover" data-delta="-1" aria-label="Día anterior">‹</button><input type="date" value="' + f + '" data-change="agFecha" aria-label="Fecha de la agenda"><button type="button" class="btn-s chico" data-act="agMover" data-delta="1" aria-label="Día siguiente">›</button>' + (esHoy ? '' : '<button type="button" class="btn-s chico" data-act="agHoy">Hoy</button>') + '</div>' +
    '<ul class="leyenda" aria-label="Referencias"><li><i style="border-style:dashed"></i>Libre</li><li><i style="background:var(--sol);border-color:var(--sol)"></i>Falta seña</li><li><i style="background:var(--verde-claro)"></i>Confirmada</li><li><i style="background:var(--plata)"></i>Jugado y cobrado</li><li><i style="background:var(--rojo-claro)"></i>Ausente</li><li><i style="background:repeating-linear-gradient(-45deg,var(--plata) 0 3px,#fff 3px 6px)"></i>Bloqueada</li></ul>';
  if (!cans.length) return h + vacio('No hay canchas', 'El administrador todavía no cargó canchas.') + '</section></div>';
  h += '<div class="tabla-cont"><table class="agenda"><caption class="sr-only">Turnos por cancha y horario. Elegí un turno para ver el detalle.</caption><thead><tr><th scope="col"><span class="sr-only">Hora</span></th>' +
    cans.map(c => '<th scope="col"><div class="col-c">' + cuadro(c) + '<span><b>' + esc(c.nombre) + '</b><small>' + (c.techada ? 'Techada' : 'Descubierta') + '</small></span></div>' +
      // Si la cancha quedó suspendida y después la marcaron como techada, igual se puede levantar.
      (esHoy && (!c.techada || suspendidosHoy(c.id_cancha).length) ? (suspendidosHoy(c.id_cancha).length
        ? '<button type="button" class="lluvia-b" data-act="agLevantar" data-cancha="' + c.id_cancha + '">' + I.sol + 'Levantar suspensión</button>'
        : '<button type="button" class="lluvia-b" data-act="agLluvia" data-cancha="' + c.id_cancha + '">' + I.lluvia + 'Suspender por lluvia</button>') : '') + '</th>').join('') + '</tr></thead><tbody>';
  horasDelDia().forEach(hr => {
    const ahora = enCurso(f, hr);
    h += '<tr class="' + (ahora ? 'ahora ' : '') + (franjaDe(hr) === 'nocturna' ? 'noche' : '') + '"><th scope="row" class="h cond">' + hr + '</th>' + cans.map(c => celdaAgenda(c, f, hr)).join('') + '</tr>';
  });
  h += '</tbody></table></div></section><aside class="panel" aria-labelledby="p-titulo">' + panelAgenda() + '</aside></div>';
  return h;
};
function celdaAgenda(c, f, hr) {
  const A = ui.ag, s = estadoSlot(c.id_cancha, f, hr), k = c.id_cancha + '|' + hr;
  const sel = (A.modo === 'turno' && s.reserva && A.idReserva === s.reserva.id_reserva) || (A.modo === 'cargar' && A.slot === k);
  let key, quien = '', t = null, cli = null, extra = '';
  if (s.tipo === 'ocupado') { t = s.reserva; cli = clienteDe(t.id_cliente); key = claveAg(t); quien = nombreCompleto(cli); }
  else if (s.tipo === 'bloqueado') { key = s.bloqueo.tipo === 'lluvia' ? 'lluvia' : 'bloq'; quien = s.bloqueo.tipo === 'lluvia' ? 'Sin reservas' : s.bloqueo.motivo; }
  else if (s.tipo === 'fijo') { key = 'fijo'; quien = nombreCompleto(clienteDe(s.turno.id_cliente)); }
  else if (s.tipo === 'libre') { key = 'libre'; quien = 'Cargar reserva'; }
  else if (s.tipo === 'sin_tarifa') { key = 'sin'; quien = 'No se puede reservar'; }
  else return '<td><div class="celda s-pasada" aria-label="' + esc(c.nombre + ', ' + hr + ', ya pasó, sin reserva') + '">—</div></td>';
  const E = ESTADO_AG[key];
  if (key === 'pend') extra = ' · <span data-vence="' + vencimientoDe(t).getTime() + '"></span>';
  const marcas = [];
  if (t && t.id_turno_fijo) marcas.push('<span class="marca-p fijo-m">Fijo</span>');
  if (cli && !cli.verificado && (key === 'pend' || key === 'conf')) marcas.push('<span class="marca-p sinverif">DNI sin verificar</span>');
  if (key === 'conf' && enCurso(f, hr)) marcas.push('<span class="marca-p">En juego</span>');
  const label = c.nombre + ', ' + hr + ', ' + E.txt.toLowerCase() + (cli ? ', ' + nombreCompleto(cli) : '') + (t && t.id_turno_fijo ? ', turno fijo' : '') + (cli && !cli.verificado ? ', DNI sin verificar' : '');
  const act = t ? 'data-act="agTurno" data-id="' + t.id_reserva + '"' : key === 'libre' ? 'data-act="agCargar" data-cancha="' + c.id_cancha + '" data-hora="' + hr + '"' : 'data-act="agInfo" data-cancha="' + c.id_cancha + '" data-hora="' + hr + '"';
  // RF26: junto a cada reserva, un botón que abre el chat de WhatsApp con el cliente.
  const wa = t ? '<a class="wa-mini" href="' + whatsappCliente(cli, 'Hola ' + cli.nombre + ', te escribimos del complejo por tu turno ' + diaAmigable(f) + ' a las ' + hr + ' en la ' + c.nombre + '.') + '" target="_blank" rel="noopener" aria-label="Escribirle por WhatsApp a ' + esc(nombreCompleto(cli)) + '">' + I.chat + '</a>' : '';
  return '<td' + (t ? ' class="con-wa"' : '') + '><button type="button" class="celda ' + E.cls + '" ' + act + ' aria-pressed="' + !!sel + '" aria-label="' + esc(label) + '">' +
    '<span class="est" aria-hidden="true">' + I[E.ic] + E.txt + extra + '</span><span class="quien-c" aria-hidden="true">' + esc(quien) + '</span>' +
    (marcas.length ? '<span class="marcas" aria-hidden="true">' + marcas.join('') + '</span>' : '') + '</button>' + wa + '</td>';
}
function tarjetaCliente(cli, conPin) {
  return '<div class="cliente-c"><div class="nom">' + esc(nombreCompleto(cli)) + '</div>' +
    '<div class="datos">DNI ' + dniLindo(cli.dni) + ' · Tel. ' + esc(telLindo(cli.telefono)) + '</div>' +
    (cli.verificado ? '<span class="ver ok">' + I.ok + 'DNI verificado</span>' : '<span class="ver no">' + I.dni + 'DNI sin verificar</span>') +
    (cli.saldo_a_favor ? '<div class="datos" style="margin-top:4px">Saldo a favor: <b>' + money(cli.saldo_a_favor) + '</b></div>' : '') +
    (cli.bloqueado ? '<div class="caja-r" style="margin-bottom:0">Bloqueado: ' + esc(cli.motivo_bloqueo || 'sin motivo') + '.</div>' : '') +
    (conPin ? '<button type="button" class="enlace" data-act="pinPedir" data-id="' + cli.id_cliente + '">Restablecer PIN</button>' : '') + '</div>';
}
function bloquePin(cli, estado) {
  if (estado && estado.nuevo) return '<div class="caja-b">Nuevo PIN para ' + esc(nombreCompleto(cli)) + ':<div class="pin cond">' + estado.nuevo + '</div>Dáselo en mano. Con este PIN y su DNI vuelve a entrar.</div>';
  return '<div class="caja-v"><b>Restablecer PIN.</b> Pedile el DNI y comparalo con ' + dniLindo(cli.dni) + '.' +
    '<div class="acciones"><button type="button" class="btn" data-act="pinSi" data-id="' + cli.id_cliente + '">Coincide, generar PIN</button><button type="button" class="btn-s" data-act="pinNo">No coincide</button></div></div>';
}
function panelAgenda() {
  const A = ui.ag;
  if (A.modo === 'turno') { const r = reservaDe(A.idReserva); if (r && OCUPAN.indexOf(r.estado) >= 0) return panelTurno(r); A.modo = 'inicio'; }
  if (A.modo === 'cargar') return panelCargar();
  if (A.modo === 'lluvia') return panelLluvia();
  if (A.modo === 'levantar') return panelLevantar();
  if (A.modo === 'info') return panelInfo();
  const ahora = Date.now();
  const prox = DB.reservas.filter(r => r.fecha === A.fecha && (r.estado === ESTADOS.CONF || r.estado === ESTADOS.PEND) && finDe(r.fecha, r.hora).getTime() > ahora).sort((a, b) => opMin(a.hora) - opMin(b.hora)).slice(0, 5);
  return '<h2 id="p-titulo" tabindex="-1">Elegí un turno</h2><p class="sub">Tocá un turno ocupado para cobrar, marcar asistencia o escribirle al cliente. Tocá uno libre para cargar una reserva que llegó por teléfono, WhatsApp o en el mostrador.</p>' +
    '<h3>Próximos</h3>' + (prox.length ? '<ul class="registro">' + prox.map(r => {
      const cli = clienteDe(r.id_cliente);
      return '<li><button type="button" class="enlace" data-act="agTurno" data-id="' + r.id_reserva + '">' + r.hora + ' · ' + esc(canchaDe(r.id_cancha).nombre) + ' · ' + esc(nombreCompleto(cli)) + '</button>' +
        '<small>' + ESTADO_AG[claveAg(r)].txt + (cli.verificado ? '' : ' · DNI sin verificar') + (enCurso(r.fecha, r.hora) ? ' · en juego ahora' : '') + '</small></li>';
    }).join('') + '</ul>' : '<p class="sub">No quedan turnos reservados en este día.</p>') +
    (ui.registro.length ? '<h3>Lo que hiciste</h3><ul class="registro">' + ui.registro.map(x => '<li>' + esc(x.t) + '<small>' + x.h + '</small></li>').join('') + '</ul>' : '');
}
function panelInfo() {
  const A = ui.ag, c = canchaDe(A.idCancha), s = estadoSlot(A.idCancha, A.fecha, A.hora);
  let txt = 'Este turno no se puede reservar.';
  if (s.tipo === 'bloqueado') txt = s.bloqueo.tipo === 'lluvia' ? 'La cancha está suspendida por lluvia: no se puede reservar.' : 'Bloqueada: ' + esc(s.bloqueo.motivo) + '. Los bloqueos los carga y los quita el administrador.';
  else if (s.tipo === 'fijo') txt = 'Es el turno fijo de ' + esc(nombreCompleto(clienteDe(s.turno.id_cliente))) + '. La reserva de esta semana se crea sola cuando faltan ' + SEMANAS_FIJO + ' semanas.';
  else if (s.tipo === 'sin_tarifa') txt = 'No hay precio cargado para este turno. El administrador lo carga en Tarifas.';
  const levantar = s.tipo === 'bloqueado' && s.bloqueo.tipo === 'lluvia' && suspendidosHoy(c.id_cancha).length
    ? '<div class="pila"><button type="button" class="btn ancho" data-act="agLevantar" data-cancha="' + c.id_cancha + '">' + I.sol + 'Levantar la suspensión</button></div>' : '';
  return '<h2 id="p-titulo" tabindex="-1">' + esc(c.nombre) + ' · ' + A.hora + ' a ' + horaFin(A.hora) + '</h2><p>' + txt + '</p>' + levantar + '<button type="button" class="enlace" data-act="agCerrar">Volver a la agenda</button>';
}
function panelLevantar() {
  const c = canchaDe(ui.ag.idCancha), sus = suspendidosHoy(c.id_cancha), hoy = jornadaHoy();
  const canceladas = DB.reservas.filter(r => r.id_cancha === c.id_cancha && r.fecha === hoy && r.cancelada_por === 'complejo' && r.motivo_cancelacion === 'lluvia' && inicioDe(r.fecha, r.hora).getTime() > Date.now())
    .sort((a, b) => opMin(a.hora) - opMin(b.hora));
  if (!sus.length) return '<h2 id="p-titulo" tabindex="-1">' + esc(c.nombre) + '</h2><p>La cancha no tiene turnos suspendidos por lluvia.</p><button type="button" class="enlace" data-act="agCerrar">Volver a la agenda</button>';
  return '<h2 id="p-titulo" tabindex="-1">Levantar la suspensión de la ' + esc(c.nombre) + '</h2>' +
    '<p class="sub">Los ' + sus.length + ' turnos suspendidos, desde las ' + sus.map(b => b.hora).sort((a, b) => opMin(a) - opMin(b))[0] + ', vuelven a estar libres para reservar. Si alguien estaba en la lista de espera de esos turnos, se le avisa.</p>' +
    (canceladas.length
      ? '<div class="caja-v"><b>Las reservas canceladas por la lluvia no vuelven solas.</b> La seña ya quedó como saldo a favor de cada cliente. Si quieren jugar igual, escribiles para que reserven de nuevo:<ul class="lista-l">' +
        canceladas.map(r => { const cli = clienteDe(r.id_cliente); return '<li>' + r.hora + ' · ' + esc(nombreCompleto(cli)) + ' · <a href="' + whatsappCliente(cli, 'Hola ' + cli.nombre + ', paró la lluvia y la ' + c.nombre + ' volvió a estar disponible. Tu seña te quedó como saldo a favor: si querés, reservá de nuevo el turno de las ' + r.hora + '.') + '" target="_blank" rel="noopener">WhatsApp</a></li>'; }).join('') + '</ul></div>'
      : '') +
    '<div class="pila"><button type="button" class="btn ancho" data-act="agSiLevantar" data-cancha="' + c.id_cancha + '">Levantar la suspensión</button><button type="button" class="btn-s ancho" data-act="agCerrar">No, dejarla suspendida</button></div>';
}
function panelTurno(r) {
  const A = ui.ag, c = canchaDe(r.id_cancha), cli = clienteDe(r.id_cliente), k = claveAg(r), E = ESTADO_AG[k];
  const tf = r.id_turno_fijo ? DB.turnosFijos.find(t => t.id_turno_fijo === r.id_turno_fijo) : null;
  let h = '<h2 id="p-titulo" tabindex="-1">' + esc(c.nombre) + ' · ' + r.hora + ' a ' + horaFin(r.hora) + '</h2>' +
    '<p class="sub">' + esc(diaAmigable(r.fecha, true)) + ' · ' + (c.techada ? 'techada' : 'descubierta') + (tf ? ' · turno fijo de los ' + DIAS[tf.dia_semana].toLowerCase() : '') + (r.canal ? ' · llegó por ' + esc(r.canal.toLowerCase()) : '') + (enCurso(r.fecha, r.hora) ? ' · en juego ahora' : '') + '</p>' +
    '<p class="chip-e ' + E.cls + '">' + I[E.ic] + E.txt + '</p><h3>Cliente</h3>' + tarjetaCliente(cli, true);
  if (A.pin === cli.id_cliente) h += bloquePin(cli, A.pinEstado);
  const nom = cli.nombre;
  const msj = r.estado === ESTADOS.PEND
    ? 'Hola ' + nom + ', te escribimos del complejo. Tenés el turno ' + diaAmigable(r.fecha) + ' a las ' + r.hora + ' en la ' + c.nombre + ' sin seña. Pagala desde Mis reservas para confirmarlo.'
    : 'Hola ' + nom + ', te escribimos del complejo por tu turno ' + diaAmigable(r.fecha) + ' a las ' + r.hora + ' en la ' + c.nombre + '.';
  h += '<div class="pila"><a class="btn wa ancho" href="' + whatsappCliente(cli, msj) + '" target="_blank" rel="noopener">' + I.chat + (r.estado === ESTADOS.PEND ? 'Recordarle la seña por WhatsApp' : 'Escribirle por WhatsApp') + '</a></div>';
  const sena = senaPagada(r);
  h += '<h3>Pago</h3>';
  if (r.estado === ESTADOS.PEND) {
    h += '<dl class="filas"><div><dt>Precio del turno</dt><dd>' + money(r.precio) + '</dd></div><div><dt>Seña (Mercado Pago)</dt><dd>' + money(senaDe(r.precio)) + ' sin pagar</dd></div></dl>' +
      '<div class="reloj"><b class="cond" data-vence="' + vencimientoDe(r).getTime() + '" aria-hidden="true"></b><span>para que pague la seña desde su cuenta. Si no, el turno se libera solo.</span></div>' +
      '<p class="sub">La seña solo se paga por Mercado Pago desde Mis reservas. En el mostrador no se cobran señas.</p>' + botonCancelar(r);
  } else if (r.estado === ESTADOS.CONF) {
    const pl = planSaldo(r);
    h += '<dl class="filas"><div><dt>Precio del turno</dt><dd>' + money(r.precio) + '</dd></div><div><dt>Seña pagada</dt><dd>− ' + money(sena) + '</dd></div>' +
      (pl.aplicado ? '<div class="menos"><dt>Saldo a favor del cliente</dt><dd>− ' + money(pl.aplicado) + '</dd></div>' : '') +
      '<div class="total"><dt>A cobrar</dt><dd>' + money(pl.aCobrar) + '</dd></div></dl>';
    if (puedeRegistrarAsistencia(r)) {
      h += (cli.verificado ? '' : '<div class="caja-v"><b>Primera vez en el complejo.</b> Pedile el DNI y comparalo antes de cobrar.<label class="tilde" style="margin:6px 0 0"><input type="checkbox" id="verif"' + (A.verif ? ' checked' : '') + '><span>Vi el documento y el número coincide: ' + dniLindo(cli.dni) + '</span></label></div>') +
        (pl.aCobrar ? '<fieldset><legend>¿Cómo paga los ' + money(pl.aCobrar) + '?</legend><div class="medios">' + MEDIOS.map(m => '<label><input type="radio" name="medio" value="' + m + '"' + (A.medio === m ? ' checked' : '') + '><span>' + m + '</span></label>').join('') + '</div></fieldset>' : '') +
        '<p class="error" id="err-cobro" role="alert"></p>' +
        '<div class="pila"><button type="button" class="btn ancho" data-act="agCobrar" data-id="' + r.id_reserva + '">' + (pl.aCobrar ? 'Cobrar ' + money(pl.aCobrar) + ' y marcar presente' : 'Marcar presente (no queda nada por cobrar)') + '</button>' +
        '<button type="button" class="btn-s ancho" data-act="agAusente" data-id="' + r.id_reserva + '">' + I.cruz + 'No se presentó</button></div>' +
        (A.confirmarAusente === r.id_reserva ? '<div class="caja-r"><b>¿Marcar como ausente?</b> La seña de ' + money(sena) + ' no se devuelve y la ausencia queda en el reporte del cliente.<div class="acciones"><button type="button" class="btn rojo" data-act="agSiAusente" data-id="' + r.id_reserva + '">Sí, ausente</button><button type="button" class="btn-s" data-act="agNoAusente">No</button></div></div>' : '');
    } else h += '<p class="sub">El cobro y la asistencia se registran el día del turno.</p>';
    h += botonCancelar(r);
  } else if (r.estado === ESTADOS.REAL) {
    const cob = pagosDe(r.id_reserva).filter(p => p.tipo === 'saldo');
    h += '<div class="caja-b">Jugado. ' + cob.map(p => p.medio_pago === MEDIO_SALDO ? 'Se usaron ' + money(p.monto) + ' de saldo a favor.' : 'Se cobraron ' + money(p.monto) + ' en ' + esc(p.medio_pago.toLowerCase()) + '.').join(' ') + '</div>';
  } else if (r.estado === ESTADOS.AUS) {
    h += '<div class="caja-r">No se presentó. La seña no se devuelve y la ausencia cuenta para el reporte del cliente.</div>';
  }
  if ((r.estado === ESTADOS.REAL || r.estado === ESTADOS.AUS) && r.fecha === jornadaHoy()) {
    h += A.confirmarCorregir === r.id_reserva
      ? '<div class="caja-v"><b>¿Volver a Confirmada?</b> ' + (r.estado === ESTADOS.REAL ? 'Se anula el cobro registrado y, si se usó saldo a favor, vuelve a la cuenta del cliente.' : 'Se borra la ausencia.') + ' Usalo solo para corregir un error.' +
        '<div class="acciones"><button type="button" class="btn" data-act="agSiCorregir" data-id="' + r.id_reserva + '">Sí, corregir</button><button type="button" class="btn-s" data-act="agNoCorregir">No</button></div></div>'
      : '<button type="button" class="enlace" data-act="agCorregir" data-id="' + r.id_reserva + '">Me equivoqué: volver a Confirmada</button>';
  }
  return h + '<button type="button" class="enlace" data-act="agCerrar" style="margin-top:14px">Volver a la agenda</button>';
}
function botonCancelar(r) {
  if (inicioDe(r.fecha, r.hora).getTime() <= Date.now()) return '';
  if (ui.ag.confirmarCancel !== r.id_reserva) return '<button type="button" class="enlace" data-act="agCancelar" data-id="' + r.id_reserva + '" style="margin-top:12px">Cancelar a pedido del cliente</button>';
  const pv = previewCancelacion(r), resta = inicioDe(r.fecha, r.hora).getTime() - Date.now();
  const txt = pv.pendiente ? 'No pagó la seña, así que se cancela sin cargo.' : pv.conSaldo ? 'Faltan ' + faltan(resta) + ': la seña de ' + money(pv.sena) + ' le queda como saldo a favor.' : 'Faltan ' + faltan(resta) + ', menos de 24 h: <b>pierde la seña de ' + money(pv.sena) + '</b>.';
  return '<div class="caja-r"><b>¿Cancelar este turno?</b> ' + txt + (r.id_turno_fijo ? ' Se cancela solo esta fecha; el turno fijo sigue.' : '') +
    '<div class="acciones"><button type="button" class="btn rojo" data-act="agSiCancelar" data-id="' + r.id_reserva + '">Sí, cancelar</button><button type="button" class="btn-s" data-act="agNoCancelar">No</button></div></div>';
}
function resultadosClientes(q, selId) {
  const t = normaliza(q).trim();
  if (t.length < 2) return '';
  const td = soloDig(q);
  const enc = DB.clientes.filter(x => normaliza(x.nombre + ' ' + x.apellido).indexOf(t) >= 0 || (td.length >= 2 && (x.dni.indexOf(td) >= 0 || x.telefono.indexOf(td) >= 0)));
  if (!enc.length) return '<li class="sub">No hay clientes con "' + esc(q) + '". Si no tiene cuenta, que se registre desde la página con su DNI.</li>';
  return enc.slice(0, 6).map(x => '<li><button type="button" data-act="elegirCli" data-id="' + x.id_cliente + '" aria-pressed="' + (selId === x.id_cliente) + '"><b>' + esc(nombreCompleto(x)) + '</b><small>DNI ' + dniLindo(x.dni) + ' · ' + esc(telLindo(x.telefono)) + (x.bloqueado ? ' · bloqueado' : !x.verificado ? ' · DNI sin verificar' : '') + '</small></button></li>').join('');
}
function panelCargar() {
  const A = ui.ag, p0 = A.slot.split('|'), c = canchaDe(Number(p0[0])), hr = p0[1], precio = tarifaDe(c.id_cancha, A.fecha, hr);
  const sel = A.cliSel ? clienteDe(A.cliSel) : null;
  let h = '<h2 id="p-titulo" tabindex="-1">Cargar reserva</h2><p class="sub">' + esc(c.nombre) + ' (' + (c.techada ? 'techada' : 'descubierta') + ') · ' + esc(diaAmigable(A.fecha)) + ' ' + hr + ' a ' + horaFin(hr) + ' · ' + money(precio) + ', seña ' + money(senaDe(precio)) + '</p>' +
    '<label class="campo">Buscar cliente por DNI, nombre o teléfono<input id="q-cli" type="search" autocomplete="off" value="' + esc(A.q || '') + '" data-input="agBuscar" aria-controls="res-cli"></label>' +
    '<ul class="resultados" id="res-cli" aria-label="Clientes encontrados">' + resultadosClientes(A.q || '', A.cliSel) + '</ul>';
  if (sel) {
    let problema = limitesCliente(sel, true);
    if (!problema && A.fijo && !sel.verificado) problema = 'Para un turno fijo el DNI tiene que estar verificado.';
    if (!problema && A.fijo && DB.turnosFijos.some(t => !t.fecha_baja && t.id_cancha === c.id_cancha && t.dia_semana === diaSemana(A.fecha) && t.hora === hr)) problema = 'Ya hay un turno fijo en ese día y horario.';
    h += '<h3>Cliente elegido</h3>' + tarjetaCliente(sel, false) +
      '<label class="campo" style="margin-top:12px">Llegó por<select id="canal">' + CANALES.map(x => '<option' + (A.canal === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>' +
      '<label class="tilde"><input type="checkbox" id="fijo"' + (A.fijo ? ' checked' : '') + '><span>Turno fijo: repetir todos los ' + DIAS[diaSemana(A.fecha)].toLowerCase() + ' a las ' + hr + '</span></label>' +
      (problema ? '<div class="caja-r">' + esc(problema) + '</div>'
        : '<div class="caja-v">La reserva queda <b>sin seña</b>. ' + (A.fijo ? 'Se crean las próximas ' + SEMANAS_FIJO + ' semanas; cada seña vence 24 h antes de su turno.' : 'El cliente tiene ' + C().plazo + ' minutos para pagarla desde Mis reservas; si no, el turno se libera.') + ' Avisale por WhatsApp.</div>') +
      (A.tfConflictos ? '<ul class="lista-l">' + A.tfConflictos.map(x => '<li>' + esc(fmtFechaLarga(x.fecha)) + ': ' + esc(x.motivo) + '</li>').join('') + '</ul>' : '') +
      '<div class="pila"><button type="button" class="btn ancho" data-act="agConfirmarCarga"' + (problema ? ' aria-disabled="true"' : '') + '>Cargar reserva</button></div>';
  }
  return h + '<button type="button" class="enlace" data-act="agCerrar" style="margin-top:14px">Volver a la agenda</button>';
}
function panelLluvia() {
  const c = canchaDe(ui.ag.idCancha), af = afectadosPorLluvia(c.id_cancha);
  const sig = horasDelDia().find(h => inicioDe(jornadaHoy(), h).getTime() > Date.now());
  if (!sig) return '<h2 id="p-titulo" tabindex="-1">Suspender ' + esc(c.nombre) + '</h2><p>Ya no quedan turnos por jugar hoy.</p><button type="button" class="enlace" data-act="agCerrar">Volver a la agenda</button>';
  return '<h2 id="p-titulo" tabindex="-1">Suspender ' + esc(c.nombre) + ' por lluvia</h2><p class="sub">Desde las ' + sig + ' hasta el cierre. Los turnos libres quedan bloqueados para que nadie los reserve.</p>' +
    (af.length ? '<h3>Reservas afectadas</h3><ul class="lista-l">' + af.map(r => '<li>' + r.hora + ' · ' + esc(nombreCompleto(clienteDe(r.id_cliente))) + ' · ' + (r.estado === ESTADOS.CONF ? 'la seña de ' + money(senaPagada(r)) + ' le queda a favor' : 'no pagó seña, se libera') + '</li>').join('') + '</ul>' : '<p>No hay reservas en esa franja.</p>') +
    '<div class="caja-v">A cada cliente le llega el aviso en Mis reservas. Si querés, escribiles también por WhatsApp desde cada turno.</div>' +
    '<div class="pila"><button type="button" class="btn ancho" data-act="agSiLluvia" data-cancha="' + c.id_cancha + '">Suspender ' + (af.length ? af.length + (af.length === 1 ? ' reserva' : ' reservas') : 'la cancha') + '</button><button type="button" class="btn-s ancho" data-act="agCerrar">No suspender</button></div>';
}

/* ===== Personal: turnos fijos (RF13, CU09) ===== */
VISTAS.turnos = function () {
  const tfs = DB.turnosFijos.slice().sort((a, b) => (a.fecha_baja ? 1 : 0) - (b.fecha_baja ? 1 : 0) || a.dia_semana - b.dia_semana || opMin(a.hora) - opMin(b.hora));
  let h = '<div class="pagina una"><h1 id="titulo" tabindex="-1">Turnos fijos<small>Se crean desde la Agenda: tocá un turno libre, elegí al cliente y marcá "Turno fijo". El sistema mantiene creadas las reservas de las próximas ' + SEMANAS_FIJO + ' semanas.</small></h1>';
  if (!tfs.length) return h + vacio('No hay turnos fijos') + '</div>';
  h += '<div class="lista">' + tfs.map(t => {
    const cli = clienteDe(t.id_cliente), can = canchaDe(t.id_cancha);
    const fut = DB.reservas.filter(r => r.id_turno_fijo === t.id_turno_fijo && inicioDe(r.fecha, r.hora).getTime() > Date.now()).sort((a, b) => a.fecha.localeCompare(b.fecha));
    return '<article class="res' + (t.fecha_baja ? ' pasada' : '') + '">' + cuadro(can) + '<div><div class="tags"><p class="estado ' + (t.fecha_baja ? 'e-gris' : 'e-ok') + '">' + (t.fecha_baja ? I.cruz + 'Dado de baja el ' + t.fecha_baja.split('-').reverse().join('/') : I.ok + 'Vigente') + '</p></div>' +
      '<h3>' + DIAS[t.dia_semana] + 's ' + t.hora + ' a ' + horaFin(t.hora) + '</h3><p class="det">' + esc(can.nombre) + ' · ' + esc(nombreCompleto(cli)) + ' · tel. ' + esc(telLindo(cli.telefono)) + '</p>' +
      (fut.length ? '<p class="plata-l">' + fut.map(r => esc(r.fecha.split('-').reverse().slice(0, 2).join('/')) + ': ' + (r.estado === ESTADOS.CONF ? 'confirmada' : r.estado === ESTADOS.PEND ? 'falta seña' : esc(r.estado.toLowerCase()))).join(' · ') + '</p>' : '') +
      (t.fecha_baja ? '' : '<div class="acciones"><button type="button" class="btn-s peligro" data-act="bajaTF" data-id="' + t.id_turno_fijo + '">Dar de baja</button></div>') + '</div></article>';
  }).join('') + '</div></div>';
  return h;
};

/* ===== Personal: clientes (RF08, RF16, RF17) ===== */
VISTAS.clientes = function () {
  const K = ui.cli, adm = sesion.rol === 'administrador';
  const lista = (K.q.trim().length >= 2 ? DB.clientes.filter(x => normaliza(x.nombre + ' ' + x.apellido).indexOf(normaliza(K.q).trim()) >= 0 || (soloDig(K.q).length >= 2 && (x.dni.indexOf(soloDig(K.q)) >= 0 || x.telefono.indexOf(soloDig(K.q)) >= 0))) : DB.clientes.slice())
    .sort((a, b) => a.apellido.localeCompare(b.apellido) || a.nombre.localeCompare(b.nombre)).slice(0, 40);
  const sel = K.sel ? clienteDe(K.sel) : null;
  let h = '<div class="pagina agenda"><section><h1 id="titulo" tabindex="-1">Clientes</h1>' +
    '<label class="campo">Buscar por DNI, nombre o teléfono<input type="search" id="q-clientes" value="' + esc(K.q) + '" data-input="cliBuscar" autocomplete="off"></label>' +
    '<div class="tabla-cont"><table class="tabla"><thead><tr><th>Cliente</th><th>DNI</th><th>Teléfono</th><th>Estado</th><th></th></tr></thead><tbody id="tabla-clientes">' + filasClientes(lista) + '</tbody></table></div></section>';
  h += '<aside class="panel" aria-labelledby="p-titulo">';
  if (!sel) h += '<h2 id="p-titulo" tabindex="-1">Elegí un cliente</h2><p class="sub">Desde acá se verifica el DNI, se restablece el PIN' + (adm ? ' y se bloquea a quien no paga o falta seguido' : '') + '. El personal no crea cuentas: cada cliente se registra desde la página con su DNI.</p>';
  else {
    const rs = DB.reservas.filter(r => r.id_cliente === sel.id_cliente && r.cancelada_por !== 'complejo');
    const cnt = e => rs.filter(r => r.estado === e).length;
    h += '<h2 id="p-titulo" tabindex="-1">' + esc(nombreCompleto(sel)) + '</h2>' + tarjetaCliente(sel, true) + (K.pin === sel.id_cliente ? bloquePin(sel, K.pinEstado) : '') +
      '<dl class="filas" style="margin-top:12px"><div><dt>Jugados</dt><dd>' + cnt(ESTADOS.REAL) + '</dd></div><div><dt>Ausencias</dt><dd>' + cnt(ESTADOS.AUS) + '</dd></div><div><dt>Cancelaciones sin saldo</dt><dd>' + cnt(ESTADOS.CSS) + '</dd></div><div><dt>Saldo a favor</dt><dd>' + money(sel.saldo_a_favor) + '</dd></div></dl>' +
      '<div class="pila"><a class="btn wa ancho" href="' + whatsappCliente(sel, 'Hola ' + sel.nombre + ', te escribimos del complejo.') + '" target="_blank" rel="noopener">' + I.chat + 'Escribirle por WhatsApp</a></div>';
    if (!sel.verificado) h += '<div class="caja-v"><b>Verificar DNI.</b> Pedile el documento y comparalo.<label class="tilde" style="margin:6px 0 0"><input type="checkbox" id="cli-verif"' + (K.verif ? ' checked' : '') + '><span>Vi el documento y el número coincide: ' + dniLindo(sel.dni) + '</span></label><p class="error" id="err-verif" role="alert"></p><div class="acciones"><button type="button" class="btn" data-act="cliVerificar" data-id="' + sel.id_cliente + '">Marcar como verificado</button></div></div>';
    if (adm) {
      h += sel.bloqueado
        ? '<div class="pila"><button type="button" class="btn-s ancho" data-act="cliDesbloquear" data-id="' + sel.id_cliente + '">Desbloquear cliente</button></div>'
        : '<h3>Bloquear cliente</h3><p class="sub">Un cliente bloqueado no puede entrar ni recibir reservas, y no puede volver a registrarse con su DNI.</p><label class="campo">Motivo<input id="motivo-bloqueo" placeholder="Ej.: faltó 4 veces sin avisar"></label><p class="error" id="err-bloqueo" role="alert">' + esc(K.error) + '</p><button type="button" class="btn rojo ancho" data-act="cliBloquear" data-id="' + sel.id_cliente + '">Bloquear</button>';
    }
  }
  return h + '</aside></div>';
};
function filasClientes(lista) {
  if (!lista.length) return '<tr><td colspan="5">No hay clientes con esos datos.</td></tr>';
  return lista.map(x => '<tr><td>' + esc(nombreCompleto(x)) + '</td><td>' + dniLindo(x.dni) + '</td><td>' + esc(telLindo(x.telefono)) + '</td><td>' +
    (x.bloqueado ? '<span class="estado e-perdida">' + I.candado + 'Bloqueado</span>' : x.verificado ? '<span class="estado e-ok">' + I.ok + 'Verificado</span>' : '<span class="estado e-pend">' + I.dni + 'Sin verificar</span>') +
    '</td><td><button type="button" class="btn-s chico" data-act="cliVer" data-id="' + x.id_cliente + '"' + (ui.cli.sel === x.id_cliente ? ' aria-pressed="true"' : '') + '>Ver</button></td></tr>').join('');
}

/* ===== Administrador: canchas, tarifas, horarios, bloqueos, reportes y personal ===== */
VISTAS.canchasAdm = function () {
  const bajas = DB.canchas.filter(c => !c.activa);
  return '<div class="pagina una"><div class="cab"><h1 id="titulo" tabindex="-1">Canchas</h1><button type="button" class="btn" data-act="nuevaCancha">Dar de alta una cancha</button></div>' + fichasCanchas(true) +
    (bajas.length ? '<h2 class="sec-t">Canchas dadas de baja</h2><div class="hoja tabla-wrap"><table class="tabla"><tbody>' + bajas.map(c => '<tr><td>' + esc(c.nombre) + '</td><td>' + esc(c.superficie) + '</td><td>' + (c.techada ? 'Techada' : 'Descubierta') + '</td><td><button type="button" class="btn-s chico" data-act="reactivarCancha" data-id="' + c.id_cancha + '">Reactivar</button></td></tr>').join('') + '</tbody></table></div>' : '') + '</div>';
};
function modalCancha(id) {
  const c = id ? canchaDe(id) : { nombre: '', superficie: 'Césped sintético', techada: false };
  abrirModal(id ? 'Modificar cancha' : 'Dar de alta una cancha', '<form data-form="cancha" data-id="' + (id || '') + '" novalidate><label class="campo">Nombre<input name="nombre" value="' + esc(c.nombre) + '"></label>' +
    '<label class="campo">Superficie<input name="superficie" value="' + esc(c.superficie) + '"></label>' +
    '<label class="tilde"><input type="checkbox" name="techada"' + (c.techada ? ' checked' : '') + '><span>Cancha techada</span></label>' + (id ? '' : '<p class="sub">Después de crearla, cargá sus precios en Tarifas. Sin tarifa, sus turnos no se pueden reservar.</p>') +
    '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="button" class="btn-s" data-act="cerrarModal">Cancelar</button><button type="submit" class="btn">Guardar</button></div></form>');
}
VISTAS.tarifas = function () {
  const cans = canchasActivas();
  if (!cans.length) return '<div class="pagina una"><h1>Tarifas</h1>' + vacio('No hay canchas', 'Primero dá de alta una cancha.') + '</div>';
  if (!ui.tarifaCancha || !cans.some(c => c.id_cancha === ui.tarifaCancha)) ui.tarifaCancha = cans[0].id_cancha;
  return '<div class="pagina una"><h1 id="titulo" tabindex="-1">Tarifas<small>Precio del turno por día y franja. Franja nocturna: desde las ' + (C().noct || 'sin definir') + '. Un cambio de precio vale para las reservas que se creen después.</small></h1><div class="hoja"><form data-form="tarifas" novalidate>' +
    '<label class="campo" style="max-width:320px">Cancha<select data-change="tarifaCancha">' + cans.map(c => '<option value="' + c.id_cancha + '"' + (c.id_cancha === ui.tarifaCancha ? ' selected' : '') + '>' + esc(c.nombre) + '</option>').join('') + '</select></label>' +
    '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Día</th><th>Diurna</th><th>Nocturna</th></tr></thead><tbody>' + ORDEN_DIAS.map(d => {
      const f = fr => { const t = DB.tarifas.find(x => x.id_cancha === ui.tarifaCancha && x.dia_semana === d && x.franja === fr); return '<input type="number" min="1" step="1" inputmode="numeric" name="p_' + d + '_' + fr + '" aria-label="' + DIAS[d] + ', franja ' + fr + '" value="' + (t ? t.precio : '') + '">'; };
      return '<tr><th scope="row">' + DIAS[d] + '</th><td>' + f('diurna') + '</td><td>' + f('nocturna') + '</td></tr>';
    }).join('') + '</tbody></table></div><p class="sub" style="margin-top:8px">Si dejás un precio vacío, ese turno no se puede reservar.</p><p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="submit" class="btn">Guardar tarifas</button></div></form></div></div>';
};
VISTAS.config = function () {
  const c = DB.config;
  return '<div class="pagina una"><h1 id="titulo" tabindex="-1">Horarios<small>Cada turno dura una hora.</small></h1><div class="hoja"><form data-form="config" novalidate><div class="grid-form">' +
    '<label class="campo">Apertura<input name="horaApertura" type="time" step="3600" value="' + esc(c.horaApertura) + '"></label>' +
    '<label class="campo">Cierre<input name="horaCierre" type="time" step="3600" value="' + esc(c.horaCierre) + '"><span class="ayuda">Si es menor que la apertura, es del día siguiente (01:00 es la una de la madrugada).</span></label>' +
    '<label class="campo">Inicio de la franja nocturna<input name="horaNocturna" type="time" step="3600" value="' + esc(c.horaNocturna || '') + '"><span class="ayuda">Desde esta hora se cobra la tarifa nocturna.</span></label>' +
    '<label class="campo">Plazo para pagar la seña (minutos)<input name="plazoSenaMin" type="number" min="1" step="1" value="' + (c.plazoSenaMin || '') + '"><span class="ayuda">Se cuenta desde que se crea la reserva. En los turnos fijos, la seña vence 24 h antes.</span></label></div>' +
    '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="submit" class="btn">Guardar</button></div></form></div></div>';
};
VISTAS.bloqueos = function () {
  const cans = canchasActivas(), horas = horasDelDia(), hoy = jornadaHoy();
  const lista = DB.bloqueos.filter(b => b.fecha >= hoy).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id_cancha - b.id_cancha || opMin(a.hora) - opMin(b.hora));
  return '<div class="pagina una"><h1 id="titulo" tabindex="-1">Bloqueos<small>Para mantenimiento. Si el horario tiene reservas, se cancelan como cancelación del complejo: la seña queda a favor del cliente y se le avisa.</small></h1><div class="hoja"><form data-form="bloqueo" novalidate><div class="grid-form">' +
    '<label class="campo">Cancha<select name="cancha">' + cans.map(c => '<option value="' + c.id_cancha + '">' + esc(c.nombre) + '</option>').join('') + '</select></label>' +
    '<label class="campo">Fecha<input name="fecha" type="date" min="' + hoy + '" value="' + hoy + '"></label>' +
    '<label class="campo">Desde<select name="desde">' + horas.map(x => '<option>' + x + '</option>').join('') + '</select></label>' +
    '<label class="campo">Hasta (inclusive)<select name="hasta">' + horas.map((x, i) => '<option' + (i === horas.length - 1 ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label></div>' +
    '<label class="campo">Motivo<input name="motivo" placeholder="Ej.: mantenimiento del césped"></label><p class="error" id="form-error" role="alert"></p>' +
    '<div class="acciones"><button type="submit" class="btn">Bloquear</button></div></form></div><h2 class="sec-t">Bloqueos vigentes</h2>' +
    (lista.length ? '<div class="hoja tabla-wrap"><table class="tabla"><thead><tr><th>Fecha</th><th>Horario</th><th>Cancha</th><th>Motivo</th><th></th></tr></thead><tbody>' + lista.map(b => '<tr><td>' + esc(fmtFechaLarga(b.fecha)) + '</td><td>' + b.hora + ' a ' + horaFin(b.hora) + '</td><td>' + esc(canchaDe(b.id_cancha).nombre) + '</td><td>' + esc(b.motivo) + '</td><td><button type="button" class="btn-s chico" data-act="quitarBloqueo" data-id="' + b.id_bloqueo + '">Quitar</button></td></tr>').join('') + '</tbody></table></div>' : vacio('No hay bloqueos vigentes')) + '</div>';
};
VISTAS.reportes = function () {
  const hoy = jornadaHoy();
  if (!ui.repDesde) { ui.repDesde = addDias(hoy, -30); ui.repHasta = hoy; }
  const d = ui.repDesde, hs = ui.repHasta;
  let h = '<div class="pagina una"><h1 id="titulo" tabindex="-1">Reportes</h1><div class="hoja"><div class="grid-form"><label class="campo">Desde<input type="date" value="' + d + '" data-change="repDesde"></label><label class="campo">Hasta<input type="date" value="' + hs + '" data-change="repHasta"></label></div></div>';
  if (d > hs) return h + vacio('El rango de fechas no es válido', 'La fecha "Desde" no puede ser posterior a "Hasta".') + '</div>';
  const oc = reporteOcupacion(d, hs);
  h += '<div class="hoja"><h2>Ocupación por cancha y horario</h2><p class="sub">Turnos confirmados, jugados o con ausencia en ' + oc.dias + ' día(s). Entre paréntesis, el porcentaje de los días del rango.</p>' +
    '<div class="tabla-wrap"><table class="tabla calor"><thead><tr><th>Horario</th>' + oc.canchas.map(c => '<th>' + esc(c.nombre) + '</th>').join('') + '</tr></thead><tbody>' +
    oc.filas.map(f => '<tr><th scope="row">' + f.hora + '</th>' + oc.canchas.map(c => { const n = f.celdas[c.id_cancha] || 0, p = Math.round(n * 100 / oc.dias); return '<td style="--i:' + Math.min(1, p / 100).toFixed(2) + '">' + n + ' <small>(' + p + ' %)</small></td>'; }).join('') + '</tr>').join('') +
    '</tbody><tfoot><tr><th>Total</th>' + oc.canchas.map(c => '<td><b>' + oc.totales[c.id_cancha] + '</b> <small>(' + Math.round(oc.totales[c.id_cancha] * 100 / oc.turnosPorCancha) + ' %)</small></td>').join('') + '</tr></tfoot></table></div></div>';
  const ing = reporteIngresos(d, hs), dias = Object.keys(ing.porDia).sort(), meses = Object.keys(ing.porMes).sort();
  const maxD = Math.max.apply(null, dias.map(k => ing.porDia[k]).concat([1])), maxM = Math.max.apply(null, meses.map(k => ing.porMes[k]).concat([1]));
  h += '<div class="hoja"><h2>Ingresos por día y por mes</h2><p class="sub">Dinero cobrado (señas y saldos). El saldo a favor usado no cuenta como ingreso nuevo. Total: <b>' + money(ing.total) + '</b></p>';
  h += dias.length ? '<div class="doble"><div><h3>Por mes</h3>' + meses.map(k => '<div class="barra"><span>' + k.split('-').reverse().join('/') + '</span><i style="width:' + Math.max(2, ing.porMes[k] * 100 / maxM) + '%"></i><b>' + money(ing.porMes[k]) + '</b></div>').join('') + '</div>' +
    '<div><h3>Por día</h3><div class="scroll-v">' + dias.map(k => '<div class="barra"><span>' + k.split('-').reverse().slice(0, 2).join('/') + '</span><i style="width:' + Math.max(2, ing.porDia[k] * 100 / maxD) + '%"></i><b>' + money(ing.porDia[k]) + '</b></div>').join('') + '</div></div></div>' : vacio('No hay cobros en el rango');
  h += '</div>';
  const cl = reporteClientes(d, hs);
  h += '<div class="hoja"><h2>Cancelaciones y ausencias por cliente</h2><p class="sub">Solo las del cliente: las suspensiones del complejo no cuentan.</p>' + (cl.length ? '<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Cliente</th><th>DNI</th><th>Canceladas con saldo</th><th>Canceladas sin saldo</th><th>Ausencias</th></tr></thead><tbody>' +
    cl.map(x => '<tr><td>' + esc(nombreCompleto(x.cliente)) + (x.cliente.bloqueado ? ' <span class="estado e-perdida">Bloqueado</span>' : '') + '</td><td>' + dniLindo(x.cliente.dni) + '</td><td>' + x.ccs + '</td><td>' + x.css + '</td><td>' + x.aus + '</td></tr>').join('') + '</tbody></table></div>' : vacio('No hay cancelaciones ni ausencias en el rango')) + '</div></div>';
  return h;
};
VISTAS.personal = function () {
  const lista = DB.personal.slice().sort((a, b) => (a.activo === false ? 1 : 0) - (b.activo === false ? 1 : 0) || a.nombre.localeCompare(b.nombre));
  return '<div class="pagina una"><h1 id="titulo" tabindex="-1">Personal<small>Cuentas de acceso de los empleados (RF08).</small></h1>' +
    '<div class="hoja tabla-wrap"><table class="tabla"><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Estado</th><th></th></tr></thead><tbody>' + lista.map(p => '<tr><td>' + esc(p.nombre) + '</td><td>' + esc(p.usuario) + '</td><td>' + ROL_TXT[p.rol] + '</td><td>' + (p.activo === false ? 'Dado de baja' : 'Activo') + '</td><td>' +
      (p.rol === 'empleado' && p.activo !== false ? '<div class="acciones" style="margin:0"><button type="button" class="btn-s chico" data-act="editarEmpleado" data-id="' + p.id_personal + '">Modificar</button><button type="button" class="btn-s chico peligro" data-act="bajaEmpleado" data-id="' + p.id_personal + '">Dar de baja</button></div>' : '') +
      (p.rol === 'empleado' && p.activo === false ? '<button type="button" class="btn-s chico" data-act="reactivarEmpleado" data-id="' + p.id_personal + '">Reactivar</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' +
    '<div class="hoja"><h2>Dar de alta un empleado</h2><form data-form="empleado" novalidate><div class="grid-form"><label class="campo">Nombre<input name="nombre"></label><label class="campo">Usuario<input name="usuario" autocomplete="off"></label><label class="campo">Contraseña (8 o más)<input name="clave" type="password" autocomplete="new-password"></label></div>' +
    '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="submit" class="btn">Dar de alta</button></div></form></div></div>';
};

/* ==========================================================================
   ACCIONES, FORMULARIOS Y ARRANQUE
   ========================================================================== */
/* ----- Pago de la seña con Mercado Pago simulado (CU04) ----- */
function abrirPago(id) {
  exigir('cliente');
  liberarVencidas();
  const r = reservaDe(id);
  if (!r || r.id_cliente !== sesion.id) return aviso('La reserva no existe.', 'error');
  if (r.estado !== ESTADOS.PEND) { render(); return aviso(r.estado === ESTADOS.LIB ? 'El plazo para pagar la seña venció y el turno se liberó.' : 'La reserva no está pendiente de seña.', 'error'); }
  ui.pagoId = id; ui.mpBusy = false;
  const plan = planSena(r), can = canchaDe(r.id_cancha);
  const resumen = '<dl class="filas"><div><dt>Turno</dt><dd>' + esc(can.nombre) + ', ' + esc(diaAmigable(r.fecha)) + ' ' + r.hora + '</dd></div><div><dt>Seña (50 %)</dt><dd>' + money(plan.sena) + '</dd></div>' +
    (plan.aplicado > 0 ? '<div class="menos"><dt>Saldo a favor</dt><dd>− ' + money(plan.aplicado) + '</dd></div>' : '') + '<div class="total"><dt>A pagar</dt><dd>' + money(plan.aPagar) + '</dd></div></dl>' +
    // RF23: las reservas que cargó el personal, las de turnos fijos y las repetidas todavía no tienen la política aceptada.
    (r.politica_aceptada ? '' : '<div class="politica"><p><b>Política de cancelación.</b> ' + TEXTO_POLITICA + '</p><label class="tilde"><input type="checkbox" id="acepto-pago"><span>Acepto la política de cancelación</span></label><p class="error" id="err-pago" role="alert"></p></div>');
  if (plan.aPagar <= 0) abrirModal('Pagar la seña con saldo a favor', resumen + '<p class="caja-b">Tu saldo a favor cubre toda la seña: no hace falta pagar con Mercado Pago.</p><div class="acciones"><button type="button" class="btn-s" data-act="cerrarModal">Volver</button><button type="button" class="btn" data-act="mpResultado" data-res="aprobado">Confirmar con saldo a favor</button></div>');
  else abrirModal('Pagar la seña', '<p class="mp-marca">Mercado Pago <small>simulación</small></p>' + resumen +
    '<p class="sub">Esto es una simulación: no se conecta con Mercado Pago ni se piden datos de tarjeta. Elegí el resultado que querés probar.</p>' +
    '<div class="acciones"><button type="button" class="btn-s" data-act="cerrarModal">Cancelar</button><button type="button" class="btn-s peligro" data-act="mpResultado" data-res="rechazado">Simular rechazo</button><button type="button" class="btn" data-act="mpResultado" data-res="aprobado">Simular pago aprobado</button></div>');
}
function ejecutarPago(res) {
  if (ui.mpBusy) return;
  const casilla = $('#acepto-pago'), acepto = !casilla || casilla.checked;
  if (!acepto) {
    const p = $('#err-pago'); p.textContent = ''; setTimeout(() => { p.textContent = 'Marcá la casilla para seguir.'; }, 30);
    casilla.setAttribute('aria-invalid', 'true'); casilla.setAttribute('aria-describedby', 'err-pago'); casilla.focus();
    return;
  }
  ui.mpBusy = true; ui.pagoAcepto = acepto;
  const cuerpo = $('#modal-root .modal-body'), plan0 = planSena(reservaDe(ui.pagoId));
  cuerpo.innerHTML = '<div class="procesando" role="status"><span class="spinner"></span><p style="margin:0">' + (plan0.aPagar > 0 ? 'Enviando el pago a Mercado Pago (simulado)...' : 'Registrando el pago con saldo a favor...') + '</p></div>';
  setTimeout(() => {
    ui.mpBusy = false;
    const out = pagarSena(ui.pagoId, res, ui.pagoAcepto), cuerpo2 = $('#modal-root .modal-body');
    if (!cuerpo2) return;
    if (out.ok) {
      cuerpo2.innerHTML = '<div class="ok-cab">' + I.tilde + '<h2 style="font-size:18px">Reserva confirmada</h2></div><p>' + (out.plan.aPagar > 0 ? 'Mercado Pago aprobó el pago de ' + money(out.plan.aPagar) + ' (simulado).' : 'La seña se pagó con tu saldo a favor.') + '</p><div class="acciones"><button type="button" class="btn" data-act="cerrarModal">Listo</button></div>';
      anunciar('Pago aprobado. Tu reserva está confirmada.');
    } else if (out.rechazado) {
      cuerpo2.innerHTML = '<div class="caja-r"><b>Pago rechazado.</b> ' + esc(out.error) + '</div><div class="acciones"><button type="button" class="btn-s" data-act="cerrarModal">Cerrar</button><button type="button" class="btn" data-act="reintentarPago">Reintentar</button></div>';
    } else {
      cuerpo2.innerHTML = '<div class="caja-r"><b>No se pudo pagar.</b> ' + esc(out.error) + '</div><div class="acciones"><button type="button" class="btn" data-act="cerrarModal">Cerrar</button></div>';
    }
    render();
    const b = $('#modal-root .modal-body .btn'); if (b) b.focus();
  }, 900);
}

/* ----- Despachador de clics ----- */
const ACT = {
  overlay() { cerrarModal(); },
  cerrarModal() { cerrarModal(); },
  confirmOk() { const fn = ui.confirmFn; ui.confirmFn = null; cerrarModal(); if (fn) fn(); },
  nav(t) {
    const v = t.dataset.vista;
    if (v !== 'ingresoPersonal' && !navDe().some(i => i[0] === v)) return aviso('No tenés permiso para ver esa sección.', 'error');
    if (v === 'reservar' && ui.res.fase === 'ingreso') ui.res.fase = 'eligiendo';
    irA(v);
  },
  salir() {
    const eraPersonal = esPersonal();
    cerrarSesion(); ui.vista = null; ui.res = nuevoRes(); ui.ag = { fecha: null, modo: 'inicio' }; ui.registro = []; ui.cli = { q: '', sel: null, pin: null, verif: false, error: '' };
    render(); window.scrollTo(0, 0);
    aviso(eraPersonal ? 'Saliste del sistema del personal.' : 'Cerraste la sesión en este dispositivo.');
  },
  ingresoVista(t) { ui.ingreso.vista = t.dataset.v; ui.ingreso.error = ''; ui.ingreso.campo = null; render(); foco('#res-titulo'); },
  volverReserva() { ui.res.fase = 'eligiendo'; ui.ingreso.tras = null; render(); },
  // Reservar
  resDia(t) {
    const R = ui.res;
    if (!puedeCambiar()) return;
    R.fecha = t.dataset.fecha; R.hora = horaCercana(R.fecha, R.hora);
    if (R.idCancha && estadoSlot(R.idCancha, R.fecha, R.hora).tipo !== 'libre') R.idCancha = null;
    render(); foco('[data-act="resDia"][aria-checked="true"]');
  },
  resHora(t) {
    if (t.getAttribute('aria-disabled') === 'true' || !puedeCambiar()) return;
    const R = ui.res; R.hora = t.dataset.hora;
    if (R.idCancha && estadoSlot(R.idCancha, R.fecha, R.hora).tipo !== 'libre') R.idCancha = null;
    render(); foco('[data-act="resHora"][aria-checked="true"]');
    if (!canchasActivas().some(c => estadoSlot(c.id_cancha, R.fecha, R.hora).tipo === 'libre')) anunciar('A las ' + R.hora + ' está todo ocupado. Podés anotarte en la lista de espera de una cancha.');
  },
  resCancha(t) { if (!puedeCambiar()) return; ui.res.idCancha = Number(t.dataset.cancha); render(); foco('.cancha[aria-checked="true"]'); },
  espera(t, e) { e.stopPropagation(); alternarEspera(Number(t.dataset.cancha)); },
  expandir() { ui.abierto = !ui.abierto; render(); foco('[data-act="expandir"]'); },
  reservar() { accionReservar(); },
  pagar(t) { abrirPago(Number(t.dataset.id)); },
  mpResultado(t) { ejecutarPago(t.dataset.res); },
  reintentarPago() { cerrarModal(); abrirPago(ui.pagoId); },
  pagarDespues() { ui.res.despues = true; anunciar('El turno sigue retenido. Lo podés pagar desde Mis reservas.'); render(); foco('#pagar'); },
  cancelarRetenido(t) {
    const out = cancelarReserva(Number(t.dataset.id));
    if (!out.ok) aviso(out.error, 'error'); else { anunciar('Turno liberado.'); ui.res = nuevoRes(ui.res.fecha); }
    render();
  },
  otraReserva() { ui.res = nuevoRes(ui.res.fecha); ui.abierto = false; render(); foco('#titulo'); },
  calendario(t) { descargarCalendario(reservaDe(Number(t.dataset.id))); },
  // RF21: un solo botón reserva la misma cancha y horario. Si está ocupado, se muestra la grilla de ese día.
  // La política de cancelación se acepta al pagar la seña (RF23).
  repetir(t) {
    const f = t.dataset.fecha, h = t.dataset.hora, idC = Number(t.dataset.cancha);
    ui.res = nuevoRes(f); ui.res.hora = h; ui.abierto = false;
    if (estadoSlot(idC, f, h).tipo !== 'libre') { aviso('Ese turno ya está ocupado. Te mostramos los horarios de ese día.', 'error'); return irA('reservar'); }
    const out = crearReservaCliente(idC, f, h, false);
    if (!out.ok) { aviso(out.error, 'error'); return irA('reservar'); }
    ui.res.idCancha = idC; ui.res.idReserva = out.reserva.id_reserva;
    irA('reservar');
    anunciar('Turno reservado. Tenés ' + C().plazo + ' minutos para pagar la seña.');
    foco('#pagar');
  },
  irATurno(t) {
    ui.res = nuevoRes(t.dataset.fecha); ui.res.hora = t.dataset.hora;
    const idC = Number(t.dataset.cancha);
    if (estadoSlot(idC, ui.res.fecha, ui.res.hora).tipo === 'libre') ui.res.idCancha = idC;
    else aviso('Esa cancha ya está ocupada a esa hora. Elegí otra o anotate en la lista de espera.', 'error');
    irA('reservar');
  },
  // Mis reservas
  pedirCancelar(t) { const id = Number(t.dataset.id); ui.confirmando = ui.confirmando === id ? null : id; render(); foco('#res-' + id + ' [data-act="siCancelar"]'); },
  noCancelar(t) { ui.confirmando = null; render(); foco('#res-' + t.dataset.id + ' [data-act="pedirCancelar"]'); },
  siCancelar(t) {
    ui.confirmando = null;
    const out = cancelarReserva(Number(t.dataset.id));
    if (!out.ok) aviso(out.error, 'error');
    else { const r = out.resultado; aviso(r.estado === ESTADOS.LIB ? 'Turno cancelado sin cargo.' : r.conSaldo ? 'Turno cancelado. ' + money(r.sena) + ' quedaron como saldo a favor.' : 'Turno cancelado. Se perdió la seña.', r.conSaldo || r.estado === ESTADOS.LIB ? 'ok' : 'error'); }
    render(); foco('#t-ant');
  },
  leidos() { DB.avisos.forEach(a => { if (a.id_cliente === sesion.id) a.leido = true; }); guardar('avisos'); render(); anunciar('Avisos marcados como leídos.'); },
  salirEspera(t) { const out = salirEspera(Number(t.dataset.id)); if (!out.ok) aviso(out.error, 'error'); else anunciar('Saliste de la lista de espera.'); render(); },
  notif() {
    const on = localStorage.getItem(PREFIX + 'notif') === '1' && window.Notification && Notification.permission === 'granted';
    if (on) { localStorage.removeItem(PREFIX + 'notif'); render(); return anunciar('Avisos desactivados en este dispositivo.'); }
    if (!window.Notification) return aviso('Este navegador no permite avisos. Igual los ves en Mis reservas.', 'error');
    Notification.requestPermission().then(p => {
      if (p === 'granted') { localStorage.setItem(PREFIX + 'notif', '1'); aviso('Avisos activados en este dispositivo.'); }
      else aviso('El navegador no dio permiso para los avisos. Igual los ves en Mis reservas.', 'error');
      render();
    });
  },
  // Agenda
  agMover(t) { ui.ag = { fecha: addDias(ui.ag.fecha, Number(t.dataset.delta)), modo: 'inicio' }; render(); },
  agHoy() { ui.ag = { fecha: jornadaHoy(), modo: 'inicio' }; render(); },
  agTurno(t) { ui.ag = { fecha: ui.ag.fecha, modo: 'turno', idReserva: Number(t.dataset.id) }; render(); foco('#p-titulo'); },
  agCargar(t) { ui.ag = { fecha: ui.ag.fecha, modo: 'cargar', slot: t.dataset.cancha + '|' + t.dataset.hora, q: '', canal: 'Teléfono' }; render(); foco('#q-cli'); },
  agInfo(t) { ui.ag = { fecha: ui.ag.fecha, modo: 'info', idCancha: Number(t.dataset.cancha), hora: t.dataset.hora }; render(); foco('#p-titulo'); },
  agLluvia(t) { ui.ag = { fecha: ui.ag.fecha, modo: 'lluvia', idCancha: Number(t.dataset.cancha) }; render(); foco('#p-titulo'); },
  agCerrar() { ui.ag = { fecha: ui.ag.fecha, modo: 'inicio' }; render(); foco('#p-titulo'); },
  agCobrar(t) {
    const id = Number(t.dataset.id), verif = $('#verif'), medio = $('input[name="medio"]:checked');
    const out = registrarPresenteYCobro(id, medio ? medio.value : null, verif ? verif.checked : true);
    if (!out.ok) {
      const p = $('#err-cobro'); p.textContent = ''; setTimeout(() => { p.textContent = out.error; }, 30);
      const f = out.campo === 'verif' ? $('#verif') : $('input[name="medio"]'); if (f) f.focus();
      return;
    }
    const r = reservaDe(id), cli = clienteDe(r.id_cliente);
    anotar('Cobraste ' + money(out.plan.aCobrar) + ' a ' + nombreCompleto(cli) + (medio ? ' (' + medio.value.toLowerCase() + ')' : ''));
    aviso('Listo: ' + nombreCompleto(cli) + ' presente, cobrado ' + money(out.plan.aCobrar) + '.');
    ui.ag = { fecha: ui.ag.fecha, modo: 'turno', idReserva: id }; render(); foco('#p-titulo');
  },
  agAusente(t) { ui.ag.confirmarAusente = Number(t.dataset.id); render(); foco('[data-act="agSiAusente"]'); },
  agNoAusente() { ui.ag.confirmarAusente = null; render(); },
  agSiAusente(t) {
    const id = Number(t.dataset.id), out = registrarAusente(id);
    if (!out.ok) return aviso(out.error, 'error');
    anotar(nombreCompleto(clienteDe(reservaDe(id).id_cliente)) + ' no se presentó (' + reservaDe(id).hora + ')');
    ui.ag = { fecha: ui.ag.fecha, modo: 'turno', idReserva: id }; render(); foco('#p-titulo');
  },
  agCancelar(t) { ui.ag.confirmarCancel = Number(t.dataset.id); render(); foco('[data-act="agSiCancelar"]'); },
  agNoCancelar() { ui.ag.confirmarCancel = null; render(); },
  agSiCancelar(t) {
    const id = Number(t.dataset.id), r = reservaDe(id), cli = clienteDe(r.id_cliente), out = cancelarReserva(id);
    if (!out.ok) return aviso(out.error, 'error');
    anotar('Cancelaste ' + r.hora + ' ' + canchaDe(r.id_cancha).nombre + ' a pedido de ' + nombreCompleto(cli));
    aviso('Turno cancelado. Quedó libre.');
    ui.ag = { fecha: ui.ag.fecha, modo: 'inicio' }; render(); foco('#p-titulo');
  },
  agCorregir(t) { ui.ag.confirmarCorregir = Number(t.dataset.id); render(); foco('[data-act="agSiCorregir"]'); },
  agNoCorregir() { ui.ag.confirmarCorregir = null; render(); },
  agSiCorregir(t) {
    const id = Number(t.dataset.id), r = reservaDe(id), out = corregirAsistencia(id);
    if (!out.ok) return aviso(out.error, 'error');
    anotar('Corregiste ' + r.hora + ' ' + canchaDe(r.id_cancha).nombre + ': volvió a Confirmada' + (out.anulado ? ' (anulado el cobro de ' + money(out.anulado) + ')' : ''));
    aviso('Listo: el turno volvió a Confirmada.' + (out.anulado ? ' Devolvé los ' + money(out.anulado) + ' si ya los cobraste.' : ''));
    ui.ag = { fecha: ui.ag.fecha, modo: 'turno', idReserva: id }; render(); foco('#p-titulo');
  },
  agLevantar(t) { ui.ag = { fecha: ui.ag.fecha, modo: 'levantar', idCancha: Number(t.dataset.cancha) }; render(); foco('#p-titulo'); },
  agSiLevantar(t) {
    const idC = Number(t.dataset.cancha), out = levantarSuspension(idC);
    if (!out.ok) return aviso(out.error, 'error');
    anotar('Levantaste la suspensión por lluvia de la ' + canchaDe(idC).nombre + ' (' + out.turnos + (out.turnos === 1 ? ' turno)' : ' turnos)'));
    aviso('Suspensión levantada: ' + out.turnos + (out.turnos === 1 ? ' turno volvió' : ' turnos volvieron') + ' a estar libres.');
    ui.ag = { fecha: ui.ag.fecha, modo: 'inicio' }; render(); foco('#p-titulo');
  },
  agSiLluvia(t) {
    const out = suspenderPorLluvia(Number(t.dataset.cancha));
    if (!out.ok) return aviso(out.error, 'error');
    anotar('Suspendiste la ' + canchaDe(Number(t.dataset.cancha)).nombre + ' por lluvia (' + out.reservas + (out.reservas === 1 ? ' reserva)' : ' reservas)'));
    aviso('Cancha suspendida por lluvia. Se avisó a ' + out.reservas + (out.reservas === 1 ? ' cliente.' : ' clientes.'));
    ui.ag = { fecha: ui.ag.fecha, modo: 'inicio' }; render(); foco('#p-titulo');
  },
  elegirCli(t) { ui.ag.cliSel = Number(t.dataset.id); ui.ag.fijo = false; ui.ag.tfConflictos = null; render(); foco('#canal'); },
  agConfirmarCarga(t) {
    if (t.getAttribute('aria-disabled') === 'true') return;
    const A = ui.ag, p0 = A.slot.split('|'), idC = Number(p0[0]), hr = p0[1], canal = $('#canal') ? $('#canal').value : 'Teléfono', cli = clienteDe(A.cliSel);
    let out;
    if (A.fijo) {
      out = crearTurnoFijo({ idCliente: A.cliSel, idCancha: idC, dia: diaSemana(A.fecha), hora: hr });
      if (!out.ok) { A.tfConflictos = out.conflictos || null; aviso(out.error, 'error'); return render(); }
      anotar('Creaste el turno fijo de ' + nombreCompleto(cli) + ': ' + DIAS[diaSemana(A.fecha)].toLowerCase() + 's ' + hr);
      aviso('Turno fijo creado: ' + out.fechas.length + ' reservas sin seña. Cada seña vence 24 h antes de su turno.');
      const r = DB.reservas.find(x => x.id_turno_fijo === out.turno.id_turno_fijo && x.fecha === A.fecha);
      ui.ag = r ? { fecha: A.fecha, modo: 'turno', idReserva: r.id_reserva } : { fecha: A.fecha, modo: 'inicio' };
    } else {
      out = crearReservaPersonal(A.cliSel, idC, A.fecha, hr, canal);
      if (!out.ok) { aviso(out.error, 'error'); return render(); }
      anotar('Cargaste ' + hr + ' ' + canchaDe(idC).nombre + ' para ' + nombreCompleto(cli) + ' (' + canal.toLowerCase() + ')');
      aviso('Reserva cargada para ' + nombreCompleto(cli) + '. Queda sin seña hasta que la pague.');
      ui.ag = { fecha: A.fecha, modo: 'turno', idReserva: out.reserva.id_reserva };
    }
    render(); foco('#p-titulo');
  },
  pinPedir(t) {
    const id = Number(t.dataset.id);
    if (ui.vista === 'clientes') { ui.cli.pin = id; ui.cli.pinEstado = null; } else { ui.ag.pin = id; ui.ag.pinEstado = null; }
    render(); foco('[data-act="pinSi"]');
  },
  pinNo() { if (ui.vista === 'clientes') ui.cli.pin = null; else ui.ag.pin = null; render(); anunciar('No se restableció el PIN.'); },
  pinSi(t) {
    const out = restablecerPin(Number(t.dataset.id));
    if (!out.ok) return aviso(out.error, 'error');
    const st = { nuevo: out.pin };
    if (ui.vista === 'clientes') ui.cli.pinEstado = st; else ui.ag.pinEstado = st;
    anotar('Restableciste el PIN de ' + nombreCompleto(clienteDe(Number(t.dataset.id))));
    render(); anunciar('Nuevo PIN generado: ' + out.pin.split('').join(' ') + '.');
  },
  // Turnos fijos
  bajaTF(t) {
    const id = Number(t.dataset.id);
    confirmar('Dar de baja el turno fijo', 'Se cancelan las reservas futuras que todavía no se jugaron: las que no tienen seña se liberan sin cargo y las confirmadas siguen la política de 24 horas.', 'Dar de baja', () => {
      const out = bajaTurnoFijo(id);
      aviso(out.ok ? 'Turno fijo dado de baja. Liberadas: ' + out.liberadas + '. Con seña a favor: ' + out.conSaldo + '. Con seña perdida: ' + out.sinSaldo + '.' : out.error, out.ok ? 'ok' : 'error'); render();
    }, true);
  },
  // Clientes
  cliVer(t) { ui.cli.sel = Number(t.dataset.id); ui.cli.pin = null; ui.cli.verif = false; ui.cli.error = ''; render(); foco('#p-titulo'); },
  cliVerificar(t) {
    if (!$('#cli-verif') || !$('#cli-verif').checked) { const p = $('#err-verif'); p.textContent = ''; setTimeout(() => { p.textContent = 'Marcá la casilla después de ver el documento.'; }, 30); return $('#cli-verif').focus(); }
    const out = verificarCliente(Number(t.dataset.id));
    if (!out.ok) return aviso(out.error, 'error');
    anotar('Verificaste el DNI de ' + nombreCompleto(clienteDe(Number(t.dataset.id))));
    aviso('DNI verificado.'); render(); foco('#p-titulo');
  },
  cliBloquear(t) {
    const out = bloquearCliente(Number(t.dataset.id), ($('#motivo-bloqueo') || {}).value);
    if (!out.ok) { ui.cli.error = out.error; render(); return foco('#motivo-bloqueo'); }
    ui.cli.error = ''; aviso('Cliente bloqueado.'); render(); foco('#p-titulo');
  },
  cliDesbloquear(t) { const out = desbloquearCliente(Number(t.dataset.id)); aviso(out.ok ? 'Cliente desbloqueado.' : out.error, out.ok ? 'ok' : 'error'); render(); },
  // Administración
  nuevaCancha() { exigir('administrador'); modalCancha(null); },
  editarCancha(t) { exigir('administrador'); modalCancha(Number(t.dataset.id)); },
  bajaCancha(t) {
    exigir('administrador');
    const id = Number(t.dataset.id), c = canchaDe(id);
    confirmar('Dar de baja la cancha', 'La <strong>' + esc(c.nombre) + '</strong> deja de aparecer para reservar. Se conserva el historial.', 'Dar de baja', () => { const out = bajaCancha(id); aviso(out.ok ? 'Cancha dada de baja.' : out.error, out.ok ? 'ok' : 'error'); render(); }, true);
  },
  quitarBloqueo(t) { const out = quitarBloqueo(Number(t.dataset.id)); aviso(out.ok ? 'Bloqueo quitado.' : out.error, out.ok ? 'ok' : 'error'); render(); },
  editarEmpleado(t) {
    exigir('administrador');
    const p = personalDe(Number(t.dataset.id));
    abrirModal('Modificar empleado', '<form data-form="empleadoEdit" data-id="' + p.id_personal + '" novalidate><label class="campo">Nombre<input name="nombre" value="' + esc(p.nombre) + '"></label>' +
      '<label class="campo">Usuario<input name="usuario" value="' + esc(p.usuario) + '" autocomplete="off"></label>' +
      '<label class="campo">Contraseña nueva<input name="clave" type="password" autocomplete="new-password"><span class="ayuda">Dejala vacía para no cambiarla.</span></label>' +
      '<p class="error" id="form-error" role="alert"></p><div class="acciones"><button type="button" class="btn-s" data-act="cerrarModal">Cancelar</button><button type="submit" class="btn">Guardar</button></div></form>');
  },
  reactivarEmpleado(t) { const out = reactivarEmpleado(Number(t.dataset.id)); aviso(out.ok ? 'Empleado reactivado. Ya puede volver a entrar.' : out.error, out.ok ? 'ok' : 'error'); render(); },
  reactivarCancha(t) { const out = reactivarCancha(Number(t.dataset.id)); aviso(out.ok ? 'Cancha reactivada. Revisá que tenga precios cargados en Tarifas.' : out.error, out.ok ? 'ok' : 'error'); render(); },
  bajaEmpleado(t) {
    const id = Number(t.dataset.id), p = personalDe(id);
    confirmar('Dar de baja al empleado', '<strong>' + esc(p.nombre) + '</strong> ya no va a poder entrar al sistema.', 'Dar de baja', () => { const out = bajaEmpleado(id); aviso(out.ok ? 'Empleado dado de baja.' : out.error, out.ok ? 'ok' : 'error'); render(); }, true);
  }
};
// Mientras hay un turno sin pagar en la página de reservar, no se puede elegir otro.
function puedeCambiar() {
  const R = ui.res, r = R.idReserva ? reservaDe(R.idReserva) : null;
  if (R.fase === 'ingreso') { R.fase = 'eligiendo'; ui.ingreso.tras = null; return true; }
  if (!r || r.estado !== ESTADOS.PEND) { if (r) { const f = R.fecha; ui.res = nuevoRes(f); } return true; }
  anunciar('Ya tenés un turno sin pagar. Pagalo o cancelalo antes de elegir otro.');
  aviso('Ya tenés un turno sin pagar. Pagalo o cancelalo antes de elegir otro.', 'error');
  return false;
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  if (t.dataset.act === 'overlay' && e.target !== t) return;
  if (t.getAttribute('aria-disabled') === 'true' && t.dataset.act !== 'resHora') return;
  try { ACT[t.dataset.act](t, e); } catch (err) { aviso(err.message, 'error'); }
});

/* ----- Teclado: flechas en los grupos de opciones, Enter y Espacio en las tarjetas ----- */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && modalAbierto()) return cerrarModal();
  const t = e.target;
  if (!t || !t.getAttribute || t.getAttribute('role') !== 'radio') return;
  if ((e.key === 'Enter' || e.key === ' ') && t.tagName !== 'BUTTON') { e.preventDefault(); t.click(); return; }
  const paso = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!paso) return;
  const g = t.closest('[role="radiogroup"]');
  if (!g) return;
  e.preventDefault();
  const op = $$('[role="radio"]', g).filter(x => x.getAttribute('aria-disabled') !== 'true');
  const sig = op[(op.indexOf(t) + paso + op.length) % op.length];
  if (sig) sig.click();
});

/* ----- Cambios en campos ----- */
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'acepto') {
    ui.res.acepta = t.checked;
    if (t.checked && ui.res.errorPolitica) { ui.res.errorPolitica = false; $('#pol-err').textContent = ''; t.removeAttribute('aria-invalid'); t.removeAttribute('aria-describedby'); }
    return;
  }
  if (t.id === 'verif') { ui.ag.verif = t.checked; return; }
  if (t.name === 'medio') { ui.ag.medio = t.value; return; }
  if (t.id === 'canal') { ui.ag.canal = t.value; return; }
  if (t.id === 'fijo') { ui.ag.fijo = t.checked; ui.ag.tfConflictos = null; render(); foco('#fijo'); return; }
  if (t.id === 'cli-verif') { ui.cli.verif = t.checked; return; }
  const k = t.dataset && t.dataset.change;
  if (!k) return;
  if (k === 'agFecha') { if (t.value) { ui.ag = { fecha: t.value, modo: 'inicio' }; render(); } }
  else if (k === 'tarifaCancha') { ui.tarifaCancha = Number(t.value); render(); }
  else if (k === 'repDesde') { if (t.value) { ui.repDesde = t.value; render(); } }
  else if (k === 'repHasta') { if (t.value) { ui.repHasta = t.value; render(); } }
});
document.addEventListener('input', e => {
  const t = e.target, k = t.dataset && t.dataset.input;
  // Solo se redibuja la lista de resultados, para no perder el foco del buscador.
  if (k === 'agBuscar') { ui.ag.q = t.value; $('#res-cli').innerHTML = resultadosClientes(t.value, ui.ag.cliSel); }
  else if (k === 'cliBuscar') {
    ui.cli.q = t.value;
    const q = normaliza(t.value).trim(), qd = soloDig(t.value);
    const lista = (q.length >= 2 ? DB.clientes.filter(x => normaliza(x.nombre + ' ' + x.apellido).indexOf(q) >= 0 || (qd.length >= 2 && (x.dni.indexOf(qd) >= 0 || x.telefono.indexOf(qd) >= 0))) : DB.clientes.slice())
      .sort((a, b) => a.apellido.localeCompare(b.apellido) || a.nombre.localeCompare(b.nombre)).slice(0, 40);
    $('#tabla-clientes').innerHTML = filasClientes(lista);
  }
});

/* ----- Formularios ----- */
const datosForm = f => { const o = {}; $$('input,select,textarea', f).forEach(i => { if (!i.name) return; o[i.name] = i.type === 'checkbox' ? i.checked : i.value; }); return o; };
const errorForm = (msg, f) => { const e = (f && $('.error', f)) || $('#form-error'); if (e) { e.textContent = ''; setTimeout(() => { e.textContent = msg || ''; }, 30); } };
const FORMS = {
  ingresar(f) {
    const d = datosForm(f), out = iniciarSesionCliente(d.dni, d.pin);
    if (!out.ok) { ui.ingreso.error = out.error; ui.ingreso.campo = out.campo; render(); foco(out.campo === 'pin' ? '#i-pin' : '#i-dni'); return; }
    despuesDeIngresar();
  },
  registro(f) {
    const d = datosForm(f), out = registrarCliente(d);
    if (!out.ok) { errorForm(out.error, f); const c = $('[name="' + out.campo + '"]', f); if (c) c.focus(); return; }
    despuesDeIngresar();
  },
  ingresoPersonal(f) {
    const d = datosForm(f), out = iniciarSesionPersonal(d.usuario, d.clave);
    if (!out.ok) return errorForm(out.error, f);
    ui.vista = null; render(); window.scrollTo(0, 0); foco('main h1');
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
    aviso('Horarios guardados.'); render();
  },
  bloqueo(f) {
    const d = datosForm(f), base = { idCancha: Number(d.cancha), fecha: d.fecha, desde: d.desde, hasta: d.hasta, motivo: d.motivo };
    const out = crearBloqueos(base);
    if (out.conflictos) {
      return confirmar('Hay reservas en ese horario', 'Se van a cancelar ' + out.conflictos.length + ' reserva(s) como cancelación del complejo: ' + out.conflictos.map(r => esc(r.hora + ' (' + nombreCompleto(clienteDe(r.id_cliente)) + ')')).join(', ') + '. La seña de cada una queda a favor del cliente y se le avisa en Mis reservas.', 'Cancelar y bloquear', () => {
        const o2 = crearBloqueos(Object.assign({ forzar: true }, base));
        aviso(o2.ok ? 'Bloqueo creado. Reservas canceladas: ' + o2.canceladas + '.' : o2.error, o2.ok ? 'ok' : 'error'); render();
      }, true);
    }
    if (!out.ok) return errorForm(out.error, f);
    aviso('Bloqueo creado (' + out.cantidad + ' turno/s).'); render();
  },
  cancha(f) {
    const d = datosForm(f), out = guardarCancha({ id: f.dataset.id ? Number(f.dataset.id) : null, nombre: d.nombre, superficie: d.superficie, techada: d.techada });
    if (!out.ok) return errorForm(out.error, f);
    cerrarModal(); aviso('Cancha guardada.'); render();
  },
  empleadoEdit(f) {
    const out = modificarEmpleado(Number(f.dataset.id), datosForm(f));
    if (!out.ok) return errorForm(out.error, f);
    cerrarModal(); aviso('Empleado modificado.'); render();
  },
  empleado(f) {
    const out = crearEmpleado(datosForm(f));
    if (!out.ok) return errorForm(out.error, f);
    aviso('Empleado dado de alta.'); render();
  }
};
document.addEventListener('submit', e => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  try { FORMS[f.dataset.form](f); } catch (err) { aviso(err.message, 'error'); }
});

/* ----- Relojes y temporizador (vencimiento de señas, turnos fijos) ----- */
function relojes() {
  let vencio = false;
  $$('[data-vence]').forEach(el => {
    const resta = Math.max(0, Math.round((Number(el.dataset.vence) - Date.now()) / 1000));
    el.textContent = mmss(resta);
    if (!resta) vencio = true;
  });
  return vencio;
}
function tick() {
  if (!DB.config) return;
  const n = liberarVencidas() + generarTurnosFijos();
  const ae = document.activeElement, escribiendo = ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName);
  if (n && !modalAbierto() && !escribiendo) render();
}

/* ----- Arranque ----- */
function iniciar() {
  cargarDB();
  if (!DB.meta || !DB.config) sembrarDemo();
  restaurarSesion();
  if (location.hash === '#personal' && !esPersonal()) ui.vista = 'ingresoPersonal';
  render();
  try { history.replaceState({ vista: ui.vista }, ''); } catch (e) { /* file:// sin historial */ }
  setInterval(() => { if (relojes()) tick(); }, 1000);
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  window.addEventListener('storage', ev => {
    if (!ev.key || ev.key.indexOf(PREFIX) !== 0) return;
    cargarDB(); restaurarSesion();
    const ae = document.activeElement;
    if (!modalAbierto() && !(ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName))) render();
  });
}
iniciar();
})();
