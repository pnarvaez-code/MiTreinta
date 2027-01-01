/* ====================== CONFIG ====================== */
const C_VENTA = '#0d9488', C_GASTO = '#e11d48';
const RUBROS = {
  'Productos': { nombre: 'Productos', corto: 'Productos', emoji: '📦', bg: 'bg-indigo-100', card: 'bg-indigo-900' },
  'Servicios': { nombre: 'Servicios', corto: 'Servicios', emoji: '🛠️', bg: 'bg-slate-200',  card: 'bg-slate-800' },
  'Otros':     { nombre: 'Otros',     corto: 'Otros',     emoji: '💼', bg: 'bg-emerald-100', card: 'bg-emerald-700' }
};
const METODOS = ['Efectivo', 'Transferencia / Alias', 'QR / Tarjeta'];
const METODO_CORTO = { 'Efectivo': 'Efectivo', 'Transferencia / Alias': 'Transferencia', 'QR / Tarjeta': 'QR / Tarjeta' };
const atajosPorRubro = {
  'Productos': { venta: ['Venta mostrador', 'Pedido delivery', 'Venta mayorista'], gasto: ['Compra de mercadería', 'Envases / insumos'] },
  'Servicios': { venta: ['Servicio prestado', 'Mantenimiento', 'Asesoría'], gasto: ['Herramientas', 'Transporte / combustible'] },
  'Otros':     { venta: ['Ingreso extra', 'Comisión'], gasto: ['Alquiler', 'Luz / Agua / Internet'] }
};
const SECCIONES = {
  inicio:       { t: 'Inicio',        ico: '🏠' },
  movs:         { t: 'Movimientos',   ico: '📋' },
  registrar:    { t: 'Registrar',     ico: '➕', oculto: true },
  stock:        { t: 'Inventario',    ico: '📦' },
  fiados:       { t: 'Fiados',        ico: '💸', mas: true, desc: 'Cobrá lo que te deben' },
  clientes:     { t: 'Clientes',      ico: '👥', mas: true, desc: 'Contactos y compras' },
  proveedores:  { t: 'Proveedores',   ico: '🚚', mas: true, desc: 'Pedidos por WhatsApp' },
  cotizaciones: { t: 'Cotizaciones',  ico: '🧾', mas: true, desc: 'Presupuestos ilimitados' },
  reportes:     { t: 'Estadísticas',  ico: '📊', mas: true, desc: 'Gráficos y Excel' },
  tienda:       { t: 'Tienda virtual', ico: '🏪', mas: true, desc: 'Vendé por WhatsApp' },
  ajustes:      { t: 'Ajustes',       ico: '⚙️', mas: true, desc: 'Negocio y alertas' },
  usuarios:     { t: 'Usuarios',      ico: '🛡️', mas: true, desc: 'Gestionar accesos', adminOnly: true },
  mas:          { t: 'Más funciones', ico: '▦', oculto: true }
};

/* ====================== SESIÓN ====================== */
const Sesion = {
  token: () => localStorage.getItem('mt_token') || '',
  usuario() { try { return JSON.parse(localStorage.getItem('mt_user')) || null; } catch (e) { return null; } },
  guardar(token, usuario) {
    if (token) localStorage.setItem('mt_token', token);
    if (usuario) localStorage.setItem('mt_user', JSON.stringify(usuario));
  },
  borrar() { localStorage.removeItem('mt_token'); localStorage.removeItem('mt_user'); }
};
const esAdmin = () => Sesion.usuario()?.rol === 'admin';

/* ====================== LLAMADAS AL BACKEND ====================== */
// Único punto de acceso a la API: agrega el token y convierte los errores en mensajes claros.
async function api(ruta, { method = 'GET', body } = {}) {
  const headers = {};
  const token = Sesion.token();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(API + ruta, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw Object.assign(new Error('Sin conexión con el servidor'), { status: 0 });
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data !== null) return data;
  if (res.status === 401 && token && !ruta.startsWith('/auth/login') && !ruta.startsWith('/auth/register') && token === Sesion.token()) {
    cerrarSesion('Tu sesión venció. Volvé a iniciar sesión.');
  }
  const detalle = typeof data?.detail === 'string' ? data.detail
    : Array.isArray(data?.detail) ? 'Revisá los datos ingresados'
    : res.ok ? 'El servidor respondió algo inesperado' : `Error del servidor (${res.status})`;
  throw Object.assign(new Error(detalle), { status: res.status || 0 });
}

/* ====================== ALMACÉN LOCAL ====================== */
// Estos datos viven en el dispositivo y se separan por cuenta, para que dos usuarios
// del mismo navegador no vean los clientes o cotizaciones del otro.
const CLAVES_CUENTA = ['mt_ajustes', 'mt_clientes', 'mt_proveedores', 'mt_cotizaciones', 'mt_ult_alerta', 'mt_prod_imgs', 'mt_clientes_extra', 'mt_clave_publica'];
const LS = {
  clave(k) { return CLAVES_CUENTA.includes(k) ? `${k}::${Sesion.usuario()?.id ?? 'sin-sesion'}` : k; },
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(LS.clave(k))); return v ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(LS.clave(k), JSON.stringify(v)); return true; } catch (e) { return false; } }
};
const AJUSTES_BASE = { negocio: 'MiTreinta', whatsapp: '', umbral: 2, pie: '¡Gracias por tu compra!' };
let ajustes = { ...AJUSTES_BASE };
let clientesLocal = {};   // { nombre: { telefono, ruc, email, direccion, notas, banco, alias, titular } }
let proveedores = [];     // [{ id, nombre, telefono, rubro, notas }]
let cotizaciones = [];    // [{ id, numero, cliente, telefono, items, fecha, validez, notas, estado }]
let codigoTienda = '';

// Los datos guardados por versiones anteriores (sin cuenta) pasan a la primera cuenta que entra.
function reclamarDatosLocales() {
  if (!Sesion.usuario()) return;
  CLAVES_CUENTA.forEach(k => {
    const viejo = localStorage.getItem(k);
    if (viejo === null || localStorage.getItem(LS.clave(k)) !== null) return;
    localStorage.removeItem(k);
    try { localStorage.setItem(LS.clave(k), viejo); } catch (e) { localStorage.setItem(k, viejo); }
  });
}
function cargarCuenta() {
  reclamarDatosLocales();
  const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  const lista = (v) => Array.isArray(v) ? v : [];
  ajustes = { ...AJUSTES_BASE, ...objeto(LS.get('mt_ajustes', {})) };
  clientesLocal = objeto(LS.get('mt_clientes', {}));
  proveedores = lista(LS.get('mt_proveedores', []));
  cotizaciones = lista(LS.get('mt_cotizaciones', []));
  // Clientes que una versión anterior guardó en una lista aparte y nunca se mostraban
  const extra = lista(LS.get('mt_clientes_extra', []));
  if (extra.length) {
    extra.forEach(c => {
      if (!c?.nombre || clientesLocal[c.nombre]) return;
      clientesLocal[c.nombre] = { ruc: c.ruc || '', telefono: c.celular || '', email: c.correo || '', direccion: c.direccion || '',
        notas: c.notas || '', banco: c.banco || '', alias: c.alias || '', titular: c.titular || '' };
    });
    if (LS.set('mt_clientes', clientesLocal)) LS.set('mt_clientes_extra', []);
  }
  codigoTienda = '';
  resumen = null; productosCache = []; ultimaCarga = '';
  aplicarAjustes();
}
function guardarLocal(k, v) {
  if (LS.set(k, v)) return true;
  toast('No hay espacio en este dispositivo para guardar', 'error');
  return false;
}

/* ====================== ESTADO ====================== */
let tipoActual = 'venta', estadoPago = 'pagado', metodoActual = 'Efectivo', rubroActual = 'Productos';
let tabActual = 'inicio', periodo = 'todo', periodoRep = '30';
let filtroRubroMov = 'TODOS', filtroTipoMov = 'todos', filtroRubroStock = 'TODOS';
let ocultarMontos = LS.get('mt_ocultar', false) === true;
let resumen = null, productosCache = [], cargando = false, recargar = false, ultimaCarga = '';
let movsVisibles = [];
let cotEdit = null;

/* ====================== UTILS ====================== */
const $ = (id) => document.getElementById(id);
const fmtGs = (n) => 'Gs. ' + Math.round(Number(n || 0)).toLocaleString('es-PY');
const fmtOcult = (n) => ocultarMontos ? 'Gs. •••••' : fmtGs(n);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Texto seguro para usar como argumento dentro de onclick="…" (admite comillas y apóstrofos)
const arg = (s) => esc(JSON.stringify(String(s ?? '')));
const soloDigitos = (s) => Number(String(s || '').replace(/\D/g, '')) || 0;
const infoRubro = (r) => RUBROS[r] || { nombre: r || 'Otro', corto: r || 'Otro', emoji: '•', bg: 'bg-slate-100', card: 'bg-slate-700' };
const esBajo = (p) => (Number(p.stock) || 0) <= Number(ajustes.umbral);
const conStock = () => productosCache;

function telWa(t) {
  let d = String(t || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('595')) return d;
  if (d.startsWith('0')) d = d.slice(1);
  return '595' + d;
}
const waLink = (tel, msg) => `https://wa.me/${telWa(tel)}?text=${encodeURIComponent(msg)}`;
const telCliente = (nombre) => extraCli(nombre).telefono;

function fechaDe(m) {
  const v = m.fecha || m.created_at || m.creado_en || m.fecha_creacion || m.timestamp;
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d) ? null : d;
}
const hayFechas = () => (resumen?.movimientos || []).some(m => fechaDe(m));
function inicioPeriodo(p) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  if (p === 'hoy') return d;
  if (p === 'semana' || p === '7') { d.setDate(d.getDate() - 6); return d; }
  if (p === '30') { d.setDate(d.getDate() - 29); return d; }
  if (p === 'mes') { d.setDate(1); return d; }
  return null;
}
function filtrarPeriodo(movs, p) {
  if (String(p).startsWith('anio:')) {
    const anio = Number(p.slice(5));
    return movs.filter(m => fechaDe(m)?.getFullYear() === anio);
  }
  const ini = inicioPeriodo(p);
  if (!ini) return movs;
  return movs.filter(m => { const f = fechaDe(m); return f && f >= ini; });
}
function etiquetaDia(d) {
  if (!d) return 'Sin fecha';
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  const diff = Math.round((hoy - x) / 86400000);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  return d.toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'short' });
}
const horaDe = (d) => d ? d.toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit' }) : '';
const fechaLarga = (d) => d ? d.toLocaleDateString('es-PY', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + horaDe(d) : '';

function toast(msg, tipo = 'ok') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'fixed left-1/2 -translate-x-1/2 bottom-24 z-[60] px-4 py-2.5 rounded-2xl text-sm font-bold shadow-xl whitespace-nowrap ' +
    (tipo === 'ok' ? 'bg-slate-900 text-white' : 'bg-rose-600 text-white');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2400);
}

function inputDinero(el, cb) {
  el.addEventListener('input', () => {
    const n = soloDigitos(el.value);
    el.value = n ? n.toLocaleString('es-PY') : '';
    cb && cb();
  });
}
function ajustarAnchoMonto() { const el = $('monto'); el.style.width = Math.max(2, el.value.length + 0.5) + 'ch'; }

function chips(contId, opciones, activo, onClickFn, claseExtra = '') {
  $(contId).innerHTML = opciones.map(o =>
    `<button type="button" data-v="${esc(o.v)}" class="chip ${o.v === activo ? 'chip-on' : 'chip-off'} ${claseExtra}">${o.l}</button>`
  ).join('');
  $(contId).querySelectorAll('button').forEach(b => b.onclick = () => onClickFn(b.dataset.v));
}

function vacio(titulo, sub = '', emoji = '📭') {
  return `<div class="py-8 text-center list-none">
    <p class="text-3xl mb-1">${emoji}</p>
    <p class="font-bold text-sm text-slate-600">${titulo}</p>
    ${sub ? `<p class="text-xs text-slate-400 mt-0.5">${sub}</p>` : ''}
  </div>`;
}

function cargarScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"][data-listo]`)) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = () => { s.dataset.listo = '1'; res(); }; s.onerror = () => { s.remove(); rej(new Error('No se pudo cargar ' + src)); };
    document.head.appendChild(s);
  });
}

/* ====================== HOJA INFERIOR ====================== */
function abrirSheet(html) {
  $('sheet-body').innerHTML = html;
  $('sheet').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}
function cerrarSheet() {
  $('sheet').classList.add('hidden');
  document.body.style.overflow = '';
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarSheet(); });

/* ====================== NAVEGACIÓN ====================== */
function renderNavs() {
  $('sidebar-nav').innerHTML = Object.entries(SECCIONES).filter(([, s]) => !s.oculto && (!s.adminOnly || esAdmin())).map(([k, s]) =>
    `<button data-tab="${k}" onclick="mostrarTab('${k}')" class="side-btn"><span class="w-6 text-center">${s.ico}</span>${s.t}<span data-badge="${k}" class="ml-auto hidden text-[10px] bg-rose-600 text-white rounded-full px-1.5"></span></button>`
  ).join('');
  $('mas-grid').innerHTML = Object.entries(SECCIONES).filter(([, s]) => s.mas && (!s.adminOnly || esAdmin())).map(([k, s]) =>
    `<button onclick="mostrarTab('${k}')" class="bg-white rounded-3xl p-4 shadow-sm text-left active:scale-[.98] transition relative">
      <span class="w-12 h-12 rounded-2xl bg-amber-50 grid place-items-center text-2xl">${s.ico}</span>
      <p class="font-extrabold mt-2">${s.t}</p>
      <p class="text-xs text-slate-500">${s.desc}</p>
      <span data-badge="${k}" class="hidden absolute top-3 right-3 text-[10px] font-bold bg-rose-600 text-white rounded-full px-2 py-0.5"></span>
    </button>`
  ).join('') + `<button onclick="exportarExcel()" class="bg-white rounded-3xl p-4 shadow-sm text-left active:scale-[.98] transition">
      <span class="w-12 h-12 rounded-2xl bg-amber-50 grid place-items-center text-2xl">⬇️</span>
      <p class="font-extrabold mt-2">Descargar reporte</p><p class="text-xs text-slate-500">Excel con todo</p></button>`;
}

function mostrarTab(tab) {
  tabActual = tab;
  Object.keys(SECCIONES).forEach(t => $('tab-' + t).classList.toggle('hidden', t !== tab));
  const enMas = SECCIONES[tab].mas;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('nav-on', b.dataset.tab === tab || (enMas && b.dataset.tab === 'mas')));
  document.querySelectorAll('.side-btn').forEach(b => b.classList.toggle('side-on', b.dataset.tab === tab));
  $('titulo-vista').textContent = SECCIONES[tab].t;
  $('btn-volver').classList.toggle('hidden', !enMas);
  $('btn-volver').classList.toggle('lg:hidden', true);
  $('logo-header').classList.toggle('hidden', !!enMas);
  window.scrollTo({ top: 0 });
  if (tab === 'registrar') renderFormulario();
  if (tab === 'cotizaciones') cerrarEditorCot();
  if (tab === 'ajustes') renderAjustes();
  if (tab === 'tienda') prepararTienda();
  if (tab === 'usuarios') cargarUsuarios();
  if (resumen) renderVista(tab);
  if (tab !== 'registrar') cargarTodo();
}

function abrirRegistro(tipo) {
  setTipo(tipo);
  mostrarTab('registrar');
  setTimeout(() => $('monto').focus(), 150);
}

/* ====================== FORMULARIO REGISTRO ====================== */
function setTipo(t) {
  const cambio = t !== tipoActual;
  tipoActual = t;
  const on = t === 'venta' ? 'bg-teal-600 text-white shadow' : 'bg-rose-600 text-white shadow';
  $('btn-venta').className = 'py-2.5 rounded-xl font-extrabold text-sm ' + (t === 'venta' ? on : 'text-slate-600');
  $('btn-gasto').className = 'py-2.5 rounded-xl font-extrabold text-sm ' + (t === 'gasto' ? on : 'text-slate-600');
  $('monto-prefijo').className = 'text-2xl font-black ' + (t === 'venta' ? 'text-teal-600' : 'text-rose-600');
  $('btn-guardar-mov').textContent = t === 'venta' ? 'Guardar venta' : 'Guardar gasto';
  $('bloque-estado').classList.toggle('hidden', t === 'gasto');
  $('campo-cliente').classList.toggle('hidden', t === 'gasto');
  if (t === 'gasto') setEstado('pagado');
  renderAtajos();
  if (cambio && productoSeleccionado()) seleccionarProducto(); // venta usa precio de venta; gasto, el costo
}
function setEstado(e) {
  estadoPago = e;
  $('btn-pagado').className = 'py-2 rounded-xl font-bold text-sm ' + (e === 'pagado' ? 'bg-white shadow text-slate-900' : 'text-slate-500');
  $('btn-fiado').className = 'py-2 rounded-xl font-bold text-sm ' + (e === 'fiado' ? 'bg-amber-400 shadow text-slate-900' : 'text-slate-500');
  $('lbl-cliente').innerHTML = e === 'fiado' ? 'Cliente <span class="text-amber-600">(necesario para fiado)</span>' : 'Cliente <span class="font-normal text-slate-400">(opcional)</span>';
}
function setRubro(r) {
  rubroActual = r;
  chips('chips-rubro-form', Object.keys(RUBROS).map(k => ({ v: k, l: `${RUBROS[k].emoji} ${RUBROS[k].corto}` })), r, setRubro, 'w-full justify-center');
  $('bloque-stock-select').classList.remove('hidden');
  const prod = productoSeleccionado();
  if (prod && prod.rubro !== r) $('select-producto').value = '';
  renderSelectProductos();
  renderAtajos();
  actualizarTotal();
}
function setMetodo(m) {
  metodoActual = m;
  chips('chips-metodo', METODOS.map(x => ({ v: x, l: METODO_CORTO[x] })), m, setMetodo, 'w-full justify-center');
}
function renderAtajos() {
  const lista = (atajosPorRubro[rubroActual] || {})[tipoActual] || [];
  const cont = $('atajos-rapidos');
  cont.innerHTML = lista.map(txt => `<button type="button" class="text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-200 px-3 py-1.5 rounded-full">${esc(txt)}</button>`).join('');
  cont.querySelectorAll('button').forEach((b, i) => b.onclick = () => { $('concepto').value = lista[i]; });
}
function renderSelectProductos() {
  const sel = $('select-producto');
  const actual = sel.value;
  const lista = productosCache.filter(p => p.rubro === rubroActual);
  sel.innerHTML = '<option value="">Movimiento manual / sin producto</option>' +
    lista.map(p => `<option value="${esc(p.id)}">${esc(p.nombre)} · ${fmtGs(p.precio_venta)} · Stock ${esc(p.stock)}</option>`).join('');
  if (lista.some(p => String(p.id) === actual)) sel.value = actual;
}
function productoSeleccionado() {
  const id = $('select-producto').value;
  return id ? productosCache.find(p => String(p.id) === id) : null;
}
function seleccionarProducto() {
  const prod = productoSeleccionado();
  if (prod) {
    $('concepto').value = prod.nombre;
    const precio = tipoActual === 'gasto' ? (prod.precio_costo || prod.precio_venta) : prod.precio_venta;
    $('monto').value = Math.round(Number(precio) || 0).toLocaleString('es-PY');
    ajustarAnchoMonto();
  }
  actualizarTotal();
}
function cambiarCantidad(d) {
  const el = $('cantidad');
  el.value = Math.max(1, (Number(el.value) || 1) + d);
  actualizarTotal();
}
function actualizarTotal() {
  const prod = productoSeleccionado();
  const monto = soloDigitos($('monto').value);
  const cant = Math.max(1, Math.round(Number($('cantidad').value)) || 1);
  $('lbl-unitario').classList.toggle('hidden', !prod);
  const prev = $('total-preview');
  if (prod && cant > 1) {
    prev.classList.remove('hidden');
    prev.innerHTML = `${cant} × ${fmtGs(monto)} = <b class="text-slate-900">${fmtGs(monto * cant)}</b>`;
  } else prev.classList.add('hidden');
  const aviso = $('aviso-stock');
  if (prod && tipoActual === 'venta' && cant > Number(prod.stock)) {
    aviso.textContent = `Atención: solo hay ${prod.stock} en stock.`;
    aviso.classList.remove('hidden');
  } else aviso.classList.add('hidden');
}
function nombresClientes() {
  return [...new Set([...(resumen?.movimientos || []).map(m => m.cliente).filter(Boolean), ...Object.keys(clientesLocal)])]
    .filter(n => n !== 'Cliente').sort((a, b) => a.localeCompare(b));
}
function renderFormulario() {
  setTipo(tipoActual);
  setEstado(estadoPago);
  setRubro(rubroActual);
  setMetodo(metodoActual);
  $('lista-clientes').innerHTML = nombresClientes().map(c => `<option value="${esc(c)}"></option>`).join('');
}
function limpiarFormulario() {
  ['concepto', 'monto', 'cliente'].forEach(id => $(id).value = '');
  $('cantidad').value = 1;
  $('reg-fecha-op').value = '';
  $('select-producto').value = '';
  ajustarAnchoMonto();
  setEstado('pagado');
  actualizarTotal();
}

/* ====================== CARGA DE DATOS ====================== */
function setEstadoApi(ok) {
  $('estado-dot').className = 'w-1.5 h-1.5 rounded-full ' + (ok ? 'bg-emerald-400' : 'bg-rose-500');
  const txt = ok ? 'Conectado' : 'Sin conexión';
  $('estado-txt').classList.toggle('hidden', ok); // en celular el texto solo aparece si hay un problema
  if ($('estado-txt').dataset.estado !== txt) { $('estado-txt').dataset.estado = txt; $('estado-txt').textContent = txt; }
}
async function cargarTodo(manual = false) {
  const token = Sesion.token();
  if (!token) return;
  if (cargando) { recargar = true; return; } // se vuelve a pedir al terminar, para no mostrar datos viejos
  cargando = true;
  $('ico-refresh').classList.add('animate-spin');
  try {
    const [res, prods] = await Promise.all([api('/resumen'), api('/productos')]);
    if (token !== Sesion.token()) return; // cambió la cuenta mientras cargaba
    setEstadoApi(true);
    const firma = JSON.stringify([res, prods]);
    if (firma !== ultimaCarga) {
      ultimaCarga = firma;
      resumen = { ...res, movimientos: res.movimientos || [], por_rubro: res.por_rubro || {} };
      productosCache = Array.isArray(prods) ? prods : [];
      renderComun();
      renderVista(tabActual);
      revisarAlertas();
    }
    if (manual) toast('Actualizado');
  } catch (e) {
    if (e.status !== 401) setEstadoApi(false);
    if (e.status === undefined) console.error(e);
    if (manual && e.status !== 401) toast(e.message, 'error');
  } finally {
    cargando = false;
    $('ico-refresh').classList.remove('animate-spin');
    if (recargar) { recargar = false; cargarTodo(); }
  }
}
function renderComun() {
  const nFiados = new Set(pendientesFiado().map(m => m.cliente || 'Cliente')).size;
  const nBajos = conStock().filter(esBajo).length;
  const badges = { fiados: nFiados, stock: nBajos };
  document.querySelectorAll('[data-badge]').forEach(el => {
    const n = badges[el.dataset.badge] || 0;
    el.textContent = n; el.classList.toggle('hidden', !n);
  });
  const bm = $('badge-mas');
  bm.textContent = nFiados; bm.classList.toggle('hidden', !nFiados); bm.classList.toggle('grid', !!nFiados);
}
function renderVista(tab) {
  const r = {
    inicio: renderBalance, movs: renderMovimientos, stock: renderProductos, fiados: renderFiados,
    clientes: renderClientes, proveedores: renderProveedores, cotizaciones: renderCotizaciones,
    reportes: renderReportes, tienda: renderTienda, registrar: () => { renderSelectProductos(); }
  }[tab];
  if (r) r();
}

/* ====================== CÁLCULOS ====================== */
function calcular(movs) {
  const r = { ingresos: 0, egresos: 0, por_cobrar: 0, por_rubro: {}, nVentas: 0 };
  movs.forEach(m => {
    const monto = Number(m.monto) || 0;
    const pr = r.por_rubro[m.rubro] ||= { ingresos: 0, egresos: 0, utilidad: 0 };
    if (m.tipo === 'venta') {
      r.nVentas++;
      if (m.pagado) { r.ingresos += monto; pr.ingresos += monto; }
      else r.por_cobrar += monto;
    } else { r.egresos += monto; pr.egresos += monto; }
    pr.utilidad = pr.ingresos - pr.egresos;
  });
  r.utilidad = r.ingresos - r.egresos;
  return r;
}
const pendientesFiado = () => (resumen?.movimientos || []).filter(m => m.tipo === 'venta' && !m.pagado);
function ordenar(movs) {
  return [...movs].sort((a, b) => (fechaDe(b) || 0) - (fechaDe(a) || 0) || (Number(b.id) || 0) - (Number(a.id) || 0));
}

/* ====================== INICIO ====================== */
function renderBalance() {
  if (!resumen) return;
  const conFechas = hayFechas();
  $('bloque-periodo').classList.toggle('hidden', !conFechas);
  if (!conFechas) periodo = 'todo';
  document.querySelectorAll('.chip-periodo').forEach(b => {
    b.className = 'chip-periodo chip ' + (b.dataset.periodo === periodo ? 'chip-on' : 'chip-off');
  });
  $('lbl-periodo').textContent = { hoy: 'Hoy', semana: 'Últimos 7 días', mes: 'Este mes', todo: 'Todo' }[periodo];
  const d = periodo === 'todo' ? resumen : calcular(filtrarPeriodo(resumen.movimientos, periodo));
  $('utilidad').textContent = fmtOcult(d.utilidad);
  $('utilidad').classList.toggle('text-rose-800', Number(d.utilidad) < 0);
  $('ingresos').textContent = fmtOcult(d.ingresos);
  $('egresos').textContent = fmtOcult(d.egresos);
  $('por-cobrar').textContent = fmtOcult(resumen.por_cobrar);
  $('btn-ocultar').textContent = ocultarMontos ? 'Mostrar' : 'Ocultar';

  $('tarjetas-rubro').innerHTML = Object.keys(RUBROS).map(k => {
    const info = RUBROS[k];
    const u = d.por_rubro?.[k]?.utilidad || 0;
    return `<button onclick="filtrarMovsRubro('${k}')" class="${info.card} text-white rounded-2xl p-3 text-left shadow-sm active:scale-[.98] transition">
      <p class="text-lg leading-none">${info.emoji}</p>
      <p class="text-[11px] font-semibold opacity-80 mt-1.5">${info.nombre}</p>
      <p class="text-[13px] font-extrabold mt-0.5 whitespace-nowrap tracking-tight ${u < 0 ? 'text-rose-300' : ''}">${fmtOcult(u)}</p>
    </button>`;
  }).join('');

  // alertas
  const bajos = conStock().filter(esBajo);
  const fiadosViejos = pendientesFiado().filter(m => { const f = fechaDe(m); return f && (Date.now() - f) > 7 * 86400000; });
  let al = '';
  if (esAdmin() && LS.get('mt_clave_publica', false)) al += `<button onclick="abrirModalClave(${Number(Sesion.usuario().id)}, ${arg(Sesion.usuario().email)})" class="w-full text-left bg-rose-600 text-white rounded-2xl px-4 py-3 flex items-center gap-3">
      <span class="text-2xl">🔐</span><span class="flex-1"><b class="text-sm">Cambiá tu contraseña de administrador</b>
      <span class="block text-xs">Seguís usando la de fábrica, que es pública.</span></span><span>›</span></button>`;
  if (bajos.length) al += `<button onclick="filtroRubroStock='BAJO';mostrarTab('stock')" class="w-full text-left bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center gap-3">
      <span class="text-2xl">🔔</span><span class="flex-1"><b class="text-sm text-rose-700">${bajos.length} producto${bajos.length > 1 ? 's' : ''} con stock bajo</b>
      <span class="block text-xs text-rose-600 truncate">${esc(bajos.slice(0, 3).map(p => `${p.nombre} (${p.stock})`).join(' · '))}</span></span><span class="text-rose-400">›</span></button>`;
  if (fiadosViejos.length) al += `<button onclick="mostrarTab('fiados')" class="w-full text-left bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center gap-3">
      <span class="text-2xl">⏰</span><span class="flex-1"><b class="text-sm text-amber-800">${fiadosViejos.length} fiado${fiadosViejos.length > 1 ? 's' : ''} con más de 7 días</b>
      <span class="block text-xs text-amber-700">Mandá un recordatorio por WhatsApp</span></span><span class="text-amber-400">›</span></button>`;
  $('alertas-inicio').innerHTML = al;

  const ultimos = ordenar(resumen.movimientos).slice(0, 6);
  $('lista-ultimos').innerHTML = ultimos.length ? ultimos.map(itemMovimiento).join('') : vacio('Todavía no hay movimientos', 'Registrá tu primera venta con el botón +');
  renderGastosPeriodos();
}
function toggleOcultar() { ocultarMontos = !ocultarMontos; LS.set('mt_ocultar', ocultarMontos); renderBalance(); }
function filtrarMovsRubro(r) { filtroRubroMov = r; mostrarTab('movs'); }

/* ====================== MOVIMIENTOS ====================== */
function itemMovimiento(m) {
  const info = infoRubro(m.rubro);
  const esVenta = m.tipo === 'venta';
  const f = fechaDe(m);
  const estado = esVenta && !m.pagado ? '<span class="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-md">FIADO</span>' : '';
  return `<li data-mov="${esc(m.id)}" class="py-3 px-1 flex items-center gap-3 cursor-pointer active:bg-slate-50 rounded-xl">
    <div class="w-10 h-10 shrink-0 rounded-2xl ${info.bg} grid place-items-center text-lg">${info.emoji}</div>
    <div class="min-w-0 flex-1">
      <p class="font-semibold text-sm truncate">${esc(m.concepto)}${m.cliente ? ` <span class="text-slate-400 font-normal">· ${esc(m.cliente)}</span>` : ''}</p>
      <p class="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5 whitespace-nowrap overflow-hidden">
        <span>${esc(METODO_CORTO[m.metodo_pago] || m.metodo_pago || '')}</span>${f ? `<span>· ${horaDe(f)}</span>` : ''} ${estado}
      </p>
    </div>
    <p class="font-extrabold text-sm whitespace-nowrap ${esVenta ? 'text-teal-700' : 'text-rose-600'}">${esVenta ? '+' : '−'} ${fmtGs(m.monto)}</p>
  </li>`;
}
function renderMovimientos() {
  if (!resumen) return;
  chips('chips-rubro-movs', [{ v: 'TODOS', l: 'Todos' }, ...Object.keys(RUBROS).map(k => ({ v: k, l: `${RUBROS[k].emoji} ${RUBROS[k].nombre}` }))],
    filtroRubroMov, v => { filtroRubroMov = v; renderMovimientos(); });
  chips('chips-tipo-movs', [{ v: 'todos', l: 'Ventas y gastos' }, { v: 'venta', l: 'Solo ventas' }, { v: 'gasto', l: 'Solo gastos' }, { v: 'fiado', l: 'Fiados' }],
    filtroTipoMov, v => { filtroTipoMov = v; renderMovimientos(); });
  const q = $('buscar-mov').value.trim().toLowerCase();
  const lista = ordenar(resumen.movimientos).filter(m =>
    (filtroRubroMov === 'TODOS' || m.rubro === filtroRubroMov) &&
    (filtroTipoMov === 'todos' || (filtroTipoMov === 'fiado' ? (m.tipo === 'venta' && !m.pagado) : m.tipo === filtroTipoMov)) &&
    (!q || `${m.concepto} ${m.cliente || ''}`.toLowerCase().includes(q)));
  movsVisibles = lista;
  const tot = calcular(lista);
  $('resumen-filtro').innerHTML = `
    <div class="bg-white rounded-2xl p-3 shadow-sm"><p class="text-[11px] font-semibold text-slate-500">Ventas cobradas</p><p class="font-extrabold text-teal-700">${fmtGs(tot.ingresos)}</p></div>
    <div class="bg-white rounded-2xl p-3 shadow-sm"><p class="text-[11px] font-semibold text-slate-500">Gastos</p><p class="font-extrabold text-rose-600">${fmtGs(tot.egresos)}</p></div>`;
  if (!lista.length) { $('lista-movimientos').innerHTML = `<div class="bg-white rounded-3xl shadow-sm">${vacio('Sin movimientos', 'Probá cambiando los filtros')}</div>`; return; }
  const grupos = [];
  lista.forEach(m => {
    const etq = etiquetaDia(fechaDe(m));
    let g = grupos[grupos.length - 1];
    if (!g || g.etq !== etq) { g = { etq, items: [], neto: 0 }; grupos.push(g); }
    g.items.push(m);
    if (m.tipo === 'venta' && m.pagado) g.neto += Number(m.monto) || 0;
    if (m.tipo !== 'venta') g.neto -= Number(m.monto) || 0;
  });
  $('lista-movimientos').innerHTML = grupos.map(g => `
    <div>
      <div class="flex justify-between px-2 mb-1.5">
        <p class="text-xs font-bold text-slate-500 capitalize">${g.etq}</p>
        <p class="text-xs font-bold ${g.neto < 0 ? 'text-rose-600' : 'text-slate-500'}">${fmtGs(g.neto)}</p>
      </div>
      <ul class="bg-white rounded-3xl shadow-sm px-3 divide-y divide-slate-100">${g.items.map(itemMovimiento).join('')}</ul>
    </div>`).join('');
}

document.addEventListener('click', e => {
  const li = e.target.closest('[data-mov]');
  if (li) abrirMovimiento(li.dataset.mov);
});

function abrirMovimiento(id) {
  const m = resumen?.movimientos.find(x => String(x.id) === String(id));
  if (!m) return;
  const esVenta = m.tipo === 'venta';
  const info = infoRubro(m.rubro);
  const f = fechaDe(m);
  const tel = telCliente(m.cliente);
  const fila = (k, v) => v ? `<div class="flex justify-between py-2"><span class="text-slate-500">${k}</span><span class="font-semibold text-right">${v}</span></div>` : '';
  abrirSheet(`
    <div class="text-center">
      <div class="w-14 h-14 mx-auto rounded-2xl ${info.bg} grid place-items-center text-2xl">${info.emoji}</div>
      <p class="text-xs font-bold uppercase text-slate-500 mt-2">${esVenta ? 'Venta' : 'Gasto'} · ${esc(info.nombre)}</p>
      <p class="text-3xl font-black mt-1 ${esVenta ? 'text-teal-700' : 'text-rose-600'}">${esVenta ? '+' : '−'} ${fmtGs(m.monto)}</p>
      <p class="font-semibold mt-1">${esc(m.concepto)}</p>
    </div>
    <div class="mt-4 bg-slate-50 rounded-2xl px-4 divide-y divide-slate-200 text-sm">
      ${fila('Nº', '#' + esc(m.id))}
      ${fila('Fecha', esc(fechaLarga(f)))}
      ${fila('Método de pago', esc(m.metodo_pago))}
      ${fila('Estado', esVenta && !m.pagado ? '<span class="text-amber-600">Fiado (por cobrar)</span>' : 'Pagado')}
      ${fila('Cliente', esc(m.cliente))}
      ${fila('Detalle', esc(m.notas))}
    </div>
    <div class="mt-4 space-y-2">
      <button onclick="compartirComprobante('${esc(m.id)}')" class="btn-sheet bg-slate-900 text-white">🧾 Descargar / compartir comprobante</button>
      ${esVenta ? `<a href="${waLink(tel, textoComprobante(m))}" target="_blank" rel="noopener" class="btn-sheet bg-[#25D366] text-white">Enviar por WhatsApp${tel ? '' : ' (elegís el contacto)'}</a>` : ''}
      ${esVenta && !m.pagado ? `<button onclick="cerrarSheet();saldar('${esc(m.id)}')" class="btn-sheet bg-marca">💰 Marcar como cobrado</button>` : ''}
      <div class="grid grid-cols-2 gap-2">
        <button onclick="editarMovimientoSheet('${esc(m.id)}')" class="btn-sheet bg-amber-100 text-amber-950">✏️ Editar</button>
        <button onclick="borrarMovimientoSheet('${esc(m.id)}')" class="btn-sheet bg-rose-100 text-rose-700">🗑️ Borrar</button>
      </div>
      <button onclick="cerrarSheet()" class="btn-sheet bg-slate-100">Cerrar</button>
    </div>`);
}

async function borrarMovimientoSheet(id) {
  if (!confirm('¿Borrar este movimiento?')) return;
  try {
    await api(`/movimientos/${encodeURIComponent(id)}`, { method: 'DELETE' });
    cerrarSheet();
    toast('Movimiento borrado');
  } catch (e) { toast(e.message, 'error'); }
  cargarTodo();
}

function textoComprobante(m) {
  return `*${ajustes.negocio}*\nComprobante #${m.id}${fechaDe(m) ? ' · ' + fechaLarga(fechaDe(m)) : ''}\n\n${m.concepto}: ${fmtGs(m.monto)}\nPago: ${m.metodo_pago}${!m.pagado ? '\n*Pendiente de pago*' : ''}\n\n${ajustes.pie}`;
}

/* ====================== COMPROBANTE / DOCUMENTO (imagen) ====================== */
function recortar(ctx, txt, max) {
  txt = String(txt);
  if (ctx.measureText(txt).width <= max) return txt;
  while (txt.length > 1 && ctx.measureText(txt + '…').width > max) txt = txt.slice(0, -1);
  return txt + '…';
}
// doc = { titulo, numero, fecha, cliente, items:[{nombre,cant,precio}], lineas:[[k,v]], nota, estadoTxt }
async function generarImagen(doc) {
  try { await document.fonts.ready; } catch (e) {}
  const W = 720, P = 44;
  const H = 360 + doc.items.length * 52 + (doc.lineas?.length || 0) * 34 + (doc.nota ? 50 : 0) + 200;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const F = (w, s) => `${w} ${s}px Inter, system-ui, sans-serif`;
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);
  // cabecera
  x.fillStyle = '#0f172a'; x.fillRect(0, 0, W, 140);
  x.fillStyle = '#FBBF24'; x.beginPath(); x.roundRect(P, 34, 72, 72, 18); x.fill();
  x.fillStyle = '#0f172a'; x.font = F(900, 28); x.textAlign = 'center';
  x.fillText(iniciales(ajustes.negocio), P + 36, 80);
  x.textAlign = 'left'; x.fillStyle = '#fff'; x.font = F(800, 30);
  x.fillText(recortar(x, ajustes.negocio, 360), P + 92, 66);
  x.fillStyle = '#FBBF24'; x.font = F(700, 18);
  x.fillText(doc.titulo.toUpperCase(), P + 92, 96);
  x.textAlign = 'right'; x.fillStyle = '#94a3b8'; x.font = F(600, 16);
  x.fillText(doc.numero, W - P, 66);
  x.fillText(doc.fecha || '', W - P, 92);
  let y = 150;
  if (!doc.sinCliente) {
    y = 190;
    x.textAlign = 'left'; x.fillStyle = '#64748b'; x.font = F(600, 16);
    x.fillText('Cliente', P, y);
    x.fillStyle = '#0f172a'; x.font = F(700, 22);
    x.fillText(recortar(x, doc.cliente || 'Consumidor final', W - 2 * P), P, y + 30);
    y += 70;
  } else y = 200;
  // ítems
  x.textAlign = 'left'; x.fillStyle = '#64748b'; x.font = F(700, 14);
  x.fillText('DETALLE', P, y); x.textAlign = 'right'; x.fillText('SUBTOTAL', W - P, y);
  y += 14; x.fillStyle = '#e2e8f0'; x.fillRect(P, y, W - 2 * P, 2); y += 8;
  doc.items.forEach(it => {
    y += 30;
    x.textAlign = 'left'; x.fillStyle = '#0f172a'; x.font = F(600, 19);
    x.fillText(recortar(x, it.nombre, W - 2 * P - 200), P, y);
    x.fillStyle = '#64748b'; x.font = F(500, 15);
    x.fillText(`${it.cant} × ${fmtGs(it.precio)}`, P, y + 20);
    x.textAlign = 'right'; x.fillStyle = '#0f172a'; x.font = F(700, 19);
    x.fillText(fmtGs(it.cant * it.precio), W - P, y);
    y += 22;
  });
  y += 18;
  // total
  const total = doc.items.reduce((s, it) => s + it.cant * it.precio, 0);
  x.fillStyle = '#FEF3C7'; x.beginPath(); x.roundRect(P, y, W - 2 * P, 76, 18); x.fill();
  x.textAlign = 'left'; x.fillStyle = '#92400e'; x.font = F(800, 20); x.fillText('TOTAL', P + 24, y + 47);
  x.textAlign = 'right'; x.fillStyle = '#0f172a'; x.font = F(900, 34); x.fillText(fmtGs(total), W - P - 24, y + 50);
  y += 110;
  (doc.lineas || []).forEach(([k, v]) => {
    x.textAlign = 'left'; x.fillStyle = '#64748b'; x.font = F(500, 17); x.fillText(k, P, y);
    x.textAlign = 'right'; x.fillStyle = '#0f172a'; x.font = F(700, 17); x.fillText(recortar(x, v, 400), W - P, y);
    y += 34;
  });
  if (doc.nota) { x.textAlign = 'left'; x.fillStyle = '#475569'; x.font = F(500, 16); x.fillText(recortar(x, doc.nota, W - 2 * P), P, y + 8); y += 50; }
  if (!doc.sinPie && ajustes.pie) { y += 20; x.textAlign = 'center'; x.fillStyle = '#94a3b8'; x.font = F(600, 16); x.fillText(ajustes.pie, W / 2, y); }
  const alto = Math.min(H, y + 40);
  const out = document.createElement('canvas');
  out.width = W; out.height = alto;
  out.getContext('2d').drawImage(c, 0, 0);
  return new Promise(r => out.toBlob(r, 'image/png'));
}
function iniciales(n) {
  return String(n || 'MT').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() || 'MT';
}
async function compartirBlob(blob, nombre, texto) {
  const file = new File([blob], nombre, { type: 'image/png' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text: texto });
      return;
    }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Comprobante descargado');
}
async function compartirComprobante(id) {
  const m = resumen.movimientos.find(x => String(x.id) === String(id));
  if (!m) return;
  const cant = Number(m.cantidad) > 0 ? Number(m.cantidad) : 1;
  const blob = await generarImagen({
    titulo: m.tipo === 'venta' ? 'Comprobante de venta' : 'Comprobante de gasto',
    numero: 'Nº ' + m.id, fecha: fechaLarga(fechaDe(m)), cliente: m.cliente,
    sinCliente: m.tipo !== 'venta', sinPie: m.tipo !== 'venta',
    items: [{ nombre: m.concepto, cant, precio: (Number(m.monto) || 0) / cant }],
    lineas: [['Método de pago', m.metodo_pago || ''], ['Estado', m.tipo === 'venta' && !m.pagado ? 'Pendiente de pago' : 'Pagado']]
  });
  compartirBlob(blob, `comprobante-${m.id}.png`, `${ajustes.negocio} - Comprobante ${m.id}`);
}

/* ====================== INVENTARIO ====================== */
function renderProductos() {
  const lista0 = conStock();
  const unidades = lista0.reduce((s, p) => s + (Number(p.stock) || 0), 0);
  const valor = lista0.reduce((s, p) => s + (Number(p.stock) || 0) * (Number(p.precio_costo) || 0), 0);
  const bajos = lista0.filter(esBajo).length;
  $('resumen-stock').innerHTML = `
    <div class="bg-white rounded-2xl p-3 shadow-sm"><p class="text-[11px] font-semibold text-slate-500">Productos</p><p class="text-lg font-black">${lista0.length}</p></div>
    <div class="bg-white rounded-2xl p-3 shadow-sm"><p class="text-[11px] font-semibold text-slate-500">Valor (costo)</p><p class="text-sm font-black mt-1">${fmtGs(valor)}</p></div>
    <div class="${bajos ? 'bg-rose-50 border border-rose-200' : 'bg-white'} rounded-2xl p-3 shadow-sm"><p class="text-[11px] font-semibold ${bajos ? 'text-rose-600' : 'text-slate-500'}">Stock bajo</p><p class="text-lg font-black ${bajos ? 'text-rose-600' : ''}">${bajos}</p></div>`;
  chips('chips-rubro-stock', [{ v: 'TODOS', l: `Todos · ${unidades} u.` }, { v: 'Productos', l: '📦 Productos' }, { v: 'Servicios', l: '🛠️ Servicios' }, { v: 'Otros', l: '💼 Otros' }, { v: 'BAJO', l: '🔔 Stock bajo' }],
    filtroRubroStock, v => { filtroRubroStock = v; renderProductos(); });
  const q = $('buscar-prod').value.trim().toLowerCase();
  const lista = productosCache.filter(p =>
    (filtroRubroStock === 'TODOS' || (filtroRubroStock === 'BAJO' ? esBajo(p) : p.rubro === filtroRubroStock)) &&
    (!q || String(p.nombre).toLowerCase().includes(q))).sort((a, b) => Number(a.stock) - Number(b.stock));
  $('lista-productos').innerHTML = lista.length ? lista.map(p => {
    const info = infoRubro(p.rubro);
    const st = Number(p.stock) || 0;
    const venta = Number(p.precio_venta) || 0, costo = Number(p.precio_costo) || 0;
    const margen = venta && costo ? Math.round((venta - costo) / venta * 100) : null;
    const badge = st <= 0 ? 'bg-rose-600 text-white' : esBajo(p) ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700';
    return `<li data-prod="${esc(p.id)}" class="p-2.5 flex items-center gap-3 cursor-pointer">
      ${miniaturaProducto(p, info)}
      <div class="min-w-0 flex-1">
        <p class="font-semibold text-sm truncate">${esc(p.nombre)}</p>
        <p class="text-xs text-slate-500">Costo ${fmtGs(costo)}${margen !== null ? ` · <span class="text-emerald-700 font-semibold">${margen}% margen</span>` : ''}</p>
      </div>
      <div class="text-right space-y-1">
        <p class="font-extrabold text-sm">${fmtGs(venta)}</p>
        <span class="inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${badge}">${st <= 0 ? 'Agotado' : st + ' u.'}</span>
        <div class="flex justify-end gap-1 pt-0.5">
          <button type="button" onclick="editarProductoItem(${Number(p.id)})" class="text-[11px] font-bold bg-amber-100 text-amber-950 px-2 py-0.5 rounded-lg">Editar</button>
          <button type="button" onclick="borrarProductoItem(${Number(p.id)})" class="text-[11px] font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-lg">Borrar</button>
        </div>
      </div>
    </li>`;
  }).join('') : `<li class="lg:col-span-2">${vacio(productosCache.length ? 'Ningún producto coincide' : 'Sin productos cargados', productosCache.length ? '' : 'Creá tu primer producto arriba')}</li>`;
  renderCatalogo();
}

async function borrarProductoItem(id) {
  const prod = productosCache.find(p => String(p.id) === String(id));
  if (!confirm(`¿Borrar "${prod?.nombre || 'este producto'}" del inventario?`)) return;
  try {
    await api(`/productos/${encodeURIComponent(id)}`, { method: 'DELETE' });
    Fotos.borrar(prod || { id });
    toast('Producto borrado');
  } catch (e) { toast(e.message, 'error'); }
  cargarTodo();
}

function actualizarMargen() {
  const v = soloDigitos($('prod-venta').value), c = soloDigitos($('prod-costo').value);
  $('margen-preview').textContent = v && c ? `Ganancia por unidad: ${fmtGs(v - c)} (${Math.round((v - c) / v * 100)}%)` : '';
}

/* ====================== ALERTAS / NOTIFICACIONES ====================== */
function revisarAlertas() {
  const bajos = conStock().filter(esBajo);
  const clave = bajos.map(p => p.id + ':' + p.stock).sort().join('|');
  const previa = LS.get('mt_ult_alerta', '');
  if (clave && clave !== previa && 'Notification' in window && Notification.permission === 'granted') {
    const body = bajos.slice(0, 4).map(p => `${p.nombre}: ${p.stock} u.`).join('\n');
    try { new Notification(`${ajustes.negocio}: stock bajo`, { body }); }
    catch (e) {
      navigator.serviceWorker?.getRegistration?.().then(r => r?.showNotification(`${ajustes.negocio}: stock bajo`, { body })).catch(() => {});
    }
  }
  LS.set('mt_ult_alerta', clave);
}
async function activarNotificaciones() {
  if (!('Notification' in window)) return toast('Este navegador no permite notificaciones', 'error');
  const p = await Notification.requestPermission();
  if (p === 'granted') { LS.set('mt_ult_alerta', ''); revisarAlertas(); toast('🔔 Notificaciones activadas'); }
  else toast('Permiso de notificaciones denegado', 'error');
  renderAjustes();
}

/* ====================== FIADOS ====================== */
function renderFiados() {
  if (!resumen) return;
  const pendientes = ordenar(pendientesFiado());
  const porCliente = {};
  pendientes.forEach(m => { (porCliente[m.cliente || 'Cliente'] ||= []).push(m); });
  const clientes = Object.entries(porCliente)
    .map(([nombre, items]) => ({ nombre, items, total: items.reduce((s, m) => s + (Number(m.monto) || 0), 0) }))
    .sort((a, b) => b.total - a.total);
  const total = pendientes.reduce((s, m) => s + (Number(m.monto) || 0), 0);
  $('fiados-total').textContent = fmtGs(total);
  $('fiados-sub').textContent = clientes.length ? `${clientes.length} cliente${clientes.length > 1 ? 's' : ''} · ${pendientes.length} venta${pendientes.length > 1 ? 's' : ''} pendientes` : 'Todo al día';
  $('lista-fiados').innerHTML = clientes.length ? clientes.map(c => {
    const tel = telCliente(c.nombre);
    const msg = `Hola ${c.nombre}! Te recuerdo tu saldo pendiente en ${ajustes.negocio}:\n${c.items.map(m => `• ${m.concepto}: ${fmtGs(m.monto)}`).join('\n')}\n\nTotal: ${fmtGs(c.total)}\n¡Gracias!`;
    return `<div class="bg-white rounded-3xl shadow-sm p-4">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-full bg-amber-100 text-amber-800 grid place-items-center font-black">${esc(c.nombre.trim().charAt(0).toUpperCase() || '?')}</div>
        <div class="flex-1 min-w-0">
          <p class="font-extrabold truncate">${esc(c.nombre)}</p>
          <p class="text-xs text-slate-500">${c.items.length} pendiente${c.items.length > 1 ? 's' : ''}${tel ? ' · ' + esc(tel) : ''}</p>
        </div>
        <p class="font-black text-amber-600">${fmtGs(c.total)}</p>
      </div>
      <ul class="mt-3 divide-y divide-slate-100 bg-slate-50 rounded-2xl px-3">
        ${c.items.map(m => `
          <li class="py-2.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-sm font-semibold truncate">${esc(m.concepto)}</p>
              <p class="text-[11px] text-slate-500">${infoRubro(m.rubro).emoji} ${esc(infoRubro(m.rubro).nombre)}${fechaDe(m) ? ' · ' + etiquetaDia(fechaDe(m)) : ''}</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="text-sm font-bold">${fmtGs(m.monto)}</span>
              <button onclick="saldar('${esc(m.id)}', this)" class="text-xs font-bold bg-slate-900 text-white px-2.5 py-1.5 rounded-lg">Cobrado</button>
            </div>
          </li>`).join('')}
      </ul>
      <a href="${waLink(tel, msg)}" target="_blank" rel="noopener" class="mt-3 w-full flex items-center justify-center gap-2 bg-[#25D366] text-white text-sm font-extrabold py-2.5 rounded-2xl">
        ${icoWa} Cobrar por WhatsApp
      </a>
    </div>`;
  }).join('') : `<div class="bg-white rounded-3xl shadow-sm py-10 text-center lg:col-span-2"><p class="text-4xl">🎉</p><p class="font-extrabold mt-1">No hay fiados pendientes</p><p class="text-xs text-slate-400">Todos tus clientes están al día</p></div>`;
}
const icoWa = `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3a.5.5 0 0 0 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.2c0-.1-.2-.2-.4-.3Z"/></svg>`;

/* ====================== CLIENTES ====================== */
function datosClientes() {
  const mapa = {};
  nombresClientes().forEach(n => mapa[n] = { nombre: n, comprado: 0, deuda: 0, compras: 0, ultima: null });
  (resumen?.movimientos || []).forEach(m => {
    if (m.tipo !== 'venta' || !m.cliente || !mapa[m.cliente]) return;
    const c = mapa[m.cliente];
    c.compras++;
    if (m.pagado) c.comprado += Number(m.monto) || 0; else c.deuda += Number(m.monto) || 0;
    const f = fechaDe(m);
    if (f && (!c.ultima || f > c.ultima)) c.ultima = f;
  });
  return Object.values(mapa);
}
function renderClientes() {
  const q = $('buscar-cli').value.trim().toLowerCase();
  const lista = datosClientes().filter(c => !q || c.nombre.toLowerCase().includes(q))
    .sort((a, b) => (b.comprado + b.deuda) - (a.comprado + a.deuda));
  $('lista-clientes-cards').innerHTML = lista.length ? lista.map(c => {
    const tel = telCliente(c.nombre);
    return `<div class="bg-white rounded-3xl shadow-sm p-4">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-full bg-slate-100 grid place-items-center font-black text-slate-700">${esc(c.nombre.charAt(0).toUpperCase())}</div>
        <div class="flex-1 min-w-0">
          <p class="font-extrabold truncate">${esc(c.nombre)}</p>
          <p class="text-xs text-slate-500">${c.compras} compra${c.compras === 1 ? '' : 's'}${c.ultima ? ' · última ' + etiquetaDia(c.ultima).toLowerCase() : ''}</p>
        </div>
        <div class="text-right">
          <p class="text-sm font-extrabold">${fmtGs(c.comprado)}</p>
          ${c.deuda ? `<p class="text-[11px] font-bold text-amber-600">Debe ${fmtGs(c.deuda)}</p>` : ''}
        </div>
      </div>
      <div class="mt-2 space-y-1 text-xs text-slate-600">
        ${extraCli(c.nombre).ruc ? `<p class="truncate font-semibold text-slate-700">🪪 RUC / CI: ${esc(extraCli(c.nombre).ruc)}</p>` : ''}
        ${extraCli(c.nombre).email ? `<p class="truncate">✉️ ${esc(extraCli(c.nombre).email)}</p>` : ''}
        ${extraCli(c.nombre).direccion ? `<p class="truncate">📍 ${esc(extraCli(c.nombre).direccion)}</p>` : ''}
        ${extraCli(c.nombre).banco || extraCli(c.nombre).alias ? `<div class="flex items-center gap-2">${badgeBancoHTML(extraCli(c.nombre).banco)}<span class="truncate">${esc([extraCli(c.nombre).banco, extraCli(c.nombre).alias, extraCli(c.nombre).titular].filter(Boolean).join(' · '))}</span></div>` : ''}
        ${extraCli(c.nombre).notas ? `<p class="text-slate-500 line-clamp-2">📝 ${esc(extraCli(c.nombre).notas)}</p>` : ''}
      </div>
      <div class="mt-3 space-y-2">
        <div class="mt-3"><input type="tel" value="${esc(tel)}" readonly placeholder="Sin celular" class="campo !py-2 text-sm w-full bg-slate-50 text-slate-700 cursor-default" /></div>
        <div class="flex flex-wrap gap-2">
          <button onclick="editarCliente(${arg(c.nombre)})" class="flex-1 py-2 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold">Editar / Más datos</button>
          <button onclick="borrarCliente(${arg(c.nombre)})" class="py-2 px-3 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold">Borrar</button>
          ${tel ? `<a href="${waLink(tel, `Hola ${c.nombre}!`)}" target="_blank" rel="noopener" class="py-2 px-3.5 rounded-xl bg-[#25D366] text-white grid place-items-center">${icoWa}</a>` : ''}
        </div>
      </div>
    </div>`;
  }).join('') : `<div class="bg-white rounded-3xl shadow-sm lg:col-span-2">${vacio('Sin clientes todavía', 'Se agregan solos cuando registrás una venta con nombre de cliente', '👥')}</div>`;
}

const LOGOS_BANCO_IMG = {"itau": "img/bancos/itau.png", "continental": "img/bancos/continental.png", "gnb": "img/bancos/gnb.ico", "familiar": "img/bancos/familiar.png", "basa": "img/bancos/basa.png", "sudameris": "img/bancos/sudameris.png", "atlas": "img/bancos/atlas.ico", "bnf": "img/bancos/bnf.ico", "bancop": "img/bancos/bancop.svg", "interfisa": "img/bancos/interfisa.png"};

const LOGOS_BANCO_PY = {
  "Banco Itaú Paraguay": { key: "itau", sigla: "IT", bg: "#FF7200", fg: "#FFFFFF" },
  "Banco Continental": { key: "continental", sigla: "BC", bg: "#003366", fg: "#FFFFFF" },
  "Banco GNB Paraguay": { key: "gnb", sigla: "GNB", bg: "#0055A5", fg: "#FFFFFF" },
  "Banco Familiar": { key: "familiar", sigla: "BF", bg: "#007A33", fg: "#FFFFFF" },
  "Banco Basa": { key: "basa", sigla: "BA", bg: "#003B73", fg: "#FFFFFF" },
  "Sudameris Bank": { key: "sudameris", sigla: "SB", bg: "#00664F", fg: "#FFFFFF" },
  "Banco Atlas": { key: "atlas", sigla: "AT", bg: "#0F294A", fg: "#FFFFFF" },
  "Banco Río": { key: "rio", sigla: "RÍO", bg: "#0068B3", fg: "#FFFFFF" },
  "Banco Nacional de Fomento (BNF)": { key: "bnf", sigla: "BNF", bg: "#1B4D3E", fg: "#FFFFFF" },
  "Bancop": { key: "bancop", sigla: "BP", bg: "#004B87", fg: "#FFFFFF" },
  "Interfisa Banco": { key: "interfisa", sigla: "IF", bg: "#1E3A8A", fg: "#FFFFFF" },
  "Solar Banco": { key: "solar", sigla: "SL", bg: "#D97706", fg: "#FFFFFF" },
  "Zeta Banco": { key: "zeta", sigla: "ZB", bg: "#111827", fg: "#FFFFFF" },
  "Tu Financiera": { key: "tufinanciera", sigla: "TF", bg: "#0284C7", fg: "#FFFFFF" },
  "Financiera Finlatina": { key: "finlatina", sigla: "FL", bg: "#1D4ED8", fg: "#FFFFFF" },
  "Mango": { key: "mango", sigla: "MG", bg: "#7C3AED", fg: "#FFFFFF" },
  "Tigo Money": { key: "tigomoney", sigla: "TM", bg: "#00377B", fg: "#FFFFFF" },
  "Personal Pay": { key: "personalpay", sigla: "PP", bg: "#00A9E0", fg: "#FFFFFF" },
  "Wally": { key: "wally", sigla: "WL", bg: "#EC4899", fg: "#FFFFFF" },
  "Eko": { key: "eko", sigla: "EKO", bg: "#10B981", fg: "#FFFFFF" },
  "Zimple": { key: "zimple", sigla: "ZM", bg: "#F59E0B", fg: "#FFFFFF" },
  "Alias / SIPAP": { key: "sipap", sigla: "SIP", bg: "#0F766E", fg: "#FFFFFF" },
  "Otra entidad local": { key: "otra", sigla: "PY", bg: "#475569", fg: "#FFFFFF" }
};

function badgeBancoHTML(banco) {
  if (!banco) return '';
  const cfg = LOGOS_BANCO_PY[banco] || {
    key: '',
    sigla: banco.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '').slice(0, 3).toUpperCase() || 'PY',
    bg: '#334155',
    fg: '#FFFFFF'
  };
  const imgUrl = cfg.key && LOGOS_BANCO_IMG[cfg.key] ? LOGOS_BANCO_IMG[cfg.key] : '';
  if (imgUrl) {
    return `<img src="${imgUrl}" alt="${esc(banco)}" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';" class="w-6 h-6 rounded-lg object-contain bg-white p-0.5 border border-slate-200 shrink-0" /><span style="display:none;background:${cfg.bg};color:${cfg.fg}" class="items-center justify-center w-6 h-6 rounded-lg text-[10px] font-black tracking-tight shrink-0 shadow-sm">${esc(cfg.sigla)}</span>`;
  }
  return `<span style="background:${cfg.bg};color:${cfg.fg}" class="inline-flex items-center justify-center w-6 h-6 rounded-lg text-[10px] font-black tracking-tight shrink-0 shadow-sm">${esc(cfg.sigla)}</span>`;
}

function actualizarPreviewBanco(selectId, badgeId) {
  const sel = $(selectId);
  const badge = $(badgeId);
  if (!sel || !badge) return;
  const val = sel.value || '';
  badge.innerHTML = val ? `${badgeBancoHTML(val)}<span class="text-xs font-bold text-slate-700 truncate">${esc(val)}</span>` : '';
}

function extraCli(nombre) {
  const d = clientesLocal[nombre] || {};
  return {
    ruc: d.ruc || d.ruc_ci || '',
    telefono: d.telefono || d.celular || '',
    email: d.email || d.correo || '',
    direccion: d.direccion || '',
    notas: d.notas || '',
    banco: d.banco || '',
    alias: d.alias || d.alias_banco || '',
    titular: d.titular || d.titular_banco || ''
  };
}





// Cambia (o quita, con null) el cliente en todos sus movimientos.
async function reasignarCliente(de, a) {
  for (const m of (resumen?.movimientos || []).filter(x => x.cliente === de)) {
    await api(`/movimientos/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { cliente: a } });
  }
}
async function borrarCliente(nombre) {
  const debe = (resumen?.movimientos || []).some(m => m.cliente === nombre && m.tipo === 'venta' && !m.pagado);
  if (!confirm(`¿Borrar al cliente "${nombre}"?` + (debe ? '\n\nAtención: tiene fiados pendientes, que quedarán sin nombre.' : ''))) return;
  try {
    await reasignarCliente(nombre, null);
    delete clientesLocal[nombre];
    guardarLocal('mt_clientes', clientesLocal);
    toast('Cliente borrado');
  } catch (e) { toast(e.message, 'error'); }
  renderClientes();
  cargarTodo();
}

/* ---------- RUC / DV ---------- */
// campos: ids de los elementos del formulario. forzar=true cuando se toca el botón.
async function verificarRuc(campos, forzar) {
  const inp = $(campos.ruc), msg = $(campos.msg), btn = $(campos.btn);
  const val = inp.value.trim();
  const aviso = (txt, color) => { msg.className = `text-[11px] font-semibold mt-1 min-h-[16px] ${color}`; msg.textContent = txt; };
  if (val.replace(/\D/g, '').length < 5) {
    aviso('', '');
    if (forzar) toast('Ingresá un RUC o CI válido', 'error');
    return;
  }
  if (!forzar && inp.dataset.verificado === val) return;
  const textoBtn = btn.textContent;
  btn.disabled = true; btn.textContent = 'Verificando…';
  aviso('Verificando RUC / DV…', 'text-amber-700');
  try {
    const d = await api('/ruc/consultar?q=' + encodeURIComponent(val));
    if (inp.value.trim() !== val) return aviso('', ''); // se siguió escribiendo
    if (d.dv_valido) inp.value = d.ruc;
    inp.dataset.verificado = inp.value;
    const nom = $(campos.nombre), dir = $(campos.dir);
    if (d.nombre && (forzar || !nom.value.trim())) nom.value = d.nombre;
    if (d.direccion && !dir.value.trim()) dir.value = d.direccion;
    if (!d.dv_valido) aviso(`⚠ DV incorrecto: corresponde ${d.ruc}${d.nombre ? ' · ' + d.nombre : ''}`, 'text-amber-700');
    else aviso(d.nombre ? `✓ ${d.nombre} (${d.ruc})` : `✓ DV correcto: ${d.ruc}. No se pudo obtener el nombre.`, 'text-emerald-700');
  } catch (e) {
    aviso(e.status ? e.message : 'No se pudo verificar ahora', 'text-rose-600');
  } finally {
    btn.disabled = false; btn.textContent = textoBtn;
  }
}
const verificarNuevoCliRuc = (forzar = false) =>
  verificarRuc({ ruc: 'nuevo-cli-ruc', msg: 'nuevo-ruc-msg', btn: 'btn-verif-nuevo-ruc', nombre: 'cli-nombre', dir: 'nuevo-cli-dir' }, forzar);
const sincronizarRucEditarCliente = (forzar = false) =>
  verificarRuc({ ruc: 'edit-cli-ruc', msg: 'edit-ruc-msg', btn: 'btn-sync-edit-ruc', nombre: 'edit-cli-nombre', dir: 'edit-cli-dir' }, forzar);

/* ---------- Editar cliente ---------- */
const CAMPOS_CLIENTE = ['ruc', 'telefono', 'email', 'direccion', 'notas', 'banco', 'alias', 'titular'];
const ID_EDIT_CLIENTE = { ruc: 'edit-cli-ruc', telefono: 'edit-cli-tel', email: 'edit-cli-email', direccion: 'edit-cli-dir',
  notas: 'edit-cli-notas', banco: 'edit-cli-banco', alias: 'edit-cli-alias', titular: 'edit-cli-titular' };
const ID_NUEVO_CLIENTE = { ruc: 'nuevo-cli-ruc', telefono: 'cli-tel', email: 'nuevo-cli-email', direccion: 'nuevo-cli-dir',
  notas: 'nuevo-cli-notas', banco: 'nuevo-cli-banco', alias: 'nuevo-cli-alias', titular: 'nuevo-cli-titular' };
const leerCampos = (ids) => Object.fromEntries(CAMPOS_CLIENTE.map(k => [k, $(ids[k]).value.trim()]));

function editarCliente(nombre) {
  const datos = extraCli(nombre);
  $('edit-cli-orig-nombre').value = nombre;
  $('edit-cli-nombre').value = nombre;
  CAMPOS_CLIENTE.forEach(k => $(ID_EDIT_CLIENTE[k]).value = datos[k]);
  $('edit-cli-ruc').dataset.verificado = datos.ruc;
  $('edit-ruc-msg').textContent = '';
  $('modal-editar-cliente').classList.remove('hidden');
}
function cerrarModalEditarCliente() { $('modal-editar-cliente').classList.add('hidden'); }
async function guardarEdicionCliente() {
  const orig = $('edit-cli-orig-nombre').value;
  const nuevo = $('edit-cli-nombre').value.trim();
  if (!nuevo) return toast('Escribí el nombre del cliente', 'error');
  const renombrado = nuevo !== orig;
  if (renombrado && nombresClientes().includes(nuevo) && !confirm(`Ya existe "${nuevo}". ¿Unificar los dos clientes?`)) return;
  const datos = leerCampos(ID_EDIT_CLIENTE);
  if (renombrado) {
    try { await reasignarCliente(orig, nuevo); }
    catch (e) { toast(e.message, 'error'); cargarTodo(); return; }
    const previo = extraCli(nuevo);
    CAMPOS_CLIENTE.forEach(k => { datos[k] = datos[k] || previo[k]; });
    delete clientesLocal[orig];
  }
  clientesLocal[nuevo] = datos;
  if (!guardarLocal('mt_clientes', clientesLocal)) return;
  cerrarModalEditarCliente();
  toast('✅ Cliente actualizado');
  renderClientes();
  cargarTodo();
}


function guardarCliente() {
  const nombre = $('cli-nombre').value.trim();
  if (!nombre) { $('cli-nombre').focus(); return toast('Escribí el nombre del cliente', 'error'); }
  const datos = leerCampos(ID_NUEVO_CLIENTE), previo = extraCli(nombre);
  CAMPOS_CLIENTE.forEach(k => { datos[k] = datos[k] || previo[k]; }); // no borra lo que ya estaba cargado
  clientesLocal[nombre] = datos;
  if (!guardarLocal('mt_clientes', clientesLocal)) return;
  $('cli-nombre').value = '';
  CAMPOS_CLIENTE.forEach(k => $(ID_NUEVO_CLIENTE[k]).value = '');
  $('nuevo-ruc-msg').textContent = '';
  actualizarPreviewBanco('nuevo-cli-banco', 'preview-nuevo-banco');
  $('form-cliente').open = false;
  renderClientes();
  toast('✅ Cliente guardado: ' + nombre);
}

/* ====================== PROVEEDORES ====================== */
function renderProveedores() {
  $('lista-proveedores').innerHTML = proveedores.length ? proveedores.map(p => {
    const info = infoRubro(p.rubro);
    const bajos = conStock().filter(x => x.rubro === p.rubro && esBajo(x));
    const msg = `Hola ${p.nombre}! Te escribo de ${ajustes.negocio}. Quisiera hacer un pedido` +
      (bajos.length ? `:\n${bajos.map(x => `• ${x.nombre}`).join('\n')}` : '.') + '\n¡Gracias!';
    return `<div class="bg-white rounded-3xl shadow-sm p-4">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-2xl ${info.bg} grid place-items-center text-lg">${info.emoji}</div>
        <div class="flex-1 min-w-0">
          <p class="font-extrabold truncate">${esc(p.nombre)}</p>
          <p class="text-xs text-slate-500 truncate">${esc(info.nombre)}${p.telefono ? ' · ' + esc(p.telefono) : ''}</p>
        </div>
        <button onclick="borrarProveedor('${esc(p.id)}')" class="text-slate-400 text-xs font-bold px-2">Borrar</button>
      </div>
      ${p.notas ? `<p class="text-xs text-slate-500 mt-2 bg-slate-50 rounded-xl px-3 py-2">${esc(p.notas)}</p>` : ''}
      ${bajos.length ? `<p class="text-xs text-rose-600 font-semibold mt-2">🔔 ${bajos.length} producto${bajos.length > 1 ? 's' : ''} para reponer</p>` : ''}
      <a href="${waLink(p.telefono, msg)}" target="_blank" rel="noopener" class="mt-3 w-full flex items-center justify-center gap-2 bg-[#25D366] text-white text-sm font-extrabold py-2.5 rounded-2xl">${icoWa} Hacer pedido</a>
    </div>`;
  }).join('') : `<div class="bg-white rounded-3xl shadow-sm lg:col-span-2">${vacio('Sin proveedores', 'Agregá a quién le comprás para pedir rápido por WhatsApp', '🚚')}</div>`;
}
function guardarProveedor() {
  const nombre = $('prov-nombre').value.trim();
  if (!nombre) return toast('Escribí el nombre', 'error');
  proveedores.push({ id: Date.now().toString(36), nombre, telefono: $('prov-tel').value.trim(), rubro: $('prov-rubro').value, notas: $('prov-notas').value.trim() });
  if (!guardarLocal('mt_proveedores', proveedores)) { proveedores.pop(); return; }
  ['prov-nombre', 'prov-tel', 'prov-notas'].forEach(i => $(i).value = '');
  $('form-proveedor').open = false;
  toast('✅ Proveedor guardado'); renderProveedores();
}
function borrarProveedor(id) {
  if (!confirm('¿Borrar este proveedor?')) return;
  proveedores = proveedores.filter(p => p.id !== id);
  LS.set('mt_proveedores', proveedores); renderProveedores();
}

/* ====================== COTIZACIONES ====================== */
const totalCot = (c) => c.items.reduce((s, it) => s + it.cant * it.precio, 0);
function nuevaCotizacion() {
  if (tabActual !== 'cotizaciones') mostrarTab('cotizaciones');
  cotEdit = { items: [] };
  ['cot-cliente', 'cot-tel', 'cot-notas', 'cot-man-nombre', 'cot-man-precio'].forEach(i => $(i).value = '');
  $('cot-validez').value = 7;
  $('cot-prod').innerHTML = conStock().map(p => `<option value="${esc(p.id)}">${infoRubro(p.rubro).emoji} ${esc(p.nombre)} · ${fmtGs(p.precio_venta)}</option>`).join('') || '<option value="">Sin productos</option>';
  $('lista-clientes').innerHTML = nombresClientes().map(c => `<option value="${esc(c)}"></option>`).join('');
  $('cot-lista-wrap').classList.add('hidden');
  $('cot-editor').classList.remove('hidden');
  $('titulo-vista').textContent = 'Nueva cotización';
  renderCotItems();
}
function cerrarEditorCot() {
  cotEdit = null;
  $('cot-editor').classList.add('hidden');
  $('cot-lista-wrap').classList.remove('hidden');
  $('titulo-vista').textContent = 'Cotizaciones';
}
function cotAgregarProducto() {
  const p = productosCache.find(x => String(x.id) === $('cot-prod').value);
  if (!p) return;
  const cant = Math.max(1, Math.round(Number($('cot-prod-cant').value)) || 1);
  const ex = cotEdit.items.find(it => String(it.producto_id) === String(p.id));
  if (ex) ex.cant += cant;
  else cotEdit.items.push({ nombre: p.nombre, precio: Number(p.precio_venta) || 0, cant, producto_id: p.id, rubro: p.rubro });
  $('cot-prod-cant').value = 1;
  renderCotItems();
}
function cotAgregarManual() {
  const nombre = $('cot-man-nombre').value.trim(), precio = soloDigitos($('cot-man-precio').value);
  if (!nombre || !precio) return toast('Completá ítem y precio', 'error');
  cotEdit.items.push({ nombre, precio, cant: 1, producto_id: null, rubro: $('cot-rubro').value });
  $('cot-man-nombre').value = ''; $('cot-man-precio').value = '';
  renderCotItems();
}
function cotCambiar(i, d) {
  const it = cotEdit.items[i];
  it.cant += d;
  if (it.cant <= 0) cotEdit.items.splice(i, 1);
  renderCotItems();
}
function renderCotItems() {
  $('cot-items').innerHTML = cotEdit.items.length ? cotEdit.items.map((it, i) => `
    <li class="py-2.5 flex items-center gap-2">
      <div class="flex-1 min-w-0"><p class="text-sm font-semibold truncate">${esc(it.nombre)}</p><p class="text-xs text-slate-500">${fmtGs(it.precio)} c/u</p></div>
      <div class="flex items-center bg-slate-100 rounded-xl">
        <button onclick="cotCambiar(${i},-1)" class="w-8 h-8 font-bold">−</button><span class="w-6 text-center text-sm font-extrabold">${it.cant}</span><button onclick="cotCambiar(${i},1)" class="w-8 h-8 font-bold">+</button>
      </div>
      <span class="w-24 text-right text-sm font-extrabold">${fmtGs(it.cant * it.precio)}</span>
    </li>`).join('') : '<li class="py-6 text-center text-sm text-slate-400">Agregá productos o ítems arriba</li>';
  $('cot-total').textContent = fmtGs(totalCot(cotEdit));
}
function guardarCotizacion() {
  if (!cotEdit.items.length) return toast('Agregá al menos un ítem', 'error');
  const numero = (cotizaciones.reduce((mx, c) => Math.max(mx, c.numero), 0) || 0) + 1;
  const cliente = $('cot-cliente').value.trim(), telefono = $('cot-tel').value.trim();
  const cot = { id: Date.now().toString(36), numero, cliente, telefono, items: cotEdit.items, fecha: new Date().toISOString(),
    validez: Math.max(1, Number($('cot-validez').value) || 7), notas: $('cot-notas').value.trim(), estado: 'pendiente' };
  cotizaciones.unshift(cot);
  if (!guardarLocal('mt_cotizaciones', cotizaciones)) { cotizaciones.shift(); return; }
  if (cliente && telefono && !telCliente(cliente)) { clientesLocal[cliente] = { ...extraCli(cliente), telefono }; LS.set('mt_clientes', clientesLocal); }
  cerrarEditorCot(); renderCotizaciones();
  toast('✅ Cotización guardada');
  abrirCotizacion(cot.id);
}
function renderCotizaciones() {
  $('lista-cotizaciones').innerHTML = cotizaciones.length ? cotizaciones.map(c => {
    const vencida = c.estado === 'pendiente' && (Date.now() - new Date(c.fecha)) > c.validez * 86400000;
    const est = c.estado === 'vendida' ? ['Vendida', 'bg-emerald-100 text-emerald-700'] : vencida ? ['Vencida', 'bg-slate-200 text-slate-600'] : ['Pendiente', 'bg-amber-100 text-amber-800'];
    return `<button onclick="abrirCotizacion('${c.id}')" class="w-full text-left bg-white rounded-3xl shadow-sm p-4 flex items-center gap-3 active:scale-[.99] transition">
      <div class="w-11 h-11 rounded-2xl bg-blue-50 grid place-items-center text-lg">🧾</div>
      <div class="flex-1 min-w-0">
        <p class="font-extrabold truncate">Nº ${c.numero} · ${esc(c.cliente || 'Sin cliente')}</p>
        <p class="text-xs text-slate-500">${new Date(c.fecha).toLocaleDateString('es-PY')} · ${c.items.length} ítem${c.items.length > 1 ? 's' : ''}</p>
      </div>
      <div class="text-right"><p class="font-extrabold text-sm">${fmtGs(totalCot(c))}</p><span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${est[1]}">${est[0]}</span></div>
    </button>`;
  }).join('') : `<div class="bg-white rounded-3xl shadow-sm lg:col-span-2">${vacio('Sin cotizaciones', 'Armá presupuestos para eventos, pedidos grandes o mayoristas', '🧾')}</div>`;
}
function textoCotizacion(c) {
  return `*${ajustes.negocio}* — Cotización Nº ${c.numero}\n${c.cliente ? 'Para: ' + c.cliente + '\n' : ''}\n` +
    c.items.map(it => `• ${it.cant} × ${it.nombre} = ${fmtGs(it.cant * it.precio)}`).join('\n') +
    `\n\n*Total: ${fmtGs(totalCot(c))}*\nVálida por ${c.validez} días.${c.notas ? '\n' + c.notas : ''}`;
}
function abrirCotizacion(id) {
  const c = cotizaciones.find(x => x.id === id);
  if (!c) return;
  abrirSheet(`
    <p class="text-xs font-bold uppercase text-slate-500">Cotización Nº ${c.numero}</p>
    <p class="text-xl font-black">${esc(c.cliente || 'Sin cliente')}</p>
    <ul class="mt-3 bg-slate-50 rounded-2xl px-4 divide-y divide-slate-200 text-sm">
      ${c.items.map(it => `<li class="py-2 flex justify-between gap-2"><span class="truncate">${it.cant} × ${esc(it.nombre)}</span><b>${fmtGs(it.cant * it.precio)}</b></li>`).join('')}
    </ul>
    <div class="flex justify-between items-center mt-3 px-1"><span class="font-bold text-slate-500">Total</span><span class="text-2xl font-black">${fmtGs(totalCot(c))}</span></div>
    <div class="mt-4 space-y-2">
      <button onclick="imagenCotizacion('${c.id}')" class="btn-sheet bg-slate-900 text-white">🧾 Descargar / compartir imagen</button>
      <a href="${waLink(c.telefono || telCliente(c.cliente), textoCotizacion(c))}" target="_blank" rel="noopener" class="btn-sheet bg-[#25D366] text-white">${icoWa} Enviar por WhatsApp</a>
      ${c.estado !== 'vendida' ? `
      <p class="text-xs font-bold text-slate-500 pt-2">¿El cliente aceptó? Convertila en venta:</p>
      <div class="grid grid-cols-2 gap-2">
        <button onclick="convertirCotizacion('${c.id}', true, this)" class="btn-sheet bg-teal-600 text-white">Cobrada</button>
        <button onclick="convertirCotizacion('${c.id}', false, this)" class="btn-sheet bg-marca">Fiada</button>
      </div>` : '<p class="text-center text-sm font-bold text-emerald-700 py-2">✅ Ya se convirtió en venta</p>'}
      <button onclick="borrarCotizacion('${c.id}')" class="btn-sheet text-rose-600">Eliminar cotización</button>
    </div>`);
}
async function imagenCotizacion(id) {
  const c = cotizaciones.find(x => x.id === id);
  const vence = new Date(new Date(c.fecha).getTime() + c.validez * 86400000);
  const blob = await generarImagen({
    titulo: 'Cotización', numero: 'Nº ' + c.numero, fecha: new Date(c.fecha).toLocaleDateString('es-PY'),
    cliente: c.cliente, items: c.items, lineas: [['Válida hasta', vence.toLocaleDateString('es-PY')]], nota: c.notas
  });
  compartirBlob(blob, `cotizacion-${c.numero}.png`, `${ajustes.negocio} - Cotización ${c.numero}`);
}
async function convertirCotizacion(id, pagado, btn) {
  const c = cotizaciones.find(x => x.id === id);
  if (!pagado && !c.cliente) return toast('Para fiar, la cotización necesita cliente', 'error');
  btn.disabled = true; btn.textContent = 'Guardando…';
  try {
    for (const it of c.items) {
      if (it.registrado) continue; // ya se guardó en un intento anterior que quedó a medias
      const sigue = it.producto_id && productosCache.some(p => String(p.id) === String(it.producto_id));
      await api('/movimientos', { method: 'POST', body: {
        rubro: it.rubro, tipo: 'venta', concepto: it.nombre, monto: Math.round(it.precio * it.cant), metodo_pago: 'Efectivo',
        pagado, cliente: c.cliente || null, producto_id: sigue ? Number(it.producto_id) : null, cantidad: it.cant } });
      it.registrado = true;
      LS.set('mt_cotizaciones', cotizaciones);
    }
    c.estado = 'vendida';
    LS.set('mt_cotizaciones', cotizaciones);
    cerrarSheet(); toast('✅ Venta registrada'); renderCotizaciones();
  } catch (e) {
    toast(`${e.message}. Podés reintentar: no se duplica lo ya guardado.`, 'error');
    btn.disabled = false; btn.textContent = pagado ? 'Cobrada' : 'Fiada';
  }
  cargarTodo();
}
function borrarCotizacion(id) {
  if (!confirm('¿Eliminar esta cotización?')) return;
  cotizaciones = cotizaciones.filter(c => c.id !== id);
  LS.set('mt_cotizaciones', cotizaciones); cerrarSheet(); renderCotizaciones();
}

/* ====================== REPORTES / ESTADÍSTICAS ====================== */
function barras(cont, filas, color, conSigno = false) {
  // filas: [{ etq, valor, sub }]
  const max = Math.max(1, ...filas.map(f => Math.abs(f.valor)));
  $(cont).innerHTML = filas.length ? filas.map(f => `
    <div title="${esc(f.etq)}: ${fmtGs(f.valor)}">
      <div class="flex justify-between text-xs mb-1"><span class="font-semibold text-slate-700 truncate pr-2">${f.etq}</span><span class="font-bold text-slate-900 whitespace-nowrap">${fmtGs(f.valor)}${f.sub ? ` <span class="text-slate-400 font-medium">${f.sub}</span>` : ''}</span></div>
      <div class="h-2.5 bg-slate-100 rounded-full overflow-hidden"><div class="h-full rounded-full" style="width:${Math.max(2, Math.abs(f.valor) / max * 100)}%;background:${conSigno && f.valor < 0 ? C_GASTO : color}"></div></div>
    </div>`).join('') : '<p class="text-xs text-slate-400 py-4 text-center">Sin datos en este periodo</p>';
}
const aniosConMovimientos = () => [...new Set((resumen?.movimientos || []).map(m => fechaDe(m)?.getFullYear()).filter(Boolean))].sort((a, b) => b - a);
function renderReportes() {
  if (!resumen) return;
  const conFechas = hayFechas();
  const ops = conFechas ? [{ v: '7', l: '7 días' }, { v: '30', l: '30 días' }, { v: 'mes', l: 'Este mes' }, { v: 'todo', l: 'Todo' },
    ...aniosConMovimientos().map(a => ({ v: 'anio:' + a, l: 'Año ' + a }))] : [{ v: 'todo', l: 'Todo' }];
  if (!ops.some(o => o.v === periodoRep)) periodoRep = 'todo';
  chips('chips-rep-periodo', ops, periodoRep, v => { periodoRep = v; renderReportes(); });
  const movs = filtrarPeriodo(resumen.movimientos, periodoRep);
  const d = calcular(movs);
  const ticket = d.nVentas ? (movs.filter(m => m.tipo === 'venta').reduce((s, m) => s + (Number(m.monto) || 0), 0) / d.nVentas) : 0;
  const kpi = (t, v, cls = '') => `<div class="bg-white rounded-2xl p-3 shadow-sm"><p class="text-[11px] font-semibold text-slate-500">${t}</p><p class="font-black ${cls}">${v}</p></div>`;
  $('rep-kpis').innerHTML = kpi('Ganancia', fmtGs(d.utilidad), d.utilidad < 0 ? 'text-rose-600' : '') +
    kpi('Ventas cobradas', fmtGs(d.ingresos), 'text-teal-700') + kpi('Gastos', fmtGs(d.egresos), 'text-rose-600') +
    kpi('Ticket promedio', fmtGs(ticket) + ` <span class="text-[11px] text-slate-400 font-semibold">· ${d.nVentas} ventas</span>`);

  chartDias(movs, conFechas);

  barras('rep-rubros', Object.keys(RUBROS).map(k => ({ etq: `${RUBROS[k].emoji} ${RUBROS[k].nombre}`, valor: d.por_rubro[k]?.utilidad || 0 })), '#334155', true);

  const porMetodo = {};
  movs.filter(m => m.tipo === 'venta').forEach(m => porMetodo[m.metodo_pago || 'Otro'] = (porMetodo[m.metodo_pago || 'Otro'] || 0) + (Number(m.monto) || 0));
  barras('rep-metodos', Object.entries(porMetodo).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ etq: esc(METODO_CORTO[k] || k), valor: v })), '#334155');

  const agrupar = (tipo) => {
    const g = {};
    movs.filter(m => m.tipo === tipo).forEach(m => {
      const k = m.concepto || '—';
      g[k] ||= { v: 0, n: 0 }; g[k].v += Number(m.monto) || 0; g[k].n += Number(m.cantidad) || 1;
    });
    return Object.entries(g).sort((a, b) => b[1].v - a[1].v).slice(0, 6);
  };
  barras('rep-top', agrupar('venta').map(([k, o]) => ({ etq: esc(k), valor: o.v, sub: `· ${o.n} u.` })), C_VENTA);
  barras('rep-gastos', agrupar('gasto').map(([k, o]) => ({ etq: esc(k), valor: o.v })), C_GASTO);
}
function chartDias(movs, conFechas) {
  const cont = $('rep-chart-dias');
  if (!conFechas) { cont.innerHTML = '<p class="text-xs text-slate-400 py-6 text-center">Registrá movimientos para ver el gráfico.</p>'; return; }
  // Hasta 31 días se agrupa por día; en períodos más largos, por mes
  const fin = new Date(); fin.setHours(0, 0, 0, 0);
  const anio = periodoRep.startsWith('anio:') ? Number(periodoRep.slice(5)) : 0;
  let ini = inicioPeriodo(periodoRep);
  if (!ini) { const fs = movs.map(fechaDe).filter(Boolean); ini = fs.length ? new Date(Math.min(...fs)) : new Date(fin); ini.setHours(0, 0, 0, 0); }
  const porMes = !!anio || (fin - ini) / 86400000 > 31;
  const dias = [];
  if (anio) for (let i = 0; i < 12; i++) dias.push({ d: new Date(anio, i, 1), v: 0, g: 0 });
  else if (porMes) {
    const meses = Math.min(24, (fin.getFullYear() - ini.getFullYear()) * 12 + fin.getMonth() - ini.getMonth() + 1);
    for (let i = meses - 1; i >= 0; i--) dias.push({ d: new Date(fin.getFullYear(), fin.getMonth() - i, 1), v: 0, g: 0 });
  } else for (const t = new Date(ini); t <= fin; t.setDate(t.getDate() + 1)) dias.push({ d: new Date(t), v: 0, g: 0 });
  $('rep-chart-titulo').textContent = porMes ? 'Ventas y gastos por mes' : 'Ventas y gastos por día';
  const idx = (f) => { const x = porMes ? new Date(f.getFullYear(), f.getMonth(), 1) : new Date(f); x.setHours(0, 0, 0, 0); return dias.findIndex(dd => dd.d.getTime() === x.getTime()); };
  movs.forEach(m => {
    const f = fechaDe(m); if (!f) return;
    const i = idx(f); if (i < 0) return;
    if (m.tipo === 'venta' && m.pagado) dias[i].v += Number(m.monto) || 0;
    if (m.tipo === 'gasto') dias[i].g += Number(m.monto) || 0;
  });
  const W = Math.max(300, Math.round(cont.clientWidth || 640)), H = W > 600 ? 240 : 200, pl = 34, pr = 4, pt = 12, pb = 24;
  const max = Math.max(1, ...dias.map(d => Math.max(d.v, d.g)));
  const slot = (W - pl - pr) / dias.length;
  const bw = Math.max(2, Math.min(14, slot / 2 - 2));
  const y = (v) => pt + (H - pt - pb) * (1 - v / max);
  const abrev = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n));
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="Ventas y gastos por día">`;
  [0.5, 1].forEach(fr => { const yy = y(max * fr); svg += `<line x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}" stroke="#e2e8f0" stroke-dasharray="3 4"/><text x="0" y="${yy + 3}" font-size="10" fill="#94a3b8">${abrev(max * fr)}</text>`; });
  svg += `<line x1="${pl}" x2="${W - pr}" y1="${y(0)}" y2="${y(0)}" stroke="#cbd5e1"/>`;
  const paso = Math.ceil(dias.length / 8);
  dias.forEach((d, i) => {
    const cx = pl + slot * i + slot / 2;
    const barra = (val, x0, col) => val > 0 ? `<path d="M${x0},${y(0)} V${y(val) + 3} q0,-3 3,-3 h${bw - 6} q3,0 3,3 V${y(0)} Z" fill="${col}"/>` : '';
    svg += `<g class="dia" data-i="${i}">${barra(d.v, cx - bw - 1, C_VENTA)}${barra(d.g, cx + 1, C_GASTO)}
      <rect x="${cx - slot / 2}" y="0" width="${slot}" height="${H - pb}" fill="transparent"/></g>`;
    if ((dias.length - 1 - i) % paso === 0) svg += `<text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#64748b">${porMes ? d.d.toLocaleDateString('es-PY', { month: 'short' }) : `${d.d.getDate()}/${d.d.getMonth() + 1}`}</text>`;
  });
  svg += '</svg><div id="tip-dias" class="chart-tip hidden absolute bg-slate-900 text-white text-xs rounded-xl px-3 py-2 shadow-lg"></div>';
  cont.innerHTML = svg;
  const tip = $('tip-dias');
  cont.querySelectorAll('.dia').forEach(g => {
    const mostrar = (ev) => {
      const d = dias[g.dataset.i];
      tip.innerHTML = `<b>${d.d.toLocaleDateString('es-PY', porMes ? { month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' })}</b><br>
        <span style="color:#5eead4">■</span> Ventas ${fmtGs(d.v)}<br><span style="color:#fda4af">■</span> Gastos ${fmtGs(d.g)}`;
      tip.classList.remove('hidden');
      const r = cont.getBoundingClientRect(), gx = g.getBoundingClientRect();
      tip.style.left = Math.min(r.width - 150, Math.max(0, gx.left - r.left + gx.width / 2 - 75)) + 'px';
      tip.style.top = '-8px';
      g.querySelectorAll('path').forEach(p => p.style.opacity = 1);
      cont.querySelectorAll('.dia').forEach(o => { if (o !== g) o.style.opacity = .45; });
    };
    g.addEventListener('mouseenter', mostrar);
    g.addEventListener('touchstart', mostrar, { passive: true });
  });
  cont.onmouseleave = () => { tip.classList.add('hidden'); cont.querySelectorAll('.dia').forEach(o => o.style.opacity = 1); };
}

/* ====================== EXPORTAR EXCEL ====================== */
async function exportarExcel() {
  if (!resumen) return toast('Esperá a que carguen los datos', 'error');
  const btn = $('btn-excel'); if (btn) btn.textContent = '…';
  const movs = ordenar(resumen.movimientos).map(m => ({
    'Nº': m.id, 'Fecha': fechaDe(m) ? fechaLarga(fechaDe(m)) : '', 'Negocio': infoRubro(m.rubro).nombre,
    'Tipo': m.tipo === 'venta' ? 'Venta' : 'Gasto', 'Concepto': m.concepto, 'Cliente': m.cliente || '',
    'Método de pago': m.metodo_pago || '', 'Estado': m.tipo === 'venta' && !m.pagado ? 'Fiado' : 'Pagado',
    'Monto (Gs.)': (m.tipo === 'venta' ? 1 : -1) * (Number(m.monto) || 0)
  }));
  const inv = productosCache.map(p => ({ 'Producto': p.nombre, 'Negocio': infoRubro(p.rubro).nombre, 'Precio venta': Number(p.precio_venta) || 0,
    'Costo': Number(p.precio_costo) || 0, 'Stock': Number(p.stock) || 0, 'Valor stock (costo)': (Number(p.stock) || 0) * (Number(p.precio_costo) || 0) }));
  const fia = pendientesFiado().map(m => ({ 'Cliente': m.cliente || '', 'Concepto': m.concepto, 'Negocio': infoRubro(m.rubro).nombre, 'Monto (Gs.)': Number(m.monto) || 0, 'Fecha': fechaDe(m) ? fechaLarga(fechaDe(m)) : '' }));
  const res = [
    { 'Concepto': 'Ventas cobradas', 'Gs.': Number(resumen.ingresos) || 0 },
    { 'Concepto': 'Gastos', 'Gs.': Number(resumen.egresos) || 0 },
    { 'Concepto': 'Ganancia', 'Gs.': Number(resumen.utilidad) || 0 },
    { 'Concepto': 'Por cobrar (fiados)', 'Gs.': Number(resumen.por_cobrar) || 0 },
    ...Object.keys(RUBROS).map(k => ({ 'Concepto': 'Ganancia ' + RUBROS[k].nombre, 'Gs.': resumen.por_rubro[k]?.utilidad || 0 }))
  ];
  const hoy = new Date().toISOString().slice(0, 10);
  try {
    await cargarScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    const wb = XLSX.utils.book_new();
    const hoja = (rows, nombre, anchos) => { const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': 'Sin datos' }]); ws['!cols'] = anchos.map(w => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, nombre); };
    hoja(res, 'Resumen', [28, 16]);
    hoja(movs, 'Movimientos', [6, 18, 16, 8, 30, 18, 16, 10, 14]);
    hoja(inv, 'Inventario', [30, 16, 13, 13, 8, 18]);
    hoja(fia, 'Fiados', [20, 30, 16, 14, 18]);
    XLSX.writeFile(wb, `Reporte-${ajustes.negocio.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-')}-${hoy}.xlsx`);
    toast('⬇ Reporte descargado');
  } catch (e) {
    // respaldo: CSV de movimientos
    const cols = Object.keys(movs[0] || { 'Nº': '' });
    const csv = '﻿' + [cols.join(';'), ...movs.map(r => cols.map(c => `"${String(r[c]).replace(/"/g, '""')}"`).join(';'))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `movimientos-${hoy}.csv`; a.click();
    toast('Descargado en CSV (se abre en Excel)');
  } finally { if (btn) btn.textContent = '⬇ Excel'; }
}

/* ====================== TIENDA ====================== */
function linkTienda() {
  const u = new URL('tienda.html', location.href);
  u.search = ''; u.hash = '';
  u.searchParams.set('t', codigoTienda);
  if (ajustes.whatsapp) u.searchParams.set('wa', telWa(ajustes.whatsapp));
  u.searchParams.set('n', ajustes.negocio);
  return u.toString();
}
// El código identifica de quién es el catálogo; lo genera el servidor una sola vez.
async function prepararTienda() {
  renderTienda();
  if (codigoTienda) return;
  const token = Sesion.token();
  try {
    const { codigo } = await api('/tienda-codigo');
    if (token !== Sesion.token()) return;
    codigoTienda = codigo;
    renderTienda();
  } catch (e) { if (e.status !== 401) toast('No se pudo obtener el link de la tienda', 'error'); }
}
function renderTienda() {
  const link = codigoTienda ? linkTienda() : '';
  $('tienda-link').value = link || 'Generando link…';
  if (link) $('tienda-abrir').href = link; else $('tienda-abrir').removeAttribute('href');
  $('tienda-aviso').innerHTML = ajustes.whatsapp ? '' :
    `<button onclick="mostrarTab('ajustes')" class="w-full text-left bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 text-sm"><b>Falta tu WhatsApp.</b> Cargalo en Ajustes para recibir los pedidos ›</button>`;
  const visibles = conStock().filter(p => Number(p.stock) > 0).length;
  $('tienda-info').textContent = `${visibles} producto${visibles === 1 ? '' : 's'} con stock se muestran en la tienda. Los agotados aparecen como "Agotado". Los precios y el stock se actualizan solos desde tu inventario.`;
}
async function copiarLinkTienda() {
  if (!codigoTienda) return prepararTienda();
  try { await navigator.clipboard.writeText(linkTienda()); toast('Link copiado'); }
  catch (e) { $('tienda-link').select(); document.execCommand('copy'); toast('Link copiado'); }
}
function compartirTienda() {
  if (!codigoTienda) return prepararTienda();
  const txt = `¡Mirá el catálogo de ${ajustes.negocio} y hacé tu pedido! 👉 ${linkTienda()}`;
  if (navigator.share) navigator.share({ text: txt }).catch(() => {});
  else window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, '_blank');
}

/* ====================== AJUSTES ====================== */
function aplicarAjustes() {
  document.querySelectorAll('.nombre-negocio').forEach(el => el.textContent = ajustes.negocio);
  document.title = `${ajustes.negocio} — Gestión de Negocio`;
}
function renderAjustes() {
  $('aj-negocio').value = ajustes.negocio;
  $('aj-whatsapp').value = ajustes.whatsapp;
  $('aj-pie').value = ajustes.pie;
  $('aj-umbral').value = ajustes.umbral;
  const perm = 'Notification' in window ? Notification.permission : 'no';
  const b = $('btn-notif');
  b.textContent = perm === 'granted' ? '🔔 Notificaciones activadas' : perm === 'denied' ? 'Bloqueadas en el navegador' : 'Activar notificaciones';
  b.disabled = perm === 'granted' || perm === 'denied' || perm === 'no';
  b.classList.toggle('opacity-60', b.disabled);
}
function guardarAjustes() {
  ajustes.negocio = $('aj-negocio').value.trim() || 'MiTreinta';
  ajustes.whatsapp = $('aj-whatsapp').value.trim();
  ajustes.pie = $('aj-pie').value.trim();
  ajustes.umbral = Math.max(0, Number($('aj-umbral').value) || 0);
  if (!guardarLocal('mt_ajustes', ajustes)) return;
  aplicarAjustes();
  renderComun();
  toast('✅ Ajustes guardados');
}

/* ====================== ACCIONES API ====================== */
async function guardarMovimiento() {
  const concepto = $('concepto').value.trim();
  const monto = soloDigitos($('monto').value);
  if (!monto) { toast('Ingresá el valor', 'error'); $('monto').focus(); return; }
  if (!concepto) { toast('Ingresá el concepto', 'error'); $('concepto').focus(); return; }
  const esFiado = tipoActual === 'venta' && estadoPago === 'fiado';
  const nombreCli = $('cliente').value.trim();
  if (esFiado && !nombreCli) { toast('Escribí el nombre del cliente', 'error'); $('cliente').focus(); return; }
  const prod = productoSeleccionado();
  const prodId = prod ? Number(prod.id) : null;
  const cantidad = Math.max(1, Math.round(Number($('cantidad').value)) || 1);
  const btn = $('btn-guardar-mov');
  btn.disabled = true; btn.classList.add('opacity-60');
  try {
    await api('/movimientos', { method: 'POST', body: {
      rubro: rubroActual, tipo: tipoActual, concepto,
      monto: prodId ? monto * cantidad : monto,
      metodo_pago: metodoActual, pagado: !esFiado,
      cliente: tipoActual === 'venta' ? (nombreCli || null) : null,
      producto_id: prodId, cantidad,
      fecha: fechaDeInput('reg-fecha-op')
    } });
    toast(tipoActual === 'venta' ? '✅ Venta registrada' : '✅ Gasto registrado');
    limpiarFormulario();
    mostrarTab('inicio');
  } catch (e) {
    toast(e.status ? e.message : 'No se pudo guardar. Revisá la conexión.', 'error');
  } finally {
    btn.disabled = false; btn.classList.remove('opacity-60');
  }
}
async function guardarProducto() {
  const nombre = $('prod-nombre').value.trim();
  const precio_venta = soloDigitos($('prod-venta').value);
  const precio_costo = soloDigitos($('prod-costo').value);
  const stock = Math.round(Number($('prod-stock').value)) || 0;
  if (!nombre || !precio_venta) { toast('Completá nombre y precio de venta', 'error'); return; }
  const btn = $('btn-guardar-prod');
  btn.disabled = true; btn.classList.add('opacity-60');
  try {
    const { id } = await api('/productos', { method: 'POST', body: { rubro: $('prod-rubro').value, nombre, precio_venta, precio_costo, stock } });
    const fotoOk = !fotoNueva || Fotos.guardar(id, fotoNueva);
    limpiarImagenProductoForm();
    ['prod-nombre', 'prod-venta', 'prod-costo', 'prod-stock'].forEach(id => $(id).value = '');
    actualizarMargen();
    $('form-producto').open = false;
    if (fotoOk) toast('✅ Producto guardado');
    cargarTodo();
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false; btn.classList.remove('opacity-60');
  }
}
async function saldar(id, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    await api(`/movimientos/${encodeURIComponent(id)}/saldar`, { method: 'PATCH' });
    toast('💰 Marcado como cobrado');
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Cobrado'; }
    toast(e.message, 'error');
  }
  cargarTodo();
}

/* ====================== ARRANQUE ====================== */
// Se ejecuta cuando ya cargaron todos los scripts
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.chip-periodo').forEach(b => b.onclick = () => { periodo = b.dataset.periodo; renderBalance(); });
  inputDinero($('monto'), () => { ajustarAnchoMonto(); actualizarTotal(); });
  inputDinero($('prod-venta'), actualizarMargen);
  inputDinero($('prod-costo'), actualizarMargen);
  inputDinero($('cot-man-precio'));
  $('concepto').addEventListener('keydown', e => { if (e.key === 'Enter') guardarMovimiento(); });
  $('lista-ultimos').innerHTML = [1, 2, 3].map(() =>
    '<li class="py-3 flex gap-3 items-center"><div class="w-10 h-10 rounded-2xl skeleton"></div><div class="flex-1 space-y-1.5"><div class="h-3 w-2/3 rounded skeleton"></div><div class="h-2.5 w-1/3 rounded skeleton"></div></div></li>').join('');
  aplicarSesion();
  setInterval(() => { if (!document.hidden) cargarTodo(); }, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cargarTodo(); });
  window.addEventListener('storage', e => { if (e.key === 'mt_token') location.reload(); }); // sesión cambiada en otra pestaña
});
