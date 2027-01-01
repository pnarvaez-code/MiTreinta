import importlib
import os
import sqlite3
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def cargar_app(monkeypatch, carpeta, **env):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{carpeta}/t.db")
    for k in ("SECRET_KEY", "ADMIN_EMAIL", "ADMIN_PASSWORD"):
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    sys.modules.pop("main", None)
    return importlib.import_module("main")


@pytest.fixture
def main(monkeypatch, tmp_path):
    m = cargar_app(monkeypatch, tmp_path, ADMIN_PASSWORD="admin-123")
    monkeypatch.setattr(m, "_buscar_contribuyente", lambda n: None)
    return m


@pytest.fixture
def c(main):
    return TestClient(main.app)


def entrar(c, nombre):
    r = c.post("/api/auth/register", json={"nombre": nombre, "email": f"{nombre}@x.com", "password": "secreta"})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


def admin(c, clave="admin-123"):
    r = c.post("/api/auth/login", json={"email": "miki@miki.com", "password": clave})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


def vender(c, h, **extra):
    r = c.post("/api/movimientos", headers=h, json={"tipo": "venta", "concepto": "x", "monto": 1000, **extra})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_sin_token_no_hay_acceso(c):
    h = entrar(c, "ana")
    mid = vender(c, h)
    falso = {"X-User-Email": "ana@x.com", "X-User-Id": "1", "X-User-Role": "admin"}
    assert c.get("/api/resumen", headers=falso).status_code == 401
    assert c.get("/api/productos", headers=falso).status_code == 401
    assert c.patch(f"/api/movimientos/{mid}", json={"monto": 1}, headers=falso).status_code == 401
    assert c.patch(f"/api/movimientos/{mid}/saldar", headers=falso).status_code == 401
    assert c.delete(f"/api/movimientos/{mid}", headers=falso).status_code == 401
    assert c.post("/api/admin/borrar-datos-usuarios", headers=falso).status_code == 401


def test_una_cuenta_no_toca_los_datos_de_otra(c):
    ana, beto = entrar(c, "ana"), entrar(c, "beto")
    mid = vender(c, ana)
    pid = c.post("/api/productos", headers=ana, json={"nombre": "p", "precio_venta": 5, "stock": 9}).json()["id"]
    suplanta = {**beto, "X-User-Email": "ana@x.com"}
    assert c.get("/api/resumen", headers=suplanta).json()["movimientos"] == []
    assert c.patch(f"/api/movimientos/{mid}", json={"monto": 1}, headers=beto).status_code == 404
    assert c.delete(f"/api/movimientos/{mid}", headers=beto).status_code == 404
    assert c.delete(f"/api/productos/{pid}", headers=beto).status_code == 404
    assert c.post("/api/movimientos", headers=beto, json={"tipo": "venta", "concepto": "x", "monto": 1, "producto_id": pid}).status_code == 404
    assert c.get("/api/productos", headers=ana).json()[0]["stock"] == 9


def test_fecha_elegida_y_zona_horaria(c):
    h = entrar(c, "ana")
    vender(c, h, fecha="2026-03-01T22:30:00-03:00", notas="cuota 1")
    m = c.get("/api/resumen", headers=h).json()["movimientos"][0]
    assert m["fecha"] == "2026-03-02T01:30:00+00:00" and m["notas"] == "cuota 1"
    vender(c, h)
    assert c.get("/api/resumen", headers=h).json()["movimientos"][0]["fecha"].endswith("+00:00")


def test_validaciones_y_tipo_ingreso(c):
    h = entrar(c, "ana")
    for malo in ({"monto": 0}, {"monto": -5}, {"tipo": "otro"}, {"concepto": ""}, {"cantidad": 0}):
        assert c.post("/api/movimientos", headers=h, json={"tipo": "venta", "concepto": "x", "monto": 1, **malo}).status_code == 422
    mid = vender(c, h)
    assert c.patch(f"/api/movimientos/{mid}", headers=h, json={"tipo": "ingreso", "monto": 700, "concepto": None}).status_code == 200
    r = c.get("/api/resumen", headers=h).json()
    assert r["ingresos"] == 700 and r["movimientos"][0]["tipo"] == "venta" and r["movimientos"][0]["concepto"] == "x"


def test_stock_acompana_altas_ediciones_y_bajas(c):
    h = entrar(c, "ana")
    pid = c.post("/api/productos", headers=h, json={"nombre": "p", "precio_venta": 5, "stock": 10}).json()["id"]
    stock = lambda: c.get("/api/productos", headers=h).json()[0]["stock"]
    mid = vender(c, h, producto_id=pid, cantidad=3)
    assert stock() == 7
    c.patch(f"/api/movimientos/{mid}", headers=h, json={"cantidad": 5})
    assert stock() == 5
    c.patch(f"/api/movimientos/{mid}", headers=h, json={"monto": 50})
    assert stock() == 5
    c.delete(f"/api/movimientos/{mid}", headers=h)
    assert stock() == 10
    mid = vender(c, h, producto_id=pid, cantidad=15)  # más de lo que hay
    assert stock() == 0
    c.delete(f"/api/movimientos/{mid}", headers=h)
    assert stock() == 10


def test_tienda_publica(c):
    h = entrar(c, "ana")
    c.post("/api/productos", headers=h, json={"nombre": "p", "precio_venta": 5, "precio_costo": 2, "stock": 1})
    cod = c.get("/api/tienda-codigo", headers=h).json()["codigo"]
    assert c.get("/api/tienda-codigo", headers=h).json()["codigo"] == cod
    prods = c.get(f"/api/tienda/{cod}").json()
    assert prods[0]["nombre"] == "p" and "precio_costo" not in prods[0]
    assert c.get("/api/tienda/nada").status_code == 404


def test_cambiar_clave_afecta_al_usuario_elegido(c):
    ana, adm = entrar(c, "ana"), admin(c)
    r = c.post("/api/admin/cambiar-password", headers=adm, json={"password": "nueva123", "email": "ana@x.com"})
    assert r.status_code == 200 and "token" not in r.json()
    assert c.post("/api/auth/login", json={"email": "ana@x.com", "password": "nueva123"}).status_code == 200
    admin(c)  # la del administrador no cambió
    assert c.get("/api/auth/me", headers=ana).status_code == 401  # la sesión vieja de ana se cerró
    assert c.post("/api/admin/cambiar-password", headers=adm, json={"password": "abc"}).status_code == 400
    nueva = c.post("/api/admin/cambiar-password", headers=adm, json={"password": "otra-clave"}).json()["token"]
    assert c.get("/api/auth/me", headers={"Authorization": "Bearer " + nueva}).status_code == 200


def test_cambio_de_correo_conserva_los_datos(c):
    ana, adm = entrar(c, "ana"), admin(c)
    vender(c, ana)
    uid = c.get("/api/auth/me", headers=ana).json()["id"]
    assert c.patch(f"/api/admin/usuarios/{uid}", headers=adm, json={"email": "ana2@x.com"}).status_code == 200
    assert len(c.get("/api/resumen", headers=ana).json()["movimientos"]) == 1


def test_permisos_de_admin_y_cuenta_eliminada(c):
    ana, adm = entrar(c, "ana"), admin(c)
    vender(c, ana)
    assert c.get("/api/admin/usuarios", headers=ana).status_code == 403
    principal = next(u for u in c.get("/api/admin/usuarios", headers=adm).json() if u["principal"])
    assert c.patch(f"/api/admin/usuarios/{principal['id']}", headers=adm, json={"rol": "usuario"}).status_code == 400
    assert c.delete(f"/api/admin/usuarios/{principal['id']}", headers=adm).status_code == 400
    uid = c.get("/api/auth/me", headers=ana).json()["id"]
    assert c.delete(f"/api/admin/usuarios/{uid}", headers=adm).status_code == 200
    assert c.get("/api/resumen", headers=ana).status_code == 401
    beto = entrar(c, "beto")  # reutiliza el id
    assert c.get("/api/auth/me", headers=beto).json()["id"] == uid
    assert c.get("/api/resumen", headers=beto).json()["movimientos"] == []
    assert c.get("/api/resumen", headers=ana).status_code == 401


def test_ruc(c, main):
    assert main.calcular_dv_set("80000519") == "8"
    r = c.get("/api/ruc/consultar", params={"q": "80000519-1"}).json()
    assert r["dv_valido"] is False and r["ruc"] == "80000519-8"
    assert c.get("/api/ruc/consultar", params={"q": "abc"}).status_code == 400


def test_ruc_exige_coincidencia_exacta(monkeypatch, tmp_path):
    m = cargar_app(monkeypatch, tmp_path)

    class Resp:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b'{"data":{"contribuyentes":[{"ruc":"51234-5","razonSocial":"OTRO"},{"doc":"1234","ruc":"1234-3","razonSocial":"CORRECTO"}]}}'

    monkeypatch.setattr(m.urllib.request, "urlopen", lambda *a, **k: Resp())
    assert m._buscar_contribuyente("1234")["nombre"] == "CORRECTO"


def test_base_antigua_se_migra_sin_perder_datos(monkeypatch, tmp_path):
    db = sqlite3.connect(tmp_path / "t.db")
    db.executescript("""
      CREATE TABLE usuarios (id INTEGER PRIMARY KEY, nombre VARCHAR NOT NULL, email VARCHAR NOT NULL, password_hash VARCHAR NOT NULL, rol VARCHAR, creado_en DATETIME);
      CREATE TABLE productos (id INTEGER PRIMARY KEY, rubro VARCHAR, nombre VARCHAR NOT NULL, precio_venta FLOAT NOT NULL, precio_costo FLOAT, stock INTEGER);
      CREATE TABLE movimientos (usuario_email VARCHAR, user_id INTEGER, id INTEGER PRIMARY KEY, rubro VARCHAR, tipo VARCHAR NOT NULL, concepto VARCHAR NOT NULL,
        monto FLOAT NOT NULL, metodo_pago VARCHAR, pagado BOOLEAN, cliente VARCHAR, producto_id INTEGER, cantidad INTEGER, fecha DATETIME);
    """)
    for i, (tipo, monto) in enumerate([("venta", 100), ("ingreso", 50), ("gasto", -30)], 1):
        db.execute("INSERT INTO movimientos VALUES ('jefe@x.com',1,?,'Productos',?,'c',?,'Efectivo',1,NULL,NULL,1,'2026-05-01 12:00:00.000000')", (i, tipo, monto))
    db.commit()
    m = cargar_app(monkeypatch, tmp_path)
    s = m.SessionLocal()
    s.query(m.Usuario).delete()
    s.add(m.Usuario(nombre="Jefe", email="jefe@x.com", password_hash=m.hash_password("federico"), rol="admin"))
    s.commit()
    s.close()
    m = cargar_app(monkeypatch, tmp_path)  # segundo arranque: no recrea miki@miki.com
    c = TestClient(m.app)
    r = c.post("/api/auth/login", json={"email": "jefe@x.com", "password": "federico"}).json()
    assert r["cambiar_clave"] is True
    h = {"Authorization": "Bearer " + r["token"]}
    d = c.get("/api/resumen", headers=h).json()
    assert (d["ingresos"], d["egresos"], d["utilidad"]) == (150, 30, 120)
    assert [u["email"] for u in c.get("/api/admin/usuarios", headers=h).json()] == ["jefe@x.com"]
    assert (tmp_path / "secret_key").stat().st_mode & 0o077 == 0


def test_cors_desde_github_pages(c):
    r = c.options("/api/auth/login", headers={"Origin": "https://pnarvaez-code.github.io", "Access-Control-Request-Method": "POST",
                                              "Access-Control-Request-Headers": "content-type,authorization"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "*"
