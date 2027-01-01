# MiTreinta

Sistema de gestión financiera para PYMEs paraguayas: ventas, gastos, fiados, inventario, clientes, cotizaciones y tienda virtual.

> **Versión 3.0** — corrección general de errores y seguridad. El detalle está en [CHANGELOG.md](CHANGELOG.md).

## Arquitectura
| Parte | Qué es | Dónde |
|---|---|---|
| Backend | FastAPI + SQLAlchemy + SQLite (puerto 8000) | `backend/main.py` |
| Frontend | HTML + Tailwind + JS sin compilación | `frontend/` |
| Proxy | Nginx: sirve el frontend y pasa `/api/` al backend | `frontend/nginx.conf` |
| Datos | SQLite, fuera del repositorio | `data/mitreinta.db` |
| GitHub Pages | Copia de `frontend/` | `docs/` |

Scripts del frontend (`frontend/js/`):
- `config.js`: dirección de la API según dónde se abra la app.
- `app.js`: sesión, llamadas a la API, inicio, movimientos, clientes, cotizaciones y reportes.
- `inventario.js`: fotos, edición de productos y catálogo PDF.
- `extras.js`: ingreso, usuarios, edición de movimientos, exportaciones, heladería y cotización de monedas.
- `i18n.js`: idiomas.

**Qué se guarda en cada lugar:** movimientos, productos y usuarios están en el servidor. Las fotos, los datos de contacto de clientes, proveedores, cotizaciones y ajustes se guardan en el navegador de cada dispositivo.

## Ejecutar en una computadora
```bash
docker compose up -d --build
```
- App: http://localhost:5050
- Documentación de la API: http://localhost:8000/docs

## Actualizar en OCI
1. Respaldar los datos:
```bash
cp -a data "data-respaldo-$(date +%F)"
```
2. Traer los cambios:
```bash
git pull
```
3. Reconstruir y reiniciar:
```bash
docker compose up -d --build --force-recreate
```
4. Comprobar que responde `{"ok":true}`:
```bash
curl http://localhost:5050/api/salud
```

Al actualizar desde la versión 2:
- La base de datos se adapta sola al arrancar; no se pierden datos.
- Todos los usuarios tienen que **iniciar sesión de nuevo** una vez.
- Si el administrador conserva la contraseña de fábrica, **hay que cambiarla**: estuvo publicada en este repositorio. La app lo avisa en Inicio.
- Los links de la tienda compartidos antes ya no sirven: hay que copiar el nuevo desde *Tienda virtual*.

## Configuración (opcional)
Copiá `.env.example` como `.env`:

| Variable | Para qué |
|---|---|
| `SECRET_KEY` | Firma de las sesiones. Vacía: se genera una y queda en `data/secret_key`. |
| `ADMIN_EMAIL` | Correo del administrador principal. |
| `ADMIN_PASSWORD` | Contraseña inicial, solo si la base no tiene administradores. Vacía: se genera una y aparece en `docker compose logs backend`. |

## GitHub Pages
Página: https://pnarvaez-code.github.io/MiTreinta/

Pages publica la carpeta `/docs` de la rama `main`. No ejecuta Python, así que la app usa el servidor público `https://treinta.duckdns.org/api`; `config.js` lo elige solo cuando el dominio termina en `github.io`. Por eso **el servidor de OCI tiene que estar encendido y actualizado a la misma versión**.

Después de cambiar algo en `frontend/`, actualizá la copia:
```bash
./scripts/publicar-docs.sh
```

## API
Todas las rutas piden `Authorization: Bearer <token>`, salvo las marcadas como públicas. Cada cuenta ve y modifica solo sus propios datos.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/salud` | Estado del servidor (pública) |
| POST | `/api/auth/register`, `/api/auth/login` | Crear cuenta / iniciar sesión (públicas) |
| GET | `/api/auth/me` | Usuario actual |
| GET | `/api/resumen` | Totales y movimientos |
| POST | `/api/movimientos` | Crear venta o gasto |
| PATCH / DELETE | `/api/movimientos/{id}` | Editar / borrar (ajusta el stock) |
| PATCH | `/api/movimientos/{id}/saldar` | Cobrar un fiado |
| GET / POST | `/api/productos` | Listar / crear |
| PATCH / DELETE | `/api/productos/{id}` | Editar / borrar |
| GET | `/api/tienda-codigo` | Código del link de la tienda |
| GET | `/api/tienda/{codigo}` | Catálogo para clientes, sin costos (pública) |
| GET | `/api/ruc/consultar?q=` | Validar RUC y buscar el nombre (pública) |
| GET | `/api/cotizacion/maxicambios` | Cotización de monedas (pública) |
| * | `/api/admin/...` | Usuarios, solo administradores |

## Pruebas
```bash
pip install -r backend/requirements.txt pytest httpx
```
```bash
python -m pytest backend/tests
```
