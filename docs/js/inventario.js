/* Inventario: fotos, edición, detalle y catálogo PDF. */

/* ====================== FOTOS ====================== */
// Las fotos se guardan en este dispositivo, separadas por cuenta.
const Fotos = {
  clave: '', mapa: {},
  leer() {
    const k = LS.clave('mt_prod_imgs');
    if (k !== this.clave) {
      const m = LS.get('mt_prod_imgs', {});
      this.clave = k;
      this.mapa = m && typeof m === 'object' && !Array.isArray(m) ? m : {};
    }
    return this.mapa;
  },
  nombre: (p) => 'nom:' + String(p?.nombre || '').trim().toLowerCase(), // formato de versiones anteriores
  de(p) { const m = this.leer(); return m['id:' + p.id] || m[this.nombre(p)] || ''; },
  escribir(mapa) {
    if (!guardarLocal('mt_prod_imgs', mapa)) return false;
    this.mapa = mapa;
    return true;
  },
  guardar(id, dataUrl) { return this.escribir({ ...this.leer(), ['id:' + id]: dataUrl }); },
  borrar(p) {
    const m = { ...this.leer() };
    delete m['id:' + p.id];
    if (p.nombre) delete m[this.nombre(p)];
    return this.escribir(m);
  }
};

function comprimirImagen(file, maxDim = 600, calidad = 0.75) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; // los PNG transparentes quedarían negros en JPEG
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', calidad));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')); };
    img.src = url;
  });
}
// Abre el selector de archivos y entrega la imagen ya comprimida
function elegirImagen(alListo) {
  const picker = $('input-cambiar-img-prod');
  picker.value = '';
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    try { alListo(await comprimirImagen(file)); } catch (e) { toast(e.message, 'error'); }
  };
  picker.click();
}

const buscarProducto = (id) => productosCache.find(p => String(p.id) === String(id));
const miniaturaProducto = (p, info) => {
  const foto = Fotos.de(p);
  return foto
    ? `<img src="${esc(foto)}" alt="" class="w-11 h-11 shrink-0 rounded-2xl object-cover border border-slate-200" />`
    : `<div class="w-11 h-11 shrink-0 rounded-2xl ${info.bg} grid place-items-center text-lg">${info.emoji}</div>`;
};

/* ---------- Foto en "Crear producto" ---------- */
let fotoNueva = '';
function limpiarImagenProductoForm() {
  fotoNueva = '';
  $('prod-imagen').value = '';
  $('prod-img-preview-box').classList.add('hidden');
  $('prod-img-preview').removeAttribute('src');
  $('prod-img-nombre-archivo').textContent = '';
}
async function previsualizarImagenProducto(inp) {
  const file = inp.files[0];
  if (!file) return limpiarImagenProductoForm();
  try {
    fotoNueva = await comprimirImagen(file);
    $('prod-img-preview').src = fotoNueva;
    $('prod-img-nombre-archivo').textContent = file.name;
    $('prod-img-preview-box').classList.remove('hidden');
  } catch (e) { limpiarImagenProductoForm(); toast(e.message, 'error'); }
}

/* ---------- Catálogo visual ---------- */
function renderCatalogo() {
  const n = productosCache.length;
  $('catalogo-prod-contador').textContent = n ? `${n} ${n === 1 ? 'ítem' : 'ítems'}` : '';
  $('catalogo-productos-grid').innerHTML = n ? productosCache.map(p => {
    const foto = Fotos.de(p);
    return `<div class="border border-slate-200/80 rounded-2xl p-2 bg-white flex flex-col justify-between gap-2">
      <div class="cursor-pointer" onclick="abrirDetalleProducto(${Number(p.id)})">
        ${foto ? `<img src="${esc(foto)}" alt="${esc(p.nombre)}" class="w-full h-28 object-contain p-1 rounded-xl bg-slate-50" />`
    : '<div class="w-full h-28 rounded-xl bg-slate-100 flex flex-col items-center justify-center text-slate-400 text-xs font-semibold gap-1"><span>📷</span><span>Sin foto</span></div>'}
        <p class="font-extrabold text-xs text-slate-900 mt-2 line-clamp-2">${esc(p.nombre)}</p>
        <p class="text-xs font-bold text-amber-700 mt-0.5">${fmtGs(p.precio_venta)}</p>
        <p class="text-[11px] text-slate-500">Stock: ${Number(p.stock) || 0}</p>
      </div>
      <button type="button" onclick="cambiarImagenProductoExistente(${Number(p.id)})" class="w-full py-1.5 px-2 rounded-xl bg-slate-100 hover:bg-amber-100 text-slate-800 text-[11px] font-bold transition">${foto ? 'Cambiar foto' : 'Subir foto'}</button>
    </div>`;
  }).join('') : '<div class="col-span-full text-xs text-slate-400 py-2">Aún no tenés productos en tu catálogo. Creá uno arriba para verlo aquí.</div>';
}
function cambiarImagenProductoExistente(id, despues) {
  elegirImagen(foto => {
    if (!Fotos.guardar(id, foto)) return;
    renderProductos();
    toast('✅ Foto actualizada');
    if (despues) despues();
  });
}

/* ====================== DETALLE ====================== */
function cerrarModalDetalleProducto() { $('modal-detalle-producto').classList.add('hidden'); }
function abrirDetalleProducto(id) {
  const p = buscarProducto(id);
  if (!p) return toast('Ese producto ya no existe', 'error');
  const venta = Number(p.precio_venta) || 0, costo = Number(p.precio_costo) || 0, stock = Number(p.stock) || 0, foto = Fotos.de(p);
  $('det-prod-titulo').textContent = p.nombre;
  $('det-prod-img-wrap').innerHTML = foto
    ? `<img src="${esc(foto)}" alt="${esc(p.nombre)}" class="max-w-full max-h-full object-contain rounded-xl" />`
    : '<div class="flex flex-col items-center justify-center text-slate-400 gap-1"><span class="text-3xl">📦</span><span class="text-xs font-semibold">Sin imagen cargada</span></div>';
  $('det-prod-venta').textContent = fmtGs(venta);
  $('det-prod-costo').textContent = fmtGs(costo);
  $('det-prod-stock').textContent = stock <= 0 ? 'Agotado' : `${stock} u.`;
  $('det-prod-rubro').textContent = infoRubro(p.rubro).nombre;
  $('det-prod-margen').classList.toggle('hidden', !(venta && costo));
  if (venta && costo) $('det-prod-margen').textContent = `Margen estimado: ${fmtGs(venta - costo)} (${Math.round((venta - costo) / venta * 100)}%)`;
  $('det-prod-btn-editar').onclick = () => { cerrarModalDetalleProducto(); editarProductoItem(p.id); };
  $('det-prod-btn-foto').onclick = () => cambiarImagenProductoExistente(p.id, () => abrirDetalleProducto(p.id));
  $('det-prod-btn-borrar').onclick = () => { cerrarModalDetalleProducto(); borrarProductoItem(p.id); };
  $('modal-detalle-producto').classList.remove('hidden');
}

/* ====================== EDICIÓN ====================== */
let fotoEdicion = null; // null = sin cambios · '' = quitar · dataURL = nueva
function mostrarFotoEdicion(src) {
  $('edit-prod-img-box').classList.toggle('hidden', !src);
  if (src) $('edit-prod-img-prev').src = src; else $('edit-prod-img-prev').removeAttribute('src');
}
async function previsualizarImagenEditarProducto(inp) {
  const file = inp.files[0];
  if (!file) return;
  try { fotoEdicion = await comprimirImagen(file); mostrarFotoEdicion(fotoEdicion); } catch (e) { toast(e.message, 'error'); }
}
function quitarImagenEditarProducto() { fotoEdicion = ''; $('edit-prod-imagen').value = ''; mostrarFotoEdicion(''); }
function cerrarModalEditarProducto() { $('modal-editar-producto').classList.add('hidden'); }
function editarProductoItem(id) {
  const p = buscarProducto(id);
  if (!p) return toast('Ese producto ya no existe', 'error');
  const miles = (n) => Math.round(Number(n) || 0).toLocaleString('es-PY');
  $('edit-prod-id').value = p.id;
  const sel = $('edit-prod-rubro');
  if (p.rubro && ![...sel.options].some(o => o.value === p.rubro)) sel.add(new Option(p.rubro, p.rubro));
  sel.value = p.rubro || 'Productos';
  $('edit-prod-nombre').value = p.nombre;
  $('edit-prod-venta').value = miles(p.precio_venta);
  $('edit-prod-costo').value = miles(p.precio_costo);
  $('edit-prod-stock').value = Number(p.stock) || 0;
  $('edit-prod-imagen').value = '';
  fotoEdicion = null;
  mostrarFotoEdicion(Fotos.de(p));
  $('modal-editar-producto').classList.remove('hidden');
}
async function guardarEdicionProducto() {
  const p = buscarProducto($('edit-prod-id').value);
  if (!p) { cerrarModalEditarProducto(); return toast('Ese producto ya no existe', 'error'); }
  const nombre = $('edit-prod-nombre').value.trim(), precio_venta = soloDigitos($('edit-prod-venta').value);
  if (!nombre || !precio_venta) return toast('Completá nombre y precio de venta', 'error');
  const btn = $('btn-guardar-edit-prod');
  btn.disabled = true;
  try {
    await api(`/productos/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: {
      rubro: $('edit-prod-rubro').value, nombre, precio_venta,
      precio_costo: soloDigitos($('edit-prod-costo').value),
      stock: Math.round(Number($('edit-prod-stock').value)) || 0
    } });
    // La foto vieja podía estar guardada por nombre: se pasa al id para no perderla al renombrar
    const foto = fotoEdicion === null ? Fotos.de(p) : fotoEdicion;
    const fotoOk = foto ? Fotos.guardar(p.id, foto) : fotoEdicion === '' ? Fotos.borrar(p) : true;
    cerrarModalEditarProducto();
    if (fotoOk) toast('✅ Producto actualizado');
    renderProductos(); // la foto no viene del servidor: se refresca aunque los datos no cambien
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
  cargarTodo();
}

/* ====================== CATÁLOGO PDF ====================== */
let borradorCatalogo = [];
function cerrarModalPrepararCatalogoPDF() { $('modal-preparar-catalogo-pdf').classList.add('hidden'); }
function exportarCatalogoClientesPDF() {
  if (!productosCache.length) return toast('No hay productos para armar el catálogo', 'error');
  borradorCatalogo = productosCache.map(p => ({
    id: p.id, nombre: p.nombre, rubro: p.rubro || 'Productos', precio_venta: Number(p.precio_venta) || 0,
    disponibilidad: Number(p.stock) > 0 ? 'Disponible' : 'Consultar', foto: Fotos.de(p), incluido: true
  }));
  renderBorradorCatalogo();
  $('modal-preparar-catalogo-pdf').classList.remove('hidden');
}
function renderBorradorCatalogo() {
  const sel = borradorCatalogo.filter(x => x.incluido).length;
  $('cat-pdf-resumen-sel').textContent = `${sel} de ${borradorCatalogo.length} seleccionados`;
  const campo = (i, k, lbl, tipo = 'text') => `<div><label class="text-[10px] font-bold text-slate-400 uppercase">${lbl}</label>
    <input type="${tipo}" value="${esc(borradorCatalogo[i][k])}" oninput="borradorCatalogo[${i}].${k}=this.value" class="campo !py-1.5 !px-2.5 text-xs font-bold" /></div>`;
  $('cat-pdf-lista-items').innerHTML = borradorCatalogo.length ? borradorCatalogo.map((it, i) => `
    <div class="border ${it.incluido ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 opacity-60'} rounded-2xl p-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5">
      <div class="flex items-center gap-2.5 flex-1 min-w-0">
        <input type="checkbox" ${it.incluido ? 'checked' : ''} onchange="borradorCatalogo[${i}].incluido=this.checked;renderBorradorCatalogo()" class="w-4 h-4 accent-slate-900 shrink-0 cursor-pointer" />
        ${it.foto ? `<img src="${esc(it.foto)}" alt="" class="w-12 h-12 rounded-xl object-contain bg-slate-50 border border-slate-200 p-0.5 shrink-0" />`
    : '<div class="w-12 h-12 rounded-xl bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-center text-[10px] font-bold text-slate-400 shrink-0">Sin foto</div>'}
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 flex-1 min-w-0">
          ${campo(i, 'nombre', 'Nombre')}${campo(i, 'precio_venta', 'Precio (Gs.)', 'number')}${campo(i, 'rubro', 'Rubro')}${campo(i, 'disponibilidad', 'Disponibilidad')}
        </div>
      </div>
      <div class="flex sm:flex-col gap-1.5 justify-end shrink-0">
        <button type="button" onclick="cambiarFotoBorradorCatalogo(${i})" class="px-2.5 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 text-[11px] font-bold">Foto</button>
        <button type="button" onclick="borradorCatalogo.splice(${i},1);renderBorradorCatalogo()" class="px-2.5 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 text-[11px] font-bold">Quitar</button>
      </div>
    </div>`).join('') : '<div class="text-xs text-slate-400 py-6 text-center">No quedan productos en el catálogo.</div>';
}
function seleccionarTodosCatalogoPDF(estado) { borradorCatalogo.forEach(x => { x.incluido = estado; }); renderBorradorCatalogo(); }
function cambiarFotoBorradorCatalogo(i) {
  const it = borradorCatalogo[i];
  elegirImagen(foto => {
    it.foto = foto; // sirve para este PDF aunque no entre en el almacenamiento
    if (Fotos.guardar(it.id, foto)) renderProductos();
    renderBorradorCatalogo();
  });
}
function confirmarYGenerarCatalogoPDF() {
  const items = borradorCatalogo.filter(x => x.incluido);
  if (!items.length) return toast('Seleccioná al menos un producto', 'error');
  const titulo = $('cat-pdf-titulo').value.trim() || 'Catálogo de Productos';
  const sub = $('cat-pdf-subtitulo').value.trim();
  const tarjetas = items.map(p => {
    const disp = String(p.disponibilidad || '').trim() || 'Disponible';
    return `<article class="prod-card">
      <div class="img-box">${p.foto ? `<img src="${esc(p.foto)}" alt="" class="prod-img" />` : '<div class="prod-img-placeholder">Sin imagen</div>'}</div>
      <div class="prod-body"><span class="prod-rubro">${esc(p.rubro)}</span><h2 class="prod-nombre">${esc(p.nombre)}</h2>
        <div class="prod-footer"><span class="prod-precio">${fmtGs(p.precio_venta)}</span>
        <span class="prod-disp ${/consultar|agotado|sin stock/i.test(disp) ? 'badge-consultar' : 'badge-stock'}">${esc(disp)}</span></div></div>
    </article>`;
  }).join('');
  const ok = abrirImpresion(`${titulo} - ${ajustes.negocio}`, CSS_CATALOGO, `
    <header class="doc-header">
      <div class="header-left"><img src="${esc(new URL('logo-mini.jpg', location.href).href)}" alt="" class="brand-logo" />
        <div><div class="brand-tag">${esc(ajustes.negocio)}</div><h1 class="doc-title">${esc(titulo)}</h1><p class="doc-sub">${esc(sub)}</p></div></div>
      <div class="doc-meta"><strong>${items.length} ${items.length === 1 ? 'producto' : 'productos'}</strong>
        <span>Emitido: ${esc(new Date().toLocaleDateString('es-PY', { year: 'numeric', month: 'long', day: '2-digit' }))}</span></div>
    </header>
    <main class="grid">${tarjetas}</main>
    <footer class="doc-footer"><span>${esc(ajustes.negocio)}</span><span>Precios y disponibilidad sujetos a stock</span></footer>`);
  if (ok) cerrarModalPrepararCatalogoPDF();
}
const CSS_CATALOGO = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #0f172a;
    background: #ffffff;
    padding: 28px;
    line-height: 1.4;
  }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 14px;
    margin-bottom: 22px;
    gap: 16px;
  }
  .header-left {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand-logo {
    width: 54px;
    height: 54px;
    object-fit: contain;
    border-radius: 12px;
    border: 1px solid #e2e8f0;
    background: #ffffff;
    padding: 4px;
    flex-shrink: 0;
  }
  .brand-tag {
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #b45309;
    margin-bottom: 4px;
  }
  .doc-title {
    font-size: 24px;
    font-weight: 900;
    color: #0f172a;
    letter-spacing: -0.02em;
  }
  .doc-sub {
    font-size: 12px;
    color: #475569;
    margin-top: 2px;
  }
  .doc-meta {
    text-align: right;
    font-size: 12px;
    color: #334155;
  }
  .doc-meta strong {
    display: block;
    font-size: 13px;
    color: #0f172a;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }
  .prod-card {
    border: 1px solid #e2e8f0;
    border-radius: 16px;
    overflow: hidden;
    background: #ffffff;
    display: flex;
    flex-direction: column;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .img-box {
    width: 100%;
    height: 165px;
    background: #f8fafc;
    border-bottom: 1px solid #f1f5f9;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 10px;
  }
  .prod-img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: 10px;
  }
  .prod-img-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #94a3b8;
    font-size: 12px;
    font-weight: 700;
    border: 1px dashed #cbd5e1;
    border-radius: 10px;
  }
  .prod-body {
    padding: 12px 14px 14px;
    display: flex;
    flex-direction: column;
    flex: 1;
    justify-content: space-between;
    gap: 8px;
  }
  .prod-rubro {
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #64748b;
  }
  .prod-nombre {
    font-size: 14px;
    font-weight: 800;
    color: #0f172a;
    margin-top: 2px;
  }
  .prod-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid #f1f5f9;
  }
  .prod-precio {
    font-size: 14px;
    font-weight: 900;
    color: #0f172a;
  }
  .prod-disp {
    font-size: 10px;
    font-weight: 700;
    padding: 3px 8px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .badge-stock {
    background: #ecfdf5;
    color: #047857;
  }
  .badge-consultar {
    background: #fef3c7;
    color: #92400e;
  }
  .doc-footer {
    margin-top: 24px;
    padding-top: 12px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: #64748b;
  }
    @media print {
    body { padding: 12px; }
    .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  }
  @media (max-width: 720px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .doc-header { flex-direction: column; align-items: flex-start; }
    .doc-meta { text-align: left; }
  }
`;

/* ====================== ARRANQUE ====================== */
document.addEventListener('DOMContentLoaded', () => {
  inputDinero($('edit-prod-venta'));
  inputDinero($('edit-prod-costo'));
  $('lista-productos').addEventListener('click', e => {
    const li = e.target.closest('li[data-prod]');
    if (li && !e.target.closest('button')) abrirDetalleProducto(li.dataset.prod);
  });
});
