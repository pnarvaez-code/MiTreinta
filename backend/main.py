import base64
import hashlib
import hmac
import html as html_lib
import json
import logging
import math
import os
import re
import secrets
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import (Boolean, Column, DateTime, Float, Integer, String, and_, create_engine,
                        func, inspect, or_, text)
from sqlalchemy.orm import Session, declarative_base, sessionmaker

log = logging.getLogger("uvicorn.error")

# ====================== CONFIGURACIÓN ======================
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:////app/data/mitreinta.db")
ES_SQLITE = DATABASE_URL.startswith("sqlite")
DATA_DIR = (os.path.dirname(DATABASE_URL.split("///", 1)[1]) or ".") if ES_SQLITE and "///" in DATABASE_URL else os.getenv("DATA_DIR", "/app/data")

ADMIN_EMAIL = (os.getenv("ADMIN_EMAIL") or "miki@miki.com").strip().lower()
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD") or ""
# Clave que venía escrita en el código (repositorio público): ya no se usa para crear
# cuentas, solo para avisar si alguien todavía la conserva.
CLAVE_PUBLICA_ANTIGUA = "federico"
MIN_PASSWORD = 6
DIAS_SESION = 30


def _cargar_secret_key() -> str:
    """SECRET_KEY del entorno o, si falta, una aleatoria guardada junto a la base de datos."""
    clave = (os.getenv("SECRET_KEY") or "").strip()
    if clave:
        return clave
    ruta = os.path.join(DATA_DIR, "secret_key")
    try:
        with open(ruta, "r", encoding="utf-8") as fh:
            clave = fh.read().strip()
        if clave:
            return clave
    except FileNotFoundError:
        pass
    clave = secrets.token_hex(32)
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as fh:
        fh.write(clave)
    return clave


SECRET_KEY = _cargar_secret_key()

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False} if ES_SQLITE else {})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def ahora_utc() -> datetime:
    """Las fechas se guardan en UTC sin zona (SQLite no conserva la zona horaria)."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def fecha_iso(d: Optional[datetime]) -> Optional[str]:
    """Devuelve la fecha con zona UTC explícita para que el navegador muestre la hora local."""
    if d is None:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.isoformat()


# ====================== MODELOS ======================
class Usuario(Base):
    __tablename__ = "usuarios"
    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    password_hash = Column(String, nullable=False)
    rol = Column(String, default="usuario")
    creado_en = Column(DateTime, default=ahora_utc)
    tienda_codigo = Column(String, nullable=True)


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
    fecha = Column(DateTime, default=ahora_utc)
    notas = Column(String, nullable=True)
    # Unidades que este movimiento sumó (+) o restó (-) al inventario; permite revertirlas
    # al editar o borrar. NULL en movimientos anteriores a esta columna: no se tocan.
    stock_aplicado = Column(Integer, nullable=True)


def migrar_base():
    """Crea lo que falte y corrige datos de versiones anteriores. Se puede repetir sin riesgo."""
    Base.metadata.create_all(bind=engine)
    nuevas = {
        "usuarios": {"tienda_codigo": "VARCHAR"},
        "productos": {"usuario_email": "VARCHAR", "user_id": "INTEGER"},
        "movimientos": {"usuario_email": "VARCHAR", "user_id": "INTEGER", "notas": "VARCHAR", "stock_aplicado": "INTEGER"},
    }
    insp = inspect(engine)
    with engine.begin() as con:
        for tabla, columnas in nuevas.items():
            existentes = {c["name"] for c in insp.get_columns(tabla)}
            for col, tipo in columnas.items():
                if col not in existentes:
                    con.execute(text(f"ALTER TABLE {tabla} ADD COLUMN {col} {tipo}"))
        for tabla, alias in (("movimientos", "mov"), ("productos", "prod")):
            con.execute(text(f"CREATE INDEX IF NOT EXISTS idx_{alias}_usuario_email ON {tabla}(usuario_email)"))
            con.execute(text(f"CREATE INDEX IF NOT EXISTS idx_{alias}_user_id ON {tabla}(user_id)"))
        # "ingreso" y montos negativos no se contaban bien en los totales
        con.execute(text("UPDATE movimientos SET tipo = 'venta' WHERE tipo <> 'venta' AND lower(tipo) IN ('venta', 'ingreso')"))
        con.execute(text("UPDATE movimientos SET tipo = 'gasto' WHERE tipo <> 'gasto' AND lower(tipo) IN ('gasto', 'egreso')"))
        con.execute(text("UPDATE movimientos SET monto = -monto WHERE monto < 0"))


# ====================== CONTRASEÑAS Y SESIONES ======================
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


def _version_clave(user: Usuario) -> str:
    """Cambia al cambiar la contraseña: así se cierran las sesiones abiertas con la anterior."""
    return hashlib.sha256(user.password_hash.encode()).hexdigest()[:16]


def _firmar(b64: str) -> str:
    return hmac.new(SECRET_KEY.encode(), b64.encode(), hashlib.sha256).hexdigest()


def crear_token(user: Usuario) -> str:
    payload = json.dumps({"id": user.id, "v": _version_clave(user), "exp": int(time.time()) + DIAS_SESION * 86400}).encode()
    b64 = base64.urlsafe_b64encode(payload).decode()
    return f"{b64}.{_firmar(b64)}"


def leer_token(token: str) -> Optional[dict]:
    try:
        b64, sig = token.split(".")
        if not hmac.compare_digest(sig, _firmar(b64)):
            return None
        info = json.loads(base64.urlsafe_b64decode(b64.encode()).decode())
        return info if info.get("exp", 0) > time.time() else None
    except Exception:
        return None


def seed_admin():
    """Crea el administrador inicial solo si la base no tiene ninguno."""
    db = SessionLocal()
    try:
        admins = db.query(Usuario).filter(Usuario.rol == "admin").all()
        if admins:
            for a in admins:
                if verify_password(CLAVE_PUBLICA_ANTIGUA, a.password_hash):
                    log.warning("SEGURIDAD: %s conserva la contraseña de fábrica, que es pública. Cambiala ya.", a.email)
            return
        clave = ADMIN_PASSWORD or secrets.token_urlsafe(9)
        existente = db.query(Usuario).filter(Usuario.email == ADMIN_EMAIL).first()
        if existente:
            existente.rol = "admin"
            log.warning("No había administradores: %s ahora es administrador.", ADMIN_EMAIL)
        else:
            db.add(Usuario(nombre="Admin", email=ADMIN_EMAIL, password_hash=hash_password(clave), rol="admin"))
            if not ADMIN_PASSWORD:
                log.warning("Administrador creado: %s / contraseña: %s (cambiala al entrar)", ADMIN_EMAIL, clave)
        db.commit()
    finally:
        db.close()


migrar_base()
seed_admin()

app = FastAPI(title="MiTreinta API")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def usuario_actual(authorization: Optional[str] = Header(default=None), db: Session = Depends(get_db)) -> Usuario:
    """Identifica al usuario únicamente por su token firmado (nunca por cabeceras X-User-*)."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Iniciá sesión para continuar")
    info = leer_token(authorization.split(" ", 1)[1].strip())
    user = db.get(Usuario, info["id"]) if info and info.get("id") else None
    if not user or not hmac.compare_digest(str(info.get("v", "")), _version_clave(user)):
        raise HTTPException(status_code=401, detail="Tu sesión venció. Volvé a iniciar sesión")
    return user


def require_admin(user: Usuario = Depends(usuario_actual)) -> Usuario:
    if user.rol != "admin":
        raise HTTPException(status_code=403, detail="Solo administradores")
    return user


def datos_usuario(u: Usuario) -> dict:
    return {"id": u.id, "nombre": u.nombre, "email": u.email, "rol": u.rol}


def es_propio(model, user: Usuario):
    """Condición SQL: el registro es de la cuenta (por correo; por id en registros sin correo)."""
    return or_(model.usuario_email == user.email, and_(model.usuario_email.is_(None), model.user_id == user.id))


def obtener_propio(db: Session, model, id_: int, user: Usuario, detalle: str):
    obj = db.query(model).filter(model.id == id_, es_propio(model, user)).first()
    if not obj:
        raise HTTPException(status_code=404, detail=detalle)
    return obj


# ====================== ESQUEMAS ======================
def _validar_numero(v):
    if v is not None and not math.isfinite(v):
        raise ValueError("número inválido")
    return v


def _normalizar_tipo(v):
    if v is None:
        return None
    t = str(v).strip().lower()
    t = {"ingreso": "venta", "egreso": "gasto"}.get(t, t)
    if t not in ("venta", "gasto"):
        raise ValueError("el tipo debe ser venta o gasto")
    return t


def _normalizar_fecha(v: Optional[datetime]) -> Optional[datetime]:
    if v is not None and v.tzinfo is not None:
        v = v.astimezone(timezone.utc).replace(tzinfo=None)
    return v


class RegisterIn(BaseModel):
    nombre: str
    email: str
    password: str


class LoginIn(BaseModel):
    email: str
    password: str


class ProductoIn(BaseModel):
    rubro: str = "Productos"
    nombre: str = Field(min_length=1)
    precio_venta: float = Field(ge=0)
    precio_costo: float = Field(default=0, ge=0)
    stock: int = 0

    _num = field_validator("precio_venta", "precio_costo")(_validar_numero)


class ProductoUpdate(BaseModel):
    rubro: Optional[str] = None
    nombre: Optional[str] = Field(default=None, min_length=1)
    precio_venta: Optional[float] = Field(default=None, ge=0)
    precio_costo: Optional[float] = Field(default=None, ge=0)
    stock: Optional[int] = None

    _num = field_validator("precio_venta", "precio_costo")(_validar_numero)


class MovimientoIn(BaseModel):
    rubro: str = "Productos"
    tipo: str
    concepto: str = Field(min_length=1)
    monto: float = Field(gt=0)
    metodo_pago: str = "Efectivo"
    pagado: bool = True
    cliente: Optional[str] = None
    producto_id: Optional[int] = None
    cantidad: int = Field(default=1, ge=1)
    fecha: Optional[datetime] = None
    notas: Optional[str] = None

    _num = field_validator("monto")(_validar_numero)
    _tipo = field_validator("tipo", mode="before")(_normalizar_tipo)
    _fecha = field_validator("fecha")(_normalizar_fecha)


class MovimientoUpdate(BaseModel):
    rubro: Optional[str] = None
    tipo: Optional[str] = None
    concepto: Optional[str] = Field(default=None, min_length=1)
    monto: Optional[float] = Field(default=None, gt=0)
    metodo_pago: Optional[str] = None
    pagado: Optional[bool] = None
    cliente: Optional[str] = None
    cantidad: Optional[int] = Field(default=None, ge=1)
    fecha: Optional[datetime] = None
    notas: Optional[str] = None

    _num = field_validator("monto")(_validar_numero)
    _tipo = field_validator("tipo", mode="before")(_normalizar_tipo)
    _fecha = field_validator("fecha")(_normalizar_fecha)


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


class CambiarPasswordIn(BaseModel):
    password: str
    email: Optional[str] = None


def cambios_validos(data: BaseModel, admiten_null=()) -> dict:
    """Campos enviados por el cliente, sin los null que la base no acepta."""
    return {k: v for k, v in data.model_dump(exclude_unset=True).items() if v is not None or k in admiten_null}


# ====================== AUTENTICACIÓN ======================
def _validar_email(email: str) -> str:
    email = (email or "").strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+", email):
        raise HTTPException(status_code=400, detail="Ingresá un correo válido")
    return email


def _validar_password(password: str) -> str:
    if len(password or "") < MIN_PASSWORD:
        raise HTTPException(status_code=400, detail=f"La contraseña debe tener al menos {MIN_PASSWORD} caracteres")
    return password


def _crear_usuario(db: Session, nombre: str, email: str, password: str, rol: str) -> Usuario:
    if not (email or "").strip() or not password or not (nombre or "").strip():
        raise HTTPException(status_code=400, detail="Completa nombre, correo y contraseña")
    email = _validar_email(email)
    _validar_password(password)
    if db.query(Usuario).filter(Usuario.email == email).first():
        raise HTTPException(status_code=400, detail="Ese correo ya está registrado")
    u = Usuario(nombre=nombre.strip(), email=email, password_hash=hash_password(password), rol=rol)
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@app.get("/api/salud")
def salud():
    return {"ok": True}


@app.post("/api/auth/register")
def register(data: RegisterIn, db: Session = Depends(get_db)):
    u = _crear_usuario(db, data.nombre, data.email, data.password, "usuario")
    return {"token": crear_token(u), "usuario": datos_usuario(u)}


@app.post("/api/auth/login")
def login(data: LoginIn, db: Session = Depends(get_db)):
    u = db.query(Usuario).filter(Usuario.email == data.email.strip().lower()).first()
    if not u or not verify_password(data.password, u.password_hash):
        raise HTTPException(status_code=401, detail="Correo o contraseña incorrectos")
    return {
        "token": crear_token(u),
        "usuario": datos_usuario(u),
        "cambiar_clave": u.rol == "admin" and data.password == CLAVE_PUBLICA_ANTIGUA,
    }


@app.get("/api/auth/me")
def me(user: Usuario = Depends(usuario_actual)):
    return datos_usuario(user)


# ====================== MOVIMIENTOS ======================
def _aplicar_stock(db: Session, m: Movimiento, producto: Optional[Producto]):
    """Descuenta (venta) o suma (compra) el stock y anota cuánto se aplicó realmente."""
    m.stock_aplicado = 0
    if not producto:
        return
    actual = producto.stock or 0
    cantidad = m.cantidad or 1
    nuevo = max(min(actual, 0), actual - cantidad) if m.tipo == "venta" else actual + cantidad
    m.stock_aplicado = nuevo - actual
    producto.stock = nuevo


def _producto_de(db: Session, m: Movimiento, user: Usuario) -> Optional[Producto]:
    if not m.producto_id:
        return None
    return db.query(Producto).filter(Producto.id == m.producto_id, es_propio(Producto, user)).first()


def _revertir_stock(producto: Optional[Producto], m: Movimiento):
    if producto and m.stock_aplicado:
        producto.stock = (producto.stock or 0) - m.stock_aplicado


@app.get("/api/resumen")
def obtener_resumen(user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    movs = db.query(Movimiento).filter(es_propio(Movimiento, user)).order_by(Movimiento.id.desc()).all()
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
                "notas": m.notas, "fecha": fecha_iso(m.fecha)
            } for m in movs
        ]
    }


@app.post("/api/movimientos")
def crear_movimiento(data: MovimientoIn, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    valores = data.model_dump()
    valores["fecha"] = valores["fecha"] or ahora_utc()
    m = Movimiento(**valores, usuario_email=user.email, user_id=user.id)
    producto = _producto_de(db, m, user)
    if data.producto_id and not producto:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    _aplicar_stock(db, m, producto)
    db.add(m)
    db.commit()
    db.refresh(m)
    return {"id": m.id, "ok": True}


@app.patch("/api/movimientos/{mov_id}/saldar")
def saldar_movimiento(mov_id: int, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    m = obtener_propio(db, Movimiento, mov_id, user, "Movimiento no encontrado")
    m.pagado = True
    db.commit()
    return {"ok": True}


@app.patch("/api/movimientos/{mov_id}")
def editar_movimiento(mov_id: int, data: MovimientoUpdate, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    m = obtener_propio(db, Movimiento, mov_id, user, "Movimiento no encontrado")
    cambios = cambios_validos(data, admiten_null=("cliente", "notas"))
    cambia_stock = m.stock_aplicado is not None and any(k in cambios and cambios[k] != getattr(m, k) for k in ("tipo", "cantidad"))
    producto = _producto_de(db, m, user) if cambia_stock else None
    _revertir_stock(producto, m)
    for k, v in cambios.items():
        setattr(m, k, v)
    if cambia_stock:
        _aplicar_stock(db, m, producto)
    db.commit()
    return {"ok": True}


@app.delete("/api/movimientos/{mov_id}")
def borrar_movimiento(mov_id: int, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    m = obtener_propio(db, Movimiento, mov_id, user, "Movimiento no encontrado")
    _revertir_stock(_producto_de(db, m, user), m)
    db.delete(m)
    db.commit()
    return {"ok": True}


# ====================== PRODUCTOS ======================
@app.get("/api/productos")
def listar_productos(user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    prods = db.query(Producto).filter(es_propio(Producto, user)).order_by(Producto.id.desc()).all()
    return [{"id": p.id, "rubro": p.rubro, "nombre": p.nombre, "precio_venta": p.precio_venta, "precio_costo": p.precio_costo, "stock": p.stock} for p in prods]


@app.post("/api/productos")
def crear_producto(data: ProductoIn, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    p = Producto(**data.model_dump(), usuario_email=user.email, user_id=user.id)
    db.add(p)
    db.commit()
    db.refresh(p)
    return {"id": p.id, "ok": True}


@app.patch("/api/productos/{prod_id}")
def editar_producto(prod_id: int, data: ProductoUpdate, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    p = obtener_propio(db, Producto, prod_id, user, "Producto no encontrado")
    for k, v in cambios_validos(data).items():
        setattr(p, k, v)
    db.commit()
    return {"ok": True}


@app.delete("/api/productos/{prod_id}")
def borrar_producto(prod_id: int, user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    p = obtener_propio(db, Producto, prod_id, user, "Producto no encontrado")
    # Los movimientos conservan su historia pero dejan de apuntar a un id que SQLite puede reutilizar
    db.query(Movimiento).filter(Movimiento.producto_id == prod_id).update(
        {"producto_id": None, "stock_aplicado": None}, synchronize_session=False)
    db.delete(p)
    db.commit()
    return {"ok": True}


# ====================== TIENDA VIRTUAL (pública, solo lectura) ======================
@app.get("/api/tienda-codigo")
def codigo_tienda(user: Usuario = Depends(usuario_actual), db: Session = Depends(get_db)):
    """Código que va en el link de la tienda e identifica de quién es el catálogo."""
    if not user.tienda_codigo:
        user.tienda_codigo = secrets.token_urlsafe(8)
        db.commit()
    return {"codigo": user.tienda_codigo}


@app.get("/api/tienda/{codigo}")
def catalogo_tienda(codigo: str, db: Session = Depends(get_db)):
    user = db.query(Usuario).filter(Usuario.tienda_codigo == codigo).first()
    if not user:
        raise HTTPException(status_code=404, detail="Tienda no encontrada")
    prods = db.query(Producto).filter(es_propio(Producto, user)).order_by(Producto.nombre.asc()).all()
    # Sin precio de costo: es información privada del negocio
    return [{"id": p.id, "rubro": p.rubro, "nombre": p.nombre, "precio_venta": p.precio_venta, "stock": p.stock} for p in prods]


# ====================== ADMINISTRACIÓN ======================
@app.get("/api/admin/usuarios")
def admin_listar_usuarios(admin: Usuario = Depends(require_admin), db: Session = Depends(get_db)):
    users = db.query(Usuario).order_by(Usuario.id.asc()).all()
    return [{**datos_usuario(u), "principal": u.email == ADMIN_EMAIL, "creado_en": fecha_iso(u.creado_en)} for u in users]


@app.post("/api/admin/usuarios")
def admin_crear_usuario(data: AdminUserCreate, admin: Usuario = Depends(require_admin), db: Session = Depends(get_db)):
    u = _crear_usuario(db, data.nombre, data.email, data.password, "admin" if data.rol == "admin" else "usuario")
    return {"id": u.id, "ok": True}


def _quedaria_sin_admin(db: Session, u: Usuario) -> bool:
    return u.rol == "admin" and db.query(func.count(Usuario.id)).filter(Usuario.rol == "admin", Usuario.id != u.id).scalar() == 0


@app.patch("/api/admin/usuarios/{user_id}")
def admin_actualizar_usuario(user_id: int, data: AdminUserUpdate, admin: Usuario = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(Usuario, user_id)
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if data.rol in ("admin", "usuario") and data.rol != u.rol:
        if u.email == ADMIN_EMAIL or _quedaria_sin_admin(db, u):
            raise HTTPException(status_code=400, detail="No se puede quitar el rol al administrador principal")
        u.rol = data.rol
    if data.nombre is not None and data.nombre.strip():
        u.nombre = data.nombre.strip()
    if data.email is not None and data.email.strip():
        nuevo_email = _validar_email(data.email)
        if nuevo_email != u.email:
            if db.query(Usuario).filter(Usuario.email == nuevo_email, Usuario.id != user_id).first():
                raise HTTPException(status_code=400, detail="Ese correo ya está registrado")
            # Los registros se vinculan por correo: acompañan el cambio para no perderse
            for model in (Movimiento, Producto):
                db.query(model).filter(model.usuario_email == u.email).update({"usuario_email": nuevo_email}, synchronize_session=False)
            u.email = nuevo_email
    if data.password:
        u.password_hash = hash_password(_validar_password(data.password))
    db.commit()
    db.refresh(u)
    resp = {"ok": True, "usuario": datos_usuario(u)}
    if u.id == admin.id:
        resp["token"] = crear_token(u)  # su sesión anterior dejó de valer si cambió la contraseña
    return resp


@app.delete("/api/admin/usuarios/{user_id}")
def admin_eliminar_usuario(user_id: int, admin: Usuario = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(Usuario, user_id)
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if u.id == admin.id or u.email == ADMIN_EMAIL:
        raise HTTPException(status_code=400, detail="No puedes eliminar tu propia cuenta ni la del administrador principal")
    # SQLite puede reutilizar el id: se desvincula para que otra cuenta nunca herede estos datos
    for model in (Movimiento, Producto):
        db.query(model).filter(model.user_id == u.id).update(
            {"usuario_email": func.coalesce(model.usuario_email, u.email), "user_id": None}, synchronize_session=False)
    db.delete(u)
    db.commit()
    return {"ok": True}


@app.post("/api/admin/cambiar-password")
def admin_cambiar_password(data: CambiarPasswordIn, admin: Usuario = Depends(require_admin), db: Session = Depends(get_db)):
    """Cambia la contraseña del usuario indicado en `email` o, si no se indica, la propia."""
    email = (data.email or "").strip().lower()
    u = db.query(Usuario).filter(Usuario.email == email).first() if email else admin
    if not u:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    u.password_hash = hash_password(_validar_password(data.password))
    db.commit()
    db.refresh(u)
    resp = {"ok": True, "mensaje": f"Contraseña de {u.email} actualizada"}
    if u.id == admin.id:
        resp["token"] = crear_token(u)
    return resp


@app.post("/api/admin/borrar-datos-usuarios")
def admin_borrar_datos(admin: Usuario = Depends(require_admin), db: Session = Depends(get_db)):
    db.query(Movimiento).delete()
    db.query(Producto).delete()
    db.commit()
    return {"ok": True, "mensaje": "Todos los datos de usuarios fueron eliminados"}


# ====================== RUC (PARAGUAY) ======================
def calcular_dv_set(numero: str) -> str:
    """Dígito verificador oficial de la SET (módulo 11)."""
    total, k = 0, 2
    for ch in reversed(numero):
        if k > 11:
            k = 2
        total += int(ch) * k
        k += 1
    resto = total % 11
    return str(11 - resto) if resto > 1 else "0"


def _items_turuc(data) -> list:
    if isinstance(data, list):
        return data
    if not isinstance(data, dict):
        return []
    interno = data.get("data")
    if isinstance(interno, dict):
        if isinstance(interno.get("contribuyentes"), list):
            return interno["contribuyentes"]
        return [interno]
    if isinstance(interno, list):
        return interno
    return [data]


def _buscar_contribuyente(base_num: str) -> Optional[dict]:
    q = urllib.parse.quote(base_num)
    for url in (
        f"https://turuc.com.py/api/contribuyente/search?search={q}",
        f"https://turuc.com.py/api/contribuyente?ruc={q}",
    ):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                items = _items_turuc(json.loads(resp.read().decode("utf-8", errors="ignore")))
        except Exception:
            continue
        for it in items:
            if not isinstance(it, dict):
                continue
            # Coincidencia exacta: "1234" no debe traer los datos de "51234"
            doc = re.sub(r"[^0-9\-]", "", str(it.get("ruc") or it.get("documento") or it.get("doc") or ""))
            nombre = str(it.get("razonSocial") or it.get("nombre") or "").strip()
            if doc.split("-")[0] == base_num and nombre:
                return {
                    "nombre": nombre,
                    "estado": str(it.get("estado") or "ACTIVO").strip(),
                    "direccion": str(it.get("direccion") or it.get("domicilio") or "").strip(),
                }
    return None


@app.get("/api/ruc/consultar")
def consultar_ruc(q: str):
    partes = re.sub(r"[^0-9A-Za-z\-]", "", q or "").split("-")
    base_num = re.sub(r"[^0-9]", "", partes[0])
    dv_ingresado = partes[1] if len(partes) > 1 and partes[1] else None
    if not base_num or len(base_num) > 12:
        raise HTTPException(status_code=400, detail="Número de documento inválido")

    dv = calcular_dv_set(base_num)
    ruc = f"{base_num}-{dv}"
    dv_ok = dv_ingresado is None or dv_ingresado == dv
    dato = _buscar_contribuyente(base_num)
    if dato:
        return {"encontrado": True, "ruc": ruc, "dv_valido": dv_ok, **dato, "fuente": "SET / TuRUC"}
    # Sin respuesta del padrón: se devuelve al menos la validación matemática del DV
    return {
        "encontrado": True, "solo_dv": True, "ruc": ruc, "dv_valido": dv_ok, "nombre": "", "direccion": "",
        "estado": f"DV válido ({ruc})" if dv_ok else f"DV incorrecto: corresponde {ruc}",
        "fuente": "Cálculo SET"
    }


@app.get("/api/ruc/{ruc_ci}")
def consultar_ruc_simple(ruc_ci: str):
    d = consultar_ruc(ruc_ci)
    return {"ok": bool(d["nombre"]), "nombre": d["nombre"], "direccion": d["direccion"]}


# ====================== COTIZACIÓN MAXICAMBIOS ======================
_MC_CACHE = {"ts": 0, "data": None, "fallo": 0}
_MC_BACKUP_FILE = os.path.join(DATA_DIR, "maxicambios_ultimo.json")

def _cargar_respaldo_mc():
    try:
        if os.path.exists(_MC_BACKUP_FILE):
            with open(_MC_BACKUP_FILE, "r", encoding="utf-8") as fh:
                d = json.load(fh)
                if isinstance(d, dict) and d.get("monedas"):
                    return d
    except Exception:
        pass
    return None

def _guardar_respaldo_mc(payload: dict):
    try:
        os.makedirs(os.path.dirname(_MC_BACKUP_FILE), exist_ok=True)
        with open(_MC_BACKUP_FILE, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
    except Exception:
        pass

def _limpiar_txt_mc(s: str) -> str:
    txt = re.sub(r"<[^>]+>", " ", s)
    return html_lib.unescape(re.sub(r"\s+", " ", txt)).strip()

def _parse_maxicambios_html(raw_html: str):
    actualizado_txt = ""
    m_act = re.search(
        r"(?:[ÚU]ltima\s+actualizaci[oó]n|Actualizado|Cotizaciones\s+del\s+d[ií]a)[^0-9A-Za-z]{0,30}([^<\n]{4,45})",
        raw_html,
        flags=re.I,
    )
    if m_act:
        actualizado_txt = _limpiar_txt_mc(m_act.group(1))

    monedas = []
    vistas = set()

    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", raw_html, flags=re.I | re.S)
    for tr in rows:
        cols = [
            _limpiar_txt_mc(c)
            for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", tr, flags=re.I | re.S)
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
            if re.search(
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
        bloques = re.findall(
            r"(D[Oó]lar|Peso\s*Ar(?:gentino)?|Real|Peso\s*Uy|Euro|Libra|Yen|Franco|Sol)[^\d]{0,120}?(\d[\d.,]*)[^\d]{1,40}?(\d[\d.,]*)",
            raw_html,
            flags=re.I | re.S,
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
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
            "Accept-Language": "es-PY,es;q=0.9",
        },
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        return resp.read().decode("utf-8", errors="ignore")

@app.get("/api/cotizacion/bcp")
@app.get("/api/cotizacion/maxicambios")
def obtener_cotizacion_maxicambios(forzar: bool = False):
    ahora = time.time()
    if not forzar and _MC_CACHE["data"] and (ahora - _MC_CACHE["ts"] < 900):
        return _MC_CACHE["data"]

    base_url = "https://www.maxicambios.com.py/"
    actualizado_txt = ""
    monedas = []

    try:
        if ahora - _MC_CACHE["fallo"] < 60:
            raise RuntimeError("MaxiCambios no respondió hace menos de un minuto")
        _MC_CACHE["fallo"] = ahora  # se limpia si esta consulta sale bien
        raw_main = _fetch_html_mc(base_url)
        actualizado_txt, monedas = _parse_maxicambios_html(raw_main)

        if not monedas:
            for m_ifr in re.findall(r"<iframe[^>]+src=[\"\x27]([^\"\x27]+)[\"\x27]", raw_main, flags=re.I):
                ifr_url = urllib.parse.urljoin(base_url, m_ifr)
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
            _MC_CACHE["fallo"] = 0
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
