# MiTreinta

Sistema de gestion financiera para PYMEs paraguayas (ingresos, gastos, inventario y catalogo).

## Arquitectura
- **Backend:** FastAPI + SQLAlchemy + SQLite (backend/main.py, puerto 8000).
- **Frontend:** HTML + TailwindCSS + JS vanilla (frontend/index.html, SPA sin build).
- **Proxy:** Nginx (frontend/nginx.conf) sirve estaticos y hace proxy /api/* al backend.
- **Base de datos:** SQLite (data/mitreinta.db, excluida del repo por .gitignore).

## Endpoints principales
| Metodo | Ruta | Descripcion |
|---|---|---|
| POST | /api/auth/login | Inicio de sesion (devuelve token) |
| GET | /api/resumen | Balance, totales y ultimos movimientos |
| GET/POST | /api/productos | Listar / crear productos |
| POST | /api/movimientos | Crear movimiento (gasto / ingreso / venta) |
| PATCH | /api/movimientos/{id} | Editar movimiento |
| DELETE | /api/movimientos/{id} | Eliminar movimiento |

## Como ejecutar localmente
```bash
docker compose up -d
```
- Frontend: http://localhost:5050
- Documentacion API: http://localhost:8000/docs

## GitHub Pages
El frontend estatico se publica en GitHub Pages desde la carpeta /docs.

> **Nota:** GitHub Pages no ejecuta Python. Para que el frontend funcione en Pages, la variable API debe apuntar al backend publico (por ejemplo https://treinta.duckdns.org/api). Si apunta a /api relativo, las peticiones fallaran en Pages.
