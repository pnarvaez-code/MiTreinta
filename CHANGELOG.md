# Historial de cambios

## 3.0 — Corrección general

### Seguridad
- **Cualquiera podía leer, modificar o borrar datos de otra cuenta.** El servidor confiaba en la cabecera `X-User-Email` y varias rutas no pedían sesión. Ahora la identidad sale solo del token firmado y cada cuenta accede únicamente a lo suyo.
- La clave que firma las sesiones y la contraseña del administrador estaban escritas en el código. Ahora la clave se configura o se genera sola, y las instalaciones nuevas ya no usan una contraseña conocida.
- Las sesiones vencen a los 30 días y se cierran al cambiar la contraseña.
- Al salir se borran de la pantalla y la memoria los datos de la cuenta. Clientes, cotizaciones y fotos se guardan separados por cuenta en cada dispositivo.
- El traductor recibía nombres de clientes y conceptos; ahora solo recibe los textos fijos de la app.

### GitHub Pages
- No se podía iniciar sesión: la app buscaba el servidor en `github.io`. Ahora detecta dónde está abierta.
- Logos, bancos y tienda usaban rutas que no existen bajo `/MiTreinta/`.
- `docs/` y `frontend/` son iguales; se sincronizan con `scripts/publicar-docs.sh`.

### Movimientos
- El botón **Editar** fallaba, y en algunos casos decía "guardado" sin haber guardado.
- La fecha elegida al registrar se ignoraba, y las horas se mostraban en UTC en lugar de la hora local.
- Editar podía guardar montos negativos o tipos que no sumaban en los totales. Los registros afectados se corrigen al actualizar.
- Editar o borrar una venta o compra ajusta el stock. No se aplica a movimientos anteriores a esta versión.
- Exportar a Excel y PDF decía siempre que no había movimientos. Ahora exporta lo que se ve con los filtros aplicados.
- "+ Registrar movimiento" del menú lateral abría un editor vacío.

### Inventario
- El catálogo visual y las fotos no funcionaban por un error de sintaxis.
- El aviso al borrar mostraba "undefined".

### Clientes
- Crear cliente no guardaba teléfono, banco, alias ni titular.
- La ventana de edición no se cerraba, y cambiar el nombre dejaba los movimientos con el nombre anterior.
- Los nombres con apóstrofo (O'Higgins) rompían los botones.
- La búsqueda por RUC podía traer los datos de otro contribuyente con un número parecido.

### Tienda virtual
- El catálogo estaba siempre vacío. Cada negocio tiene ahora su propio link, que no muestra los costos.

### Inicio y estadísticas
- Los gastos mensuales y anuales daban siempre 0, y el filtro por año no hacía nada.
- El período elegido no se resaltaba.
- La carga rápida de heladería decía "registrado" aunque hubiera fallado.
- "Conectado" se mostraba aunque el servidor no respondiera.

### Usuarios
- **Clave** cambiaba la contraseña del administrador en lugar de la del usuario elegido.
- Cambiar el correo de un usuario le hacía perder sus movimientos y productos.

### Rendimiento y despliegue
- La página pesaba 2 MB, la mitad en un script oculto en base64. Ahora pesa unos 60 KB más 170 KB de scripts legibles.
- Se quitaron más de diez procesos que recorrían la página varias veces por segundo.
- Docker sirve la carpeta `frontend/` completa; antes faltaban los logos de bancos.
- Se agregaron pruebas automáticas del backend (`backend/tests`).
