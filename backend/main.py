import os, hashlib, hmac, base64, json
from datetime import datetime, timezone
from typing import Optional
from fastapi import Request, FastAPI, Depends, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import create_engine, Column, Integer, String, Float, Boolean, DateTime
from sqlalchemy.orm import sessionmaker, declarative_base, Session

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:////app/data/mitreinta.db")
SECRET_KEY = os.getenv("SECRET_KEY", "mitreinta_clave_secreta_2026")

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

class Usuario(Base):
    __tablename__ = "usuarios"
    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    password_hash = Column(String, nullable=False)
    rol = Column(String, default="usuario")
    creado_en = Column(DateTime, default=lambda: datetime.now(timezone.utc))

class Producto(Base):
    __tablename__ = "productos"
    usuario_email = Column(String, nullable=True)
    user_id = Column(Integer, nullable=True)
    id = Column(Integer, primary_key=True, index=True)
    rubro = Column(String, default="Productos")
    nombre = Column(String, nullable=False)
    precio_venta = Column(Float, nullable=False)
    precio_costo = Column(Float, default=0)
    stock = Column(Integer, default=0)

class Movimiento(Base):
    __tablename__ = "movimientos"
    usuario_email = Column(String, nullable=True)
    user_id = Column(Integer, nullable=True)
    id = Column(Integer, primary_key=True, index=True)
    rubro = Column(String, default="Productos")
    tipo = Column(String, nullable=False)
    concepto = Column(String, nullable=False)
    monto = Column(Float, nullable=False)
    metodo_pago = Column(String, default="Efectivo")
    pagado = Column(Boolean, default=True)
    cliente = Column(String, nullable=True)
    producto_id = Column(Integer, nullable=True)
    cantidad = Column(Integer, default=1)
    fecha = Column(DateTime, default=lambda: datetime.now(timezone.utc))

Base.metadata.create_all(bind=engine)

try:
    from sqlalchemy import text as _sql_text
    with engine.begin() as _c_idx:
        _c_idx.execute(_sql_text("CREATE INDEX IF NOT EXISTS idx_mov_usuario_email ON movimientos(usuario_email)"))
        _c_idx.execute(_sql_text("CREATE INDEX IF NOT EXISTS idx_mov_user_id ON movimientos(user_id)"))
        _c_idx.execute(_sql_text("CREATE INDEX IF NOT EXISTS idx_prod_usuario_email ON productos(usuario_email)"))
        _c_idx.execute(_sql_text("CREATE INDEX IF NOT EXISTS idx_prod_user_id ON productos(user_id)"))
except Exception:
    pass


try:
    from sqlalchemy import text
    with engine.begin() as _conn:
        for _tbl in ("movimientos", "productos"):
            _cols = [r[1] for r in _conn.execute(text(f"PRAGMA table_info({_tbl})")).fetchall()]
            if "usuario_email" not in _cols:
                _conn.execute(text(f"ALTER TABLE {_tbl} ADD COLUMN usuario_email VARCHAR"))
            if "user_id" not in _cols:
                _conn.execute(text(f"ALTER TABLE {_tbl} ADD COLUMN user_id INTEGER"))
except Exception:
    pass



def hash_password(password: str) -> str:
    salt = os.urandom(16).hex()
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100000).hex()
    return f"{salt}${dk}"

def verify_password(password: str, stored: str) -> bool:
    try:
        salt, dk = stored.split("$")
        calc = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 100000).hex()
        return hmac.compare_digest(calc, dk)
    except Exception:
        return False

def crear_token(user: Usuario) -> str:
    payload = json.dumps({"id": user.id, "email": user.email, "nombre": user.nombre, "rol": user.rol}).encode()
    b64 = base64.urlsafe_b64encode(payload).decode()
    sig = hmac.new(SECRET_KEY.encode(), b64.encode(), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"

def leer_token(token: str) -> Optional[dict]:
    try:
        b64, sig = token.split(".")
        expected = hmac.new(SECRET_KEY.encode(), b64.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        return json.loads(base64.urlsafe_b64decode(b64.encode()).decode())
    except Exception:
        return None


def _resolver_usuario_peticion(request=None, authorization: Optional[str] = None, db=None):
    u_id = None
    u_email = None
    u_rol = None
    if authorization and authorization.startswith("Bearer "):
        info = leer_token(authorization.split(" ", 1)[1])
        if isinstance(info, dict):
            u_id = info.get("id") or info.get("user_id") or info.get("sub")
            u_email = (info.get("email") or info.get("correo") or info.get("username") or "").strip().lower() or None
            u_rol = (info.get("rol") or info.get("role") or "").strip().lower() or None
    if request is not None:
        hdr_email = (request.headers.get("x-user-email") or request.headers.get("x-usuario-email") or "").strip().lower()
        hdr_id = (request.headers.get("x-user-id") or request.headers.get("x-usuario-id") or "").strip()
        if hdr_email:
            u_email = hdr_email
        if hdr_id and not u_id:
            u_id = hdr_id
    if not u_email and u_id is not None and db is not None and "Usuario" in globals():
        try:
            u_obj = db.query(Usuario).filter(Usuario.id == int(u_id)).first()
            if u_obj and getattr(u_obj, "email", None):
                u_email = str(u_obj.email).strip().lower()
                if not u_rol and getattr(u_obj, "rol", None):
                    u_rol = str(u_obj.rol).strip().lower()
        except Exception:
            pass
    return u_id, u_email, u_rol

def _filtrar_query_por_usuario(query, model, u_id, u_email):
    # Si hay email definido, filtrar estrictamente por ese usuario (sin devolver registros de otros correos ni registros sin dueño cuando hay usuario autenticado)
    if u_email and hasattr(model, "usuario_email"):
        return query.filter(model.usuario_email == u_email)
    if u_id is not None and str(u_id).isdigit() and hasattr(model, "user_id"):
        return query.filter(model.user_id == int(u_id))
    return query.filter(False)

def seed_admin():
    db = SessionLocal()
    try:
        admin = db.query(Usuario).filter(Usuario.email == "miki@miki.com").first()
        if not admin:
            db.add(Usuario(
                nombre="Admin",
                email="miki@miki.com",
                password_hash=hash_password("federico"),
                rol="admin"
            ))
            db.commit()
    finally:
        db.close()

seed_admin()

app = FastAPI(title="MiTreinta API")

def _usuario_filtro(request=None, current_user=None):
    u_id = None
    u_email = None
    if isinstance(current_user, dict):
        u_id = current_user.get("id") or current_user.get("user_id")
        u_email = (current_user.get("email") or current_user.get("correo") or "").strip().lower() or None
    elif current_user is not None:
        u_id = getattr(current_user, "id", None) or getattr(current_user, "user_id", None)
        u_email = (getattr(current_user, "email", None) or getattr(current_user, "correo", None) or "").strip().lower() or None
    if request is not None:
        hdr_email = (request.headers.get("x-user-email") or request.headers.get("x-usuario-email") or "").strip().lower()
        hdr_id = request.headers.get("x-user-id") or request.headers.get("x-usuario-id")
        if hdr_email and not u_email:
            u_email = hdr_email
        if hdr_id and not u_id:
            u_id = hdr_id
    return u_id, u_email
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

class RegisterIn(BaseModel):
    nombre: str
    email: str
    password: str

class LoginIn(BaseModel):
    email: str
    password: str

class ProductoIn(BaseModel):
    rubro: str = "Productos"
    nombre: str
    precio_venta: float
    precio_costo: float = 0
    stock: int = 0

class MovimientoIn(BaseModel):
    rubro: str = "Productos"
    tipo: str
    concepto: str
    monto: float
    metodo_pago: str = "Efectivo"
    pagado: bool = True
    cliente: Optional[str] = None
    producto_id: Optional[int] = None
    cantidad: int = 1

@app.post("/api/auth/register")
def register(data: RegisterIn, db: Session = Depends(get_db)):
    email = data.email.strip().lower()
    if not email or not data.password or not data.nombre.strip():
        raise HTTPException(status_code=400, detail="Completa nombre, correo y contraseña")
    if db.query(Usuario).filter(Usuario.email == email).first():
        raise HTTPException(status_code=400, detail="Ese correo ya está registrado")
    u = Usuario(nombre=data.nombre.strip(), email=email, password_hash=hash_password(data.password), rol="usuario")
    db.add(u)
    db.commit()
    db.refresh(u)
    return {"token": crear_token(u), "usuario": {"id": u.id, "nombre": u.nombre, "email": u.email, "rol": u.rol}}

@app.post("/api/auth/login")
def login(data: LoginIn, db: Session = Depends(get_db)):
    email = data.email.strip().lower()
    u = db.query(Usuario).filter(Usuario.email == email).first()
    if not u or not verify_password(data.password, u.password_hash):
        raise HTTPException(status_code=401, detail="Correo o contraseña incorrectos")
    return {"token": crear_token(u), "usuario": {"id": u.id, "nombre": u.nombre, "email": u.email, "rol": u.rol}}

@app.get("/api/auth/me")
def me(authorization: Optional[str] = Header(default=None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="No autenticado")
    info = leer_token(authorization.split(" ", 1)[1])
    if not info:
        raise HTTPException(status_code=401, detail="Token inválido")
    return info

@app.get("/api/resumen")
def obtener_resumen(request: Request, authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    u_id, u_email, _ = _resolver_usuario_peticion(request, authorization, db)
    movs = _filtrar_query_por_usuario(db.query(Movimiento), Movimiento, u_id, u_email).order_by(Movimiento.id.desc()).all()
    ingresos = sum(m.monto for m in movs if m.tipo == "venta" and m.pagado)
    egresos = sum(m.monto for m in movs if m.tipo == "gasto")
    por_cobrar = sum(m.monto for m in movs if m.tipo == "venta" and not m.pagado)
    por_rubro = {}
    for m in movs:
        r = por_rubro.setdefault(m.rubro, {"ingresos": 0, "egresos": 0, "utilidad": 0})
        if m.tipo == "venta" and m.pagado:
            r["ingresos"] += m.monto
        elif m.tipo == "gasto":
            r["egresos"] += m.monto
        r["utilidad"] = r["ingresos"] - r["egresos"]
    return {
        "utilidad": ingresos - egresos,
        "ingresos": ingresos,
        "egresos": egresos,
        "por_cobrar": por_cobrar,
        "por_rubro": por_rubro,
        "movimientos": [
            {
                "id": m.id, "rubro": m.rubro, "tipo": m.tipo, "concepto": m.concepto,
                "monto": m.monto, "metodo_pago": m.metodo_pago, "pagado": m.pagado,
                "cliente": m.cliente, "producto_id": m.producto_id, "cantidad": m.cantidad,
                "fecha": m.fecha.isoformat() if m.fecha else None
            } for m in movs
        ]
    }

@app.post("/api/movimientos")
def crear_movimiento(data: MovimientoIn, request: Request, authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    u_id, u_email, _ = _resolver_usuario_peticion(request, authorization, db)
    m = Movimiento(**data.model_dump())
    if u_email:
        m.usuario_email = u_email
    if u_id is not None and str(u_id).isdigit():
        m.user_id = int(u_id)
    db.add(m)
    if data.producto_id:
        p = db.query(Producto).filter(Producto.id == data.producto_id).first()
        if p:
            if data.tipo == "venta":
                p.stock = max(0, (p.stock or 0) - data.cantidad)
            else:
                p.stock = (p.stock or 0) + data.cantidad
    db.commit()
    db.refresh(m)
    return {"id": m.id, "ok": True}

@app.patch("/api/movimientos/{mov_id}/saldar")
def saldar_movimiento(mov_id: int, db: Session = Depends(get_db)):
    m = db.query(Movimiento).filter(Movimiento.id == mov_id).first()
    if not m:
        raise HTTPException(status_code=404, detail="No encontrado")
    m.pagado = True
    db.commit()
    return {"ok": True}

@app.get("/api/productos")
def listar_productos(request: Request, authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    u_id, u_email, _ = _resolver_usuario_peticion(request, authorization, db)
    prods = _filtrar_query_por_usuario(db.query(Producto), Producto, u_id, u_email).order_by(Producto.id.desc()).all()
    return [{"id": p.id, "rubro": p.rubro, "nombre": p.nombre, "precio_venta": p.precio_venta, "precio_costo": p.precio_costo, "stock": p.stock} for p in prods]

@app.post("/api/productos")
def crear_producto(data: ProductoIn, request: Request, authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    u_id, u_email, _ = _resolver_usuario_peticion(request, authorization, db)
    p = Producto(**data.model_dump())
    if u_email:
        p.usuario_email = u_email
    if u_id is not None and str(u_id).isdigit():
        p.user_id = int(u_id)
    db.add(p)
    db.commit()
    db.refresh(p)
    return {"id": p.id, "ok": True}

def require_admin(authorization: Optional[str] = Header(default=None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="No autenticado")
    info = leer_token(authorization.split(" ", 1)[1])
    if not info or info.get("rol") != "admin":
        raise HTTPException(status_code=403, detail="Solo administradores")
    return info

class AdminUserCreate(BaseModel):
    nombre: str
    email: str
    password: str
    rol: str = "usuario"

class AdminUserUpdate(BaseModel):
    nombre: Optional[str] = None
    email: Optional[str] = None
    rol: Optional[str] = None
    password: Optional[str] = None

@app.get("/api/admin/usuarios")
def admin_listar_usuarios(admin: dict = Depends(require_admin), db: Session = Depends(get_db)):
    users = db.query(Usuario).order_by(Usuario.id.asc()).all()
    return [
        {
            "id": u.id, "nombre": u.nombre, "email": u.email, "rol": u.rol,
            "creado_en": u.creado_en.isoformat() if u.creado_en else None
        } for u in users
    ]

@app.post("/api/admin/usuarios")
def admin_crear_usuario(data: AdminUserCreate, admin: dict = Depends(require_admin), db: Session = Depends(get_db)):
    email = data.email.strip().lower()
    if not email or not data.password or not data.nombre.strip():
        raise HTTPException(status_code=400, detail="Completa nombre, correo y contraseña")
    if db.query(Usuario).filter(Usuario.email == email).first():
        raise HTTPException(status_code=400, detail="Ese correo ya está registrado")
    rol = "admin" if data.rol == "admin" else "usuario"
    u = Usuario(nombre=data.nombre.strip(), email=email, password_hash=hash_password(data.password), rol=rol)
    db.add(u)
    db.commit()
    db.refresh(u)
    return {"id": u.id, "ok": True}

@app.patch("/api/admin/usuarios/{user_id}")
def admin_actualizar_usuario(user_id: int, data: AdminUserUpdate, admin: dict = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.query(Usuario).filter(Usuario.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if data.nombre is not None and data.nombre.strip():
        u.nombre = data.nombre.strip()
    if data.email is not None and data.email.strip():
        nuevo_email = data.email.strip().lower()
        if nuevo_email != u.email:
            existe = db.query(Usuario).filter(Usuario.email == nuevo_email, Usuario.id != user_id).first()
            if existe:
                raise HTTPException(status_code=400, detail="Ese correo ya está registrado")
            u.email = nuevo_email
    if data.rol in ("admin", "usuario"):
        if u.email == "miki@miki.com" and data.rol != "admin":
            raise HTTPException(status_code=400, detail="No se puede quitar rol admin al administrador principal")
        u.rol = data.rol
    if data.password and data.password.strip():
        u.password_hash = hash_password(data.password.strip())
    db.commit()
    db.refresh(u)
    return {"ok": True, "usuario": {"id": u.id, "nombre": u.nombre, "email": u.email, "rol": u.rol}}

@app.delete("/api/admin/usuarios/{user_id}")
def admin_eliminar_usuario(user_id: int, admin: dict = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.query(Usuario).filter(Usuario.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if u.id == admin["id"] or u.email == "miki@miki.com":
        raise HTTPException(status_code=400, detail="No puedes eliminar tu propia cuenta de administrador")
    db.delete(u)
    db.commit()
    return {"ok": True}

class ProductoUpdate(BaseModel):
    rubro: Optional[str] = None
    nombre: Optional[str] = None
    precio_venta: Optional[float] = None
    precio_costo: Optional[float] = None
    stock: Optional[int] = None

class MovimientoUpdate(BaseModel):
    rubro: Optional[str] = None
    tipo: Optional[str] = None
    concepto: Optional[str] = None
    monto: Optional[float] = None
    metodo_pago: Optional[str] = None
    pagado: Optional[bool] = None
    cliente: Optional[str] = None
    cantidad: Optional[int] = None

@app.patch("/api/productos/{prod_id}")
def editar_producto(prod_id: int, data: ProductoUpdate, db: Session = Depends(get_db)):
    p = db.query(Producto).filter(Producto.id == prod_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(p, k, v)
    db.commit()
    return {"ok": True}

@app.delete("/api/productos/{prod_id}")
def borrar_producto(prod_id: int, db: Session = Depends(get_db)):
    p = db.query(Producto).filter(Producto.id == prod_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    db.delete(p)
    db.commit()
    return {"ok": True}

@app.patch("/api/movimientos/{mov_id}")
def editar_movimiento(mov_id: int, data: MovimientoUpdate, db: Session = Depends(get_db)):
    m = db.query(Movimiento).filter(Movimiento.id == mov_id).first()
    if not m:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(m, k, v)
    db.commit()
    return {"ok": True}

@app.delete("/api/movimientos/{mov_id}")
def borrar_movimiento(mov_id: int, db: Session = Depends(get_db)):
    m = db.query(Movimiento).filter(Movimiento.id == mov_id).first()
    if not m:
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")
    db.delete(m)
    db.commit()
    return {"ok": True}

import urllib.request
import urllib.parse
import re

@app.get("/api/ruc/consultar")
def consultar_ruc_py(q: str):
    import json
    q_clean = re.sub(r"[^0-9A-Za-z\-]", "", (q or "").strip())
    if not q_clean:
        raise HTTPException(status_code=400, detail="RUC o CI vacío")

    partes = q_clean.split("-")
    base_num = re.sub(r"\D", "", partes[0])
    dv_ingresado = partes[1] if len(partes) > 1 else None

    if not base_num:
        raise HTTPException(status_code=400, detail="Número de documento inválido")

    # Cálculo oficial Dígito Verificador SET Paraguay (Módulo 11)
    def calcular_dv_set(numero: str) -> str:
        total = 0
        k = 2
        for ch in reversed(numero):
            if k > 11:
                k = 2
            total += int(ch) * k
            k += 1
        resto = total % 11
        return str(11 - resto) if resto > 1 else "0"

    dv_calculado = calcular_dv_set(base_num)
    ruc_completo = f"{base_num}-{dv_calculado}"

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
    }

    # 1) Consultar API pública de TuRUC Paraguay (datos abiertos SET)
    api_urls = [
        f"https://turuc.com.py/api/contribuyente/search?search={urllib.parse.quote(base_num)}",
        f"https://turuc.com.py/api/contribuyente?ruc={urllib.parse.quote(base_num)}",
    ]
    for url in api_urls:
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=6) as resp:
                raw = resp.read().decode("utf-8", errors="ignore")
                data = json.loads(raw)
                items = []
                if isinstance(data, dict):
                    if isinstance(data.get("data"), dict) and isinstance(data["data"].get("contribuyentes"), list):
                        items = data["data"]["contribuyentes"]
                    elif isinstance(data.get("data"), list):
                        items = data["data"]
                    elif data.get("razonSocial") or data.get("nombre"):
                        items = [data]
                elif isinstance(data, list):
                    items = data

                for it in items:
                    ruc_it = str(it.get("ruc") or it.get("documento") or "")
                    if base_num in ruc_it:
                        dv_it = str(it.get("dv") if it.get("dv") is not None else dv_calculado)
                        nombre_it = (it.get("razonSocial") or it.get("nombre") or "").strip()
                        estado_it = (it.get("estado") or "ACTIVO").strip()
                        ruc_fmt = ruc_it if "-" in ruc_it else f"{base_num}-{dv_it}"
                        if nombre_it:
                            return {
                                "encontrado": True,
                                "ruc": ruc_fmt,
                                "dv_valido": (dv_ingresado is None or dv_ingresado == dv_it),
                                "nombre": nombre_it,
                                "estado": estado_it,
                                "fuente": "SET / TuRUC"
                            }
        except Exception:
            continue

    # 2) Si los servicios externos bloquean bots, devolver validación matemática oficial SET del RUC/DV
    dv_ok = (dv_ingresado is None or dv_ingresado == dv_calculado)
    return {
        "encontrado": True,
        "solo_dv": True,
        "ruc": ruc_completo,
        "dv_valido": dv_ok,
        "nombre": "",
        "estado": f"DV SET válido ({ruc_completo})" if dv_ok else f"DV incorrecto (corresponde {ruc_completo})",
        "fuente": "Cálculo SET"
    }

# --- COTIZACIÓN MAXICAMBIOS ---
import json as _mc_json
import os as _mc_os
import time as _mc_time
import re as _mc_re
import html as _mc_html
import urllib.request as _mc_req
import urllib.parse as _mc_parse

_MC_CACHE = {"ts": 0, "data": None}
_MC_BACKUP_FILE = "/app/data/maxicambios_ultimo.json"

def _cargar_respaldo_mc():
    try:
        if _mc_os.path.exists(_MC_BACKUP_FILE):
            with open(_MC_BACKUP_FILE, "r", encoding="utf-8") as fh:
                d = _mc_json.load(fh)
                if isinstance(d, dict) and d.get("monedas"):
                    return d
    except Exception:
        pass
    return None

def _guardar_respaldo_mc(payload: dict):
    try:
        _mc_os.makedirs(_mc_os.path.dirname(_MC_BACKUP_FILE), exist_ok=True)
        with open(_MC_BACKUP_FILE, "w", encoding="utf-8") as fh:
            _mc_json.dump(payload, fh, ensure_ascii=False, indent=2)
    except Exception:
        pass

def _limpiar_txt_mc(s: str) -> str:
    txt = _mc_re.sub(r"<[^>]+>", " ", s)
    return _mc_html.unescape(_mc_re.sub(r"\s+", " ", txt)).strip()

def _parse_maxicambios_html(raw_html: str):
    actualizado_txt = ""
    m_act = _mc_re.search(
        r"(?:[ÚU]ltima\s+actualizaci[oó]n|Actualizado|Cotizaciones\s+del\s+d[ií]a)[^0-9A-Za-z]{0,30}([^<\n]{4,45})",
        raw_html,
        flags=_mc_re.I,
    )
    if m_act:
        actualizado_txt = _limpiar_txt_mc(m_act.group(1))

    monedas = []
    vistas = set()

    rows = _mc_re.findall(r"<tr[^>]*>(.*?)</tr>", raw_html, flags=_mc_re.I | _mc_re.S)
    for tr in rows:
        cols = [
            _limpiar_txt_mc(c)
            for c in _mc_re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, flags=_mc_re.I | _mc_re.S)
        ]
        cols = [c for c in cols if c]
        if len(cols) < 2:
            continue
        joined_low = " ".join(cols).lower()
        if "moneda" in joined_low and ("compra" in joined_low or "venta" in joined_low):
            continue

        nums = [
            c
            for c in cols
            if _mc_re.search(
                r"(?<!\w)\d{1,4}(?:\.\d{3})*(?:,\d+)?(?!\w)|(?<!\w)\d+(?:\.\d+)?(?!\w)",
                c,
            )
        ]
        if len(nums) >= 2:
            moneda = cols[0]
            compra = nums[0]
            venta = nums[1]
            clave = moneda.lower()
            if clave not in vistas:
                vistas.add(clave)
                monedas.append({
                    "moneda": moneda,
                    "codigo": "",
                    "compra": compra,
                    "venta": venta,
                    "cotizacion": venta,
                })

    if not monedas:
        bloques = _mc_re.findall(
            r"(D[Oó]lar|Peso\s*Ar(?:gentino)?|Real|Peso\s*Uy|Euro|Libra|Yen|Franco|Sol)[^\d]{0,120}?(\d[\d.,]*)[^\d]{1,40}?(\d[\d.,]*)",
            raw_html,
            flags=_mc_re.I | _mc_re.S,
        )
        for mon, comp, vent in bloques:
            mon_clean = _limpiar_txt_mc(mon).upper()
            clave = mon_clean.lower()
            if clave not in vistas:
                vistas.add(clave)
                monedas.append({
                    "moneda": mon_clean,
                    "codigo": "",
                    "compra": comp.strip(),
                    "venta": vent.strip(),
                    "cotizacion": vent.strip(),
                })

    return actualizado_txt, monedas

def _fetch_html_mc(url: str) -> str:
    req = _mc_req.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
            "Accept-Language": "es-PY,es;q=0.9",
        },
    )
    with _mc_req.urlopen(req, timeout=12) as resp:
        return resp.read().decode("utf-8", errors="ignore")

@app.get("/api/cotizacion/bcp")
@app.get("/api/cotizacion/maxicambios")
def obtener_cotizacion_maxicambios(forzar: bool = False):
    ahora = _mc_time.time()
    if not forzar and _MC_CACHE["data"] and (ahora - _MC_CACHE["ts"] < 900):
        return _MC_CACHE["data"]

    base_url = "https://www.maxicambios.com.py/"
    actualizado_txt = ""
    monedas = []

    try:
        raw_main = _fetch_html_mc(base_url)
        actualizado_txt, monedas = _parse_maxicambios_html(raw_main)

        if not monedas:
            for m_ifr in _mc_re.findall(r"<iframe[^>]+src=[\"\x27]([^\"\x27]+)[\"\x27]", raw_main, flags=_mc_re.I):
                ifr_url = _mc_parse.urljoin(base_url, m_ifr)
                if "maxicambios.com.py" in ifr_url:
                    raw_ifr = _fetch_html_mc(ifr_url)
                    act_ifr, mon_ifr = _parse_maxicambios_html(raw_ifr)
                    if mon_ifr:
                        monedas = mon_ifr
                        actualizado_txt = act_ifr or actualizado_txt
                        break

        if monedas:
            payload = {
                "ok": True,
                "fuente": base_url,
                "actualizado_bcp": actualizado_txt or "MaxiCambios Paraguay",
                "actualizado_maxicambios": actualizado_txt or "MaxiCambios Paraguay",
                "es_respaldo": False,
                "monedas": monedas,
            }
            _MC_CACHE["ts"] = ahora
            _MC_CACHE["data"] = payload
            _guardar_respaldo_mc(payload)
            return payload
    except Exception:
        pass

    if _MC_CACHE["data"] and _MC_CACHE["data"].get("monedas"):
        return {
            **_MC_CACHE["data"],
            "ok": True,
            "es_respaldo": True,
            "aviso": "Mostrando última cotización guardada de MaxiCambios",
        }

    respaldo = _cargar_respaldo_mc()
    if respaldo:
        return {
            **respaldo,
            "ok": True,
            "es_respaldo": True,
            "aviso": "MaxiCambios sin respuesta: mostrando último respaldo guardado",
        }

    return {
        "ok": True,
        "fuente": base_url,
        "actualizado_bcp": "MaxiCambios Paraguay",
        "actualizado_maxicambios": "MaxiCambios Paraguay",
        "es_respaldo": True,
        "aviso": "No se pudo leer maxicambios.com.py ni hay respaldo previo",
        "monedas": [],
    }



@app.get("/api/ruc/{ruc_ci}")
def consultar_ruc_paraguay(ruc_ci: str):
    import json, re, urllib.request
    limpio = re.sub(r'[^0-9a-zA-Z-]', '', ruc_ci or '').strip()
    if not limpio:
        return {"ok": False, "nombre": ""}
    urls = [
        f"https://turuc.com.py/api/contribuyente/{limpio}",
        f"https://ruc.com.py/api/ruc/{limpio}"
    ]
    for u in urls:
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                raw = resp.read().decode("utf-8", errors="ignore")
                data = json.loads(raw) if raw.strip().startswith("{") else {}
                d = data.get("data") or data.get("contribuyente") or data
                if isinstance(d, dict):
                    nombre = (
                        d.get("razonSocial") or d.get("razon_social") or
                        d.get("nombreRazonSocial") or d.get("nombre") or
                        d.get("nombreComercial") or d.get("nombre_comercial") or ""
                    ).strip()
                    direccion = (d.get("direccion") or d.get("domicilio") or d.get("direccionFiscal") or "").strip()
                    if nombre:
                        return {"ok": True, "nombre": nombre, "direccion": direccion, "raw": d}
        except Exception:
            continue
    return {"ok": False, "nombre": ""}


@app.post("/api/admin/cambiar-password")
def admin_cambiar_password(payload: dict, request: Request, authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    u_id, u_email, u_rol = _resolver_usuario_peticion(request, authorization, db)
    if not u_email or (u_rol not in ("admin", "administrador")):
        return JSONResponse(status_code=403, content={"detail": "Solo el administrador puede cambiar la contraseña"})
    nueva = (payload or {}).get("password") or (payload or {}).get("nueva_password") or ""
    if len(str(nueva)) < 6:
        return JSONResponse(status_code=400, content={"detail": "La contraseña debe tener al menos 6 caracteres"})
    admin = db.query(Usuario).filter(Usuario.email == u_email).first()
    if not admin:
        return JSONResponse(status_code=404, content={"detail": "Usuario administrador no encontrado"})
    admin.password_hash = hash_password(str(nueva))
    db.commit()
    return {"ok": True, "mensaje": "Contraseña del administrador actualizada"}


@app.post("/api/admin/borrar-datos-usuarios")
def admin_borrar_datos(request: Request, authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)):
    u_id, u_email, u_rol = _resolver_usuario_peticion(request, authorization, db)
    if not u_email or (u_rol not in ("admin", "administrador")):
        return JSONResponse(status_code=403, content={"detail": "Solo el administrador puede borrar datos"})
    try:
        db.query(Movimiento).delete()
        db.query(Producto).delete()
        db.commit()
        return {"ok": True, "mensaje": "Todos los datos de usuarios fueron eliminados"}
    except Exception as e:
        db.rollback()
        return JSONResponse(status_code=500, content={"detail": f"Error al borrar datos: {e}"})

