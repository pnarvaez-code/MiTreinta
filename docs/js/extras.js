/* Sesión, usuarios, edición de movimientos, exportaciones y cotización de monedas. */

/* ====================== INGRESO / REGISTRO ====================== */
let authMode = 'login';
function togglePassVisibility() {
  const inp = $('auth-pass'), mostrar = inp.type === 'password';
  inp.type = mostrar ? 'text' : 'password';
  $('btn-toggle-pass').textContent = mostrar ? 'Ocultar' : 'Mostrar';
}
function errorAuth(msg) { $('auth-error').textContent = msg; $('auth-error').classList.toggle('hidden', !msg); }
function setAuthMode(m) {
  authMode = m;
  const reg = m === 'register';
  $('auth-nombre-wrap').classList.toggle('hidden', !reg);
  $('tab-auth-login').className = 'py-2 rounded-xl ' + (reg ? 'text-slate-500' : 'bg-white shadow text-slate-900');
  $('tab-auth-reg').className = 'py-2 rounded-xl ' + (reg ? 'bg-white shadow text-slate-900' : 'text-slate-500');
  $('auth-submit').textContent = reg ? 'Crear cuenta' : 'Entrar';
  $('auth-pass').autocomplete = reg ? 'new-password' : 'current-password';
  errorAuth('');
}
async function enviarAuth() {
  const btn = $('auth-submit');
  if (btn.disabled) return;
  const email = $('auth-email').value.trim(), password = $('auth-pass').value, nombre = $('auth-nombre').value.trim();
  const reg = authMode === 'register';
  if (!email || !password || (reg && !nombre)) return errorAuth(reg ? 'Completá nombre, correo y contraseña' : 'Completá correo y contraseña');
  errorAuth('');
  btn.disabled = true; btn.classList.add('opacity-60');
  try {
    const d = await api(reg ? '/auth/register' : '/auth/login', { method: 'POST', body: reg ? { nombre, email, password } : { email, password } });
    Sesion.guardar(d.token, d.usuario);
    $('auth-pass').value = '';
    aplicarSesion();
    LS.set('mt_clave_publica', !!d.cambiar_clave);
  } catch (e) { errorAuth(e.message); }
  finally { btn.disabled = false; btn.classList.remove('opacity-60'); }
}
function aplicarSesion() {
  const u = Sesion.usuario();
  if (!Sesion.token() || !u) {
    Sesion.borrar();
    const aviso = sessionStorage.getItem('mt_aviso') || '';
    sessionStorage.removeItem('mt_aviso');
    errorAuth(aviso);
    $('auth-screen').classList.remove('hidden');
    return;
  }
  $('auth-screen').classList.add('hidden');
  $('btn-logout').classList.remove('hidden');
  cargarCuenta();
  pintarUsuario();
  renderNavs();
  mostrarTab('inicio');
}
function pintarUsuario() {
  const u = Sesion.usuario();
  $('usuario-activo').textContent = `👤 ${u.nombre || u.email}${u.rol === 'admin' ? ' · admin' : ''}`;
  $('usuario-activo').title = u.email;
  $('sidebar-usuario').textContent = u.email;
}
// Se recarga la página para no dejar en memoria ni en pantalla datos de la cuenta que salió
function cerrarSesion(aviso = '') {
  Sesion.borrar();
  if (aviso) sessionStorage.setItem('mt_aviso', aviso);
  location.reload();
}

/* ====================== USUARIOS (ADMIN) ====================== */
let usuariosCache = [];
async function cargarUsuarios() {
  if (!esAdmin()) return;
  const ul = $('lista-usuarios-admin');
  if (!usuariosCache.length) ul.innerHTML = '<li class="py-4 text-center text-xs text-slate-400">Cargando…</li>';
  try {
    usuariosCache = await api('/admin/usuarios');
  } catch (e) {
    ul.innerHTML = `<li class="py-4 text-center text-xs text-rose-600">${esc(e.message)}</li>`;
    return;
  }
  const yo = Sesion.usuario()?.id;
  const boton = (txt, fn, color) => `<button type="button" onclick="${fn}" class="text-xs font-bold px-2.5 py-1.5 rounded-lg ${color}">${txt}</button>`;
  ul.innerHTML = usuariosCache.map(u => {
    const id = Number(u.id), fijo = u.principal;
    return `<li class="py-3 flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <p class="font-bold text-sm">${esc(u.nombre)} <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${u.rol === 'admin' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600'}">${esc(u.rol)}</span></p>
        <p class="text-xs text-slate-500 truncate">${esc(u.email)}</p>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        ${boton('Editar', `editarUsuarioAdmin(${id})`, 'bg-sky-100 text-sky-900')}
        ${fijo ? '' : boton(u.rol === 'admin' ? 'Hacer usuario' : 'Hacer admin', `cambiarRolUsuario(${id}, '${u.rol === 'admin' ? 'usuario' : 'admin'}')`, 'bg-slate-100')}
        ${boton('Clave', `abrirModalClave(${id}, ${arg(u.email)})`, 'bg-amber-100 text-amber-900')}
        ${fijo || u.id === yo ? '' : boton('Borrar', `eliminarUsuarioAdmin(${id}, ${arg(u.email)})`, 'bg-rose-100 text-rose-700')}
      </div>
    </li>`;
  }).join('');
}
async function crearUsuarioAdmin() {
  const nombre = $('adm-nombre').value.trim(), email = $('adm-email').value.trim(), password = $('adm-pass').value;
  if (!nombre || !email || !password) return toast('Completá nombre, correo y contraseña', 'error');
  try {
    await api('/admin/usuarios', { method: 'POST', body: { nombre, email, password, rol: $('adm-rol').value } });
    ['adm-nombre', 'adm-email', 'adm-pass'].forEach(i => { $(i).value = ''; });
    $('form-usuario-admin').open = false;
    toast('✅ Usuario creado');
    cargarUsuarios();
  } catch (e) { toast(e.message, 'error'); }
}
async function actualizarUsuario(id, body, ok) {
  try {
    const d = await api(`/admin/usuarios/${encodeURIComponent(id)}`, { method: 'PATCH', body });
    if (d.usuario.id === Sesion.usuario()?.id) {
      Sesion.guardar(d.token, d.usuario);
      if (body.password) LS.set('mt_clave_publica', false);
      pintarUsuario(); renderNavs();
      if (!esAdmin()) mostrarTab('inicio');
    }
    toast(ok);
    cargarUsuarios();
    return true;
  } catch (e) { toast(e.message, 'error'); return false; }
}
const cambiarRolUsuario = (id, rol) => actualizarUsuario(id, { rol }, '✅ Rol actualizado');
function editarUsuarioAdmin(id) {
  const u = usuariosCache.find(x => x.id === id);
  if (!u) return;
  const nombre = prompt('Nombre del usuario:', u.nombre);
  if (nombre === null) return;
  const email = prompt('Correo del usuario:', u.email);
  if (email === null) return;
  actualizarUsuario(id, { nombre: nombre.trim(), email: email.trim() }, '✅ Usuario actualizado');
}
async function eliminarUsuarioAdmin(id, email) {
  if (!confirm(`¿Eliminar al usuario ${email}?`)) return;
  try { await api(`/admin/usuarios/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('Usuario eliminado'); }
  catch (e) { toast(e.message, 'error'); }
  cargarUsuarios();
}

/* ---------- Cambiar contraseña ---------- */
let claveDe = null;
function abrirModalClave(id, email) {
  claveDe = id;
  $('admin-pass-titulo').textContent = `Nueva contraseña para ${email}`;
  $('admin-nueva-pass').value = $('admin-repetir-pass').value = '';
  $('modal-admin-password').classList.remove('hidden');
  $('admin-nueva-pass').focus();
}
function cerrarModalAdminPassword() { $('modal-admin-password').classList.add('hidden'); }
async function guardarAdminPassword() {
  const password = $('admin-nueva-pass').value;
  if (password.length < 6) return toast('Usá al menos 6 caracteres', 'error');
  if (password !== $('admin-repetir-pass').value) return toast('Las contraseñas no coinciden', 'error');
  if (await actualizarUsuario(claveDe, { password }, '✅ Contraseña actualizada')) {
    cerrarModalAdminPassword();
    if (resumen) renderVista(tabActual);
  }
}

/* ====================== FECHAS DE FORMULARIO ====================== */
function fechaParaInput(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Hora local del formulario → ISO en UTC. undefined = el servidor usa la hora actual.
function fechaDeInput(id) {
  const d = $(id).value ? new Date($(id).value) : null;
  return d && !isNaN(d) ? d.toISOString() : undefined;
}

/* ====================== EDITAR MOVIMIENTO ====================== */
const opciones = (lista, actual) => lista.map(([v, l]) => `<option value="${esc(v)}" ${v === actual ? 'selected' : ''}>${esc(l)}</option>`).join('');
function editarMovimientoSheet(id) {
  const m = resumen?.movimientos.find(x => String(x.id) === String(id));
  if (!m) return toast('Ese movimiento ya no existe', 'error');
  const f = fechaDe(m);
  const metodos = METODOS.includes(m.metodo_pago) || !m.metodo_pago ? METODOS : [...METODOS, m.metodo_pago];
  const rubros = Object.keys(RUBROS).includes(m.rubro) ? Object.keys(RUBROS) : [...Object.keys(RUBROS), m.rubro];
  abrirSheet(`
    <h3 class="text-lg font-black">Editar movimiento #${esc(m.id)}</h3>
    <div class="mt-3 space-y-3">
      <div><label class="lbl">Concepto</label><input id="ed-mov-concepto" type="text" value="${esc(m.concepto)}" class="campo" /></div>
      <div class="grid grid-cols-2 gap-2">
        <div><label class="lbl">Monto total (Gs.)</label><input id="ed-mov-monto" type="text" inputmode="numeric" value="${Math.round(m.monto).toLocaleString('es-PY')}" class="campo font-bold" /></div>
        <div><label class="lbl">Tipo</label><select id="ed-mov-tipo" class="campo">${opciones([['venta', 'Venta / Ingreso'], ['gasto', 'Gasto / Compra']], m.tipo)}</select></div>
        <div><label class="lbl">Método de pago</label><select id="ed-mov-metodo" class="campo">${opciones(metodos.map(x => [x, x]), m.metodo_pago)}</select></div>
        <div><label class="lbl">Estado</label><select id="ed-mov-pagado" class="campo">${opciones([['si', 'Pagado'], ['no', 'Fiado']], m.pagado ? 'si' : 'no')}</select></div>
        <div><label class="lbl">Negocio</label><select id="ed-mov-rubro" class="campo">${opciones(rubros.map(x => [x, infoRubro(x).nombre]), m.rubro)}</select></div>
        <div><label class="lbl">Cantidad</label><input id="ed-mov-cantidad" type="number" min="1" inputmode="numeric" value="${Number(m.cantidad) || 1}" class="campo" /></div>
      </div>
      <div><label class="lbl">Fecha y hora</label><input id="ed-mov-fecha" type="datetime-local" value="${f ? fechaParaInput(f) : ''}" class="campo" /></div>
      <div><label class="lbl">Cliente</label><input id="ed-mov-cliente" type="text" list="lista-clientes" value="${esc(m.cliente)}" class="campo" /></div>
      <div><label class="lbl">Detalle / observaciones</label><textarea id="ed-mov-notas" rows="2" class="campo">${esc(m.notas)}</textarea></div>
      <div class="grid grid-cols-2 gap-2">
        <button type="button" onclick="cerrarSheet()" class="btn-sheet bg-slate-100">Cancelar</button>
        <button type="button" onclick="guardarEdicionMovimiento(${Number(m.id)}, this)" class="btn-sheet bg-slate-900 text-white">Guardar cambios</button>
      </div>
    </div>`);
  inputDinero($('ed-mov-monto'));
  const tipo = $('ed-mov-tipo'), pagado = $('ed-mov-pagado');
  tipo.onchange = () => { pagado.disabled = tipo.value === 'gasto'; if (pagado.disabled) pagado.value = 'si'; };
  tipo.onchange();
}
async function guardarEdicionMovimiento(id, btn) {
  const m = resumen?.movimientos.find(x => x.id === id);
  const concepto = $('ed-mov-concepto').value.trim(), monto = soloDigitos($('ed-mov-monto').value), cliente = $('ed-mov-cliente').value.trim();
  const pagado = $('ed-mov-pagado').value === 'si';
  if (!concepto || !monto) return toast('Completá concepto y monto', 'error');
  if (!pagado && !cliente) return toast('Para fiar, escribí el cliente', 'error');
  // El formulario no muestra segundos: si la fecha no se tocó, no se envía
  const cambioFecha = !m || !fechaDe(m) || $('ed-mov-fecha').value !== fechaParaInput(fechaDe(m));
  btn.disabled = true;
  try {
    await api(`/movimientos/${id}`, { method: 'PATCH', body: {
      concepto, monto, tipo: $('ed-mov-tipo').value, metodo_pago: $('ed-mov-metodo').value, pagado, rubro: $('ed-mov-rubro').value,
      cantidad: Math.max(1, Math.round(Number($('ed-mov-cantidad').value)) || 1), cliente: cliente || null,
      notas: $('ed-mov-notas').value.trim() || null, fecha: cambioFecha ? fechaDeInput('ed-mov-fecha') : undefined
    } });
    cerrarSheet();
    toast('✅ Movimiento actualizado');
    cargarTodo();
  } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
}

/* ====================== GASTOS DEL MES Y DEL AÑO ====================== */
function renderGastosPeriodos() {
  const hoy = new Date();
  const gastos = ordenar((resumen?.movimientos || []).filter(m => m.tipo === 'gasto'));
  const delAnio = gastos.filter(m => fechaDe(m)?.getFullYear() === hoy.getFullYear());
  const delMes = delAnio.filter(m => fechaDe(m).getMonth() === hoy.getMonth());
  const bloque = (titulo, sub, lista, vacioTxt) => `
    <section class="bg-white rounded-3xl shadow-sm p-4">
      <div class="flex items-center justify-between gap-3 border-b border-slate-100 pb-3 mb-1">
        <div><h2 class="text-sm font-extrabold">${titulo}</h2><p class="text-[11px] text-slate-400 capitalize">${esc(sub)}</p></div>
        <span class="text-base font-black text-rose-600">${fmtOcult(lista.reduce((s, m) => s + Number(m.monto), 0))}</span>
      </div>
      ${lista.length ? `<div class="divide-y divide-slate-100">${lista.slice(0, 8).map(m => `
        <div class="py-2 flex items-center justify-between gap-3 text-xs">
          <div class="min-w-0"><p class="font-bold truncate">${esc(m.concepto)}</p><p class="text-[11px] text-slate-400">${fechaDe(m).toLocaleDateString('es-PY')}</p></div>
          <span class="font-extrabold text-rose-600 whitespace-nowrap">${fmtOcult(m.monto)}</span>
        </div>`).join('')}</div>` : `<p class="text-xs text-slate-400 py-2">${vacioTxt}</p>`}
    </section>`;
  $('gastos-periodos').innerHTML =
    bloque('Gastos mensuales', hoy.toLocaleDateString('es-PY', { month: 'long', year: 'numeric' }), delMes, 'Sin gastos este mes') +
    bloque('Gastos anuales', 'Año ' + hoy.getFullYear(), delAnio, 'Sin gastos este año');
}

/* ====================== EXPORTAR ====================== */
const hoyArchivo = () => fechaParaInput(new Date()).slice(0, 10);
function descargarCSV(nombre, filas) {
  const csv = '\uFEFF' + filas.map(f => f.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Abre una ventana lista para "Guardar como PDF". Devuelve false si el navegador la bloqueó.
function abrirImpresion(titulo, css, cuerpo) {
  const win = window.open('', '_blank');
  if (!win) { toast('Permití las ventanas emergentes para generar el PDF', 'error'); return false; }
  win.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(titulo)}</title>
    <style>* { -webkit-print-color-adjust: exact; print-color-adjust: exact; } ${css}
    .barra { position: fixed; bottom: 18px; right: 18px; display: flex; gap: 8px; }
    .barra button { padding: 10px 16px; border: 0; border-radius: 12px; font-weight: 800; background: #0f172a; color: #fff; cursor: pointer; }
    @media print { .barra { display: none; } }</style></head>
    <body>${cuerpo}<div class="barra"><button onclick="window.print()">Guardar como PDF / Imprimir</button><button onclick="window.close()">Cerrar</button></div></body></html>`);
  win.document.close();
  // Espera al logo y a las fotos antes de imprimir
  const imgs = [...win.document.images].map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }));
  Promise.race([Promise.all(imgs), new Promise(r => setTimeout(r, 2500))]).then(() => setTimeout(() => { if (!win.closed) { win.focus(); win.print(); } }, 150));
  return true;
}
// Exportan lo que se ve en pantalla, con los filtros aplicados
function exportarMovimientosExcel() {
  if (!movsVisibles.length) return toast('No hay movimientos para exportar', 'error');
  descargarCSV(`movimientos_${hoyArchivo()}.csv`, [
    ['Nº', 'Fecha', 'Tipo', 'Negocio', 'Concepto', 'Cantidad', 'Cliente', 'Método de pago', 'Estado', 'Monto (Gs.)', 'Detalle'],
    ...movsVisibles.map(m => [m.id, fechaLarga(fechaDe(m)), m.tipo === 'venta' ? 'Venta' : 'Gasto', infoRubro(m.rubro).nombre, m.concepto, m.cantidad, m.cliente,
      m.metodo_pago, m.tipo === 'venta' && !m.pagado ? 'Fiado' : 'Pagado', Math.round(m.tipo === 'gasto' ? -m.monto : m.monto), m.notas])
  ]);
  toast('✅ Movimientos exportados');
}
function exportarMovimientosPDF() {
  if (!movsVisibles.length) return toast('No hay movimientos para exportar', 'error');
  const t = calcular(movsVisibles);
  const tarjeta = (k, v, c) => `<div class="card"><small>${k}</small><strong style="color:${c}">${fmtGs(v)}</strong></div>`;
  abrirImpresion(`Movimientos - ${ajustes.negocio}`, `
    body { font-family: Arial, sans-serif; margin: 24px; color: #0f172a; } h1 { margin: 0 0 4px; font-size: 20px; }
    .sub { color: #64748b; font-size: 12px; margin-bottom: 16px; } .resumen { display: flex; gap: 12px; margin-bottom: 16px; }
    .card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; flex: 1; } .card small { display: block; color: #64748b; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; } th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 6px; text-align: left; vertical-align: top; }
    th { background: #0f172a; color: #fff; font-size: 11px; } .n { text-align: right; font-weight: 700; white-space: nowrap; } tr { break-inside: avoid; }`, `
    <h1>Movimientos — ${esc(ajustes.negocio)}</h1>
    <div class="sub">Emitido: ${esc(fechaLarga(new Date()))} · ${movsVisibles.length} registros</div>
    <div class="resumen">${tarjeta('Ventas cobradas', t.ingresos, '#047857')}${tarjeta('Gastos', t.egresos, '#be123c')}${tarjeta('Por cobrar', t.por_cobrar, '#b45309')}${tarjeta('Balance', t.utilidad, '#0f172a')}</div>
    <table><thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th>Cliente</th><th>Método</th><th>Estado</th><th class="n">Monto</th></tr></thead><tbody>
    ${movsVisibles.map(m => `<tr><td>${esc(fechaLarga(fechaDe(m)))}</td><td>${m.tipo === 'venta' ? 'Venta' : 'Gasto'}</td>
      <td><b>${esc(m.concepto)}</b>${m.notas ? `<br><small>${esc(m.notas)}</small>` : ''}</td><td>${esc(m.cliente || '-')}</td><td>${esc(m.metodo_pago)}</td>
      <td>${m.tipo === 'venta' && !m.pagado ? 'Fiado' : 'Pagado'}</td><td class="n" style="color:${m.tipo === 'venta' ? '#047857' : '#be123c'}">${m.tipo === 'venta' ? '+' : '−'} ${fmtGs(m.monto)}</td></tr>`).join('')}
    </tbody></table>`);
}

/* ====================== HELADERÍA: CARGA RÁPIDA ====================== */
const PRESETS_HELADERIA = [
  ['Cucurucho simple', 'Venta cucurucho simple', 8000, 'venta'],
  ['Cucurucho doble', 'Venta cucurucho doble', 12000, 'venta'],
  ['Vaso / Copa helada', 'Venta vaso de helado', 15000, 'venta'],
  ['Pote 1/2 kg', 'Venta pote de helado 1/2 kg', 35000, 'venta'],
  ['Pote 1 kg', 'Venta pote de helado 1 kg', 65000, 'venta'],
  ['Batido / Milkshake', 'Venta batido de helado', 18000, 'venta'],
  ['Insumos', 'Compra insumos heladería (cucuruchos, vasos, leche)', 120000, 'gasto']
];
function abrirHeladeria() {
  abrirSheet(`
    <h3 class="text-lg font-black">🍦 Heladería · carga rápida</h3>
    <p class="text-xs text-slate-500">Elegí un formato típico y ajustá el precio si hace falta.</p>
    <div class="flex flex-wrap gap-1.5 mt-3">${PRESETS_HELADERIA.map(([l, , monto, tipo], i) => `
      <button type="button" onclick="aplicarPresetHeladeria(${i})" class="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-slate-200 ${tipo === 'gasto' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-950'}">${tipo === 'gasto' ? '−' : '+'} ${l} (${fmtGs(monto)})</button>`).join('')}</div>
    <div class="mt-3 space-y-3">
      <div><label class="lbl">Concepto / sabor</label><input id="hl-concepto" type="text" placeholder="Ej: Pote 1 kg (chocolate, mburucuyá)" class="campo" /></div>
      <div class="grid grid-cols-2 gap-2">
        <div><label class="lbl">Monto (Gs.)</label><input id="hl-monto" type="text" inputmode="numeric" placeholder="0" class="campo font-bold" /></div>
        <div><label class="lbl">Tipo</label><select id="hl-tipo" class="campo">${opciones([['venta', 'Venta'], ['gasto', 'Gasto / insumos']], 'venta')}</select></div>
        <div><label class="lbl">Método de pago</label><select id="hl-metodo" class="campo">${opciones(METODOS.map(x => [x, x]), METODOS[0])}</select></div>
        <div><label class="lbl">Fecha y hora</label><input id="hl-fecha" type="datetime-local" value="${fechaParaInput(new Date())}" class="campo" /></div>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <button type="button" onclick="cerrarSheet()" class="btn-sheet bg-slate-100">Cancelar</button>
        <button type="button" onclick="guardarHeladeria(this)" class="btn-sheet bg-teal-600 text-white">Guardar</button>
      </div>
    </div>`);
  inputDinero($('hl-monto'));
}
function aplicarPresetHeladeria(i) {
  const [, concepto, monto, tipo] = PRESETS_HELADERIA[i];
  $('hl-concepto').value = concepto; $('hl-monto').value = monto.toLocaleString('es-PY'); $('hl-tipo').value = tipo;
}
async function guardarHeladeria(btn) {
  const concepto = $('hl-concepto').value.trim(), monto = soloDigitos($('hl-monto').value), tipo = $('hl-tipo').value;
  if (!concepto || !monto) return toast('Completá concepto y monto', 'error');
  btn.disabled = true;
  try {
    await api('/movimientos', { method: 'POST', body: { rubro: 'Productos', tipo, concepto, monto, metodo_pago: $('hl-metodo').value, pagado: true, fecha: fechaDeInput('hl-fecha') } });
    cerrarSheet();
    toast(tipo === 'gasto' ? '🍦 Gasto registrado' : '🍦 Venta registrada');
    cargarTodo();
  } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
}

/* ====================== COTIZACIÓN DE MONEDAS (MAXICAMBIOS) ====================== */
let monedasMC = [], fechaMC = '';
// Acepta "7.350", "7.350,50", "7,350.50", "7350.5" y "5,20"
function numeroMC(txt) {
  let s = String(txt || '').replace(/[^\d.,]/g, '');
  const i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (i < 0) return Number(s) || 0;
  const ambos = s.includes('.') && s.includes(',');
  const miles = !ambos && (s.length - i - 1 === 3 || s.split(s[i]).length > 2) && !/^0/.test(s);
  return Number(miles ? s.replace(/[.,]/g, '') : s.slice(0, i).replace(/[.,]/g, '') + '.' + s.slice(i + 1)) || 0;
}
async function abrirCotizacionMonedas(forzar = false) {
  abrirSheet(`
    <h3 class="text-lg font-black">💱 Cotización de monedas</h3>
    <p id="mc-fecha" class="text-xs text-slate-500">Consultando MaxiCambios…</p>
    <div id="mc-conversor" class="hidden grid grid-cols-2 gap-2 mt-3 bg-slate-50 p-3 rounded-2xl">
      <div><label class="lbl">Monto</label><input id="mc-monto" type="number" step="any" min="0" value="1" oninput="convertirMoneda()" class="campo bg-white" /></div>
      <div><label class="lbl">Moneda</label><select id="mc-moneda" onchange="convertirMoneda()" class="campo bg-white"></select></div>
      <div><label class="lbl">Operación</label><select id="mc-tipo" onchange="convertirMoneda()" class="campo bg-white"><option value="venta">Venta</option><option value="compra">Compra</option></select></div>
      <div><label class="lbl">En guaraníes</label><div id="mc-total" class="campo font-black bg-amber-50">Gs. 0</div></div>
    </div>
    <div id="mc-tabla" class="mt-3 max-h-[40vh] overflow-y-auto rounded-2xl border border-slate-200"><p class="p-6 text-center text-sm text-slate-500">Cargando…</p></div>
    <div class="grid grid-cols-3 gap-2 mt-3">
      <button type="button" onclick="abrirCotizacionMonedas(true)" class="btn-sheet bg-slate-100">↻ Actualizar</button>
      <button type="button" onclick="exportarCotizacionMonedas()" class="btn-sheet bg-teal-600 text-white">⬇ CSV</button>
      <button type="button" onclick="cerrarSheet()" class="btn-sheet bg-slate-900 text-white">Cerrar</button>
    </div>
    <p class="text-[11px] text-slate-400 mt-2">Fuente: <a href="https://www.maxicambios.com.py/" target="_blank" rel="noopener" class="underline">maxicambios.com.py</a></p>`);
  let d = null;
  try { d = await api('/cotizacion/maxicambios' + (forzar ? '?forzar=true' : '')); } catch (e) { /* se usa la última guardada */ }
  let respaldo = !!d?.es_respaldo;
  if (d?.monedas?.length) LS.set('mt_maxicambios_sync_v1', { actualizado: d.actualizado_maxicambios, monedas: d.monedas });
  else {
    const g = LS.get('mt_maxicambios_sync_v1', null);
    d = g ? { monedas: g.monedas, actualizado_maxicambios: g.actualizado } : null;
    respaldo = true;
  }
  if (!$('mc-tabla')) return; // se cerró o se abrió otra hoja mientras cargaba
  monedasMC = d?.monedas || [];
  fechaMC = d?.actualizado_maxicambios || '';
  if (!monedasMC.length) {
    $('mc-fecha').textContent = '';
    $('mc-tabla').innerHTML = '<p class="p-5 text-center text-xs text-rose-600">No se pudo leer la cotización. Probá de nuevo en un rato.</p>';
    return;
  }
  $('mc-fecha').textContent = `${respaldo ? 'Última cotización guardada' : 'Actualizado'}: ${fechaMC}`;
  $('mc-moneda').innerHTML = monedasMC.map((m, i) => `<option value="${i}">${esc(m.moneda)}</option>`).join('');
  $('mc-conversor').classList.remove('hidden');
  $('mc-tabla').innerHTML = `<table class="w-full text-left text-xs"><thead class="bg-slate-900 text-white sticky top-0"><tr><th class="py-2 px-3">Moneda</th><th class="py-2 px-3 text-right">Compra</th><th class="py-2 px-3 text-right">Venta</th></tr></thead>
    <tbody class="divide-y divide-slate-100">${monedasMC.map(m => `<tr><td class="py-2 px-3 font-bold">${esc(m.moneda)}</td><td class="py-2 px-3 text-right">${esc(m.compra || '-')}</td><td class="py-2 px-3 text-right font-black">${esc(m.venta || '-')}</td></tr>`).join('')}</tbody></table>`;
  convertirMoneda();
}
function convertirMoneda() {
  const m = monedasMC[Number($('mc-moneda').value)];
  const tasa = m ? numeroMC($('mc-tipo').value === 'compra' ? m.compra || m.venta : m.venta || m.compra) : 0;
  $('mc-total').textContent = fmtGs((Number($('mc-monto').value) || 0) * tasa);
}
function exportarCotizacionMonedas() {
  if (!monedasMC.length) return toast('No hay cotizaciones para exportar', 'error');
  descargarCSV(`cotizacion_maxicambios_${hoyArchivo()}.csv`, [['Actualizado', fechaMC], ['Moneda', 'Compra (Gs.)', 'Venta (Gs.)'], ...monedasMC.map(m => [m.moneda, m.compra, m.venta])]);
}

/* ====================== ARRANQUE ====================== */
document.addEventListener('DOMContentLoaded', () => {
  ['auth-nombre', 'auth-email', 'auth-pass'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); enviarAuth(); } }));
  $('admin-repetir-pass').addEventListener('keydown', e => { if (e.key === 'Enter') guardarAdminPassword(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('[id^="modal-"]').forEach(m => m.classList.add('hidden')); });
});
