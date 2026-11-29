# Club De Fútbol - Sistema web de reservas de canchas de fútbol 5

Implementación del documento *Requerimientos - Reservas de canchas de fútbol 5* (Taller de Tecnología, modelo en cascada).
HTML5 + CSS3 + JavaScript puro. Sin frameworks, sin dependencias, sin CDN, sin build.

## Ejecutar

- **Local (Windows):** abrir `index.html` con doble clic en Chrome, Firefox o Edge.
- **Vercel:** importar el repositorio con *Framework Preset: Other*, sin comando de build ni directorio de salida (se sirve la raíz).

## Usuarios de demostración (datos ficticios)

Los clientes entran con **DNI y PIN de 4 números**. El personal entra desde el enlace *Ingreso del personal* (al pie de la página, o `index.html#personal`) con usuario y contraseña.

| Rol | Ingreso | Clave |
|---|---|---|
| Cliente (con saldo a favor) | DNI `30111222` | PIN `1234` |
| Cliente (con saldo a favor y turno fijo) | DNI `30222333` | PIN `1234` |
| Cliente con DNI sin verificar | DNI `40333444` | PIN `1234` |
| Cliente bloqueado | DNI `39444555` | PIN `1234` |
| Empleado | usuario `empleado` | `Empleado123` |
| Administrador | usuario `admin` | `Admin123` |

También se puede crear un cliente nuevo desde *Reservar* o *Mis reservas* (nombre, apellido, DNI, teléfono y PIN).

## Qué hace cada rol

- **Cliente:** ve la grilla de turnos sin iniciar sesión, con el precio de cada horario. Reserva aceptando la política de cancelación, paga la seña (Mercado Pago simulado) con cuenta regresiva del plazo, comparte la reserva por WhatsApp con el precio por jugador, la agrega al calendario y la repite la semana siguiente. En *Mis reservas* ve sus avisos, cancela (con la consecuencia sobre la seña explicada antes), maneja sus listas de espera y su saldo a favor, y puede activar las notificaciones del navegador. La sesión queda abierta en el dispositivo.
- **Empleado:** agenda del día en grilla por cancha y horario, con un color, un ícono y un texto por estado. Desde cada turno: cobra el saldo (efectivo, transferencia o Mercado Pago), marca presente o ausente, verifica el DNI la primera vez, escribe al cliente por WhatsApp, cancela a pedido del cliente y restablece el PIN. Desde un turno libre carga reservas telefónicas, de WhatsApp o presenciales (también turnos fijos). Suspende canchas descubiertas por lluvia y levanta la suspensión si para de llover. Si se equivoca al marcar presente o ausente, lo corrige el mismo día (se anula el cobro y vuelve el saldo a favor usado). Lista de turnos fijos y de clientes.
- **Administrador:** lo del empleado, más canchas (alta, modificación, baja y reactivación), tarifas, horarios, bloqueos, reportes, bloqueo de clientes y cuentas del personal (alta, modificación, baja y reactivación).

El botón Atrás del navegador vuelve a la sección anterior del sitio.

## Reglas que aplica el sistema

- Cada turno dura una hora (RN01). La seña es el 50 % y se paga solo en línea (RN03).
- Plazo de la seña: lo fija el administrador y se cuenta desde que se crea la reserva. En los turnos fijos vence 24 h antes de cada turno (RF06).
- Un cliente puede tener una sola reserva sin pagar a la vez, sin contar las de turnos fijos. Con el DNI sin verificar, una sola reserva futura (RF06, RF16).
- Cancelación: con 24 h o más la seña queda a favor; con menos, se pierde; sin seña pagada, sin cargo. Si cancela el complejo (lluvia, mantenimiento), la seña queda siempre a favor y se avisa al cliente (RF07, RN04).
- Turno fijo: vigente hasta que se da de baja. El sistema mantiene creadas las reservas de las próximas 4 semanas y genera la siguiente cada semana, con el precio vigente (RF13).
- Lista de espera: cuando un turno ocupado se libera, se avisa a todos los anotados y se lo queda el primero que reserva (RF22).
- Los turnos de las 00:00 pertenecen a la jornada del día anterior (RF02, RF05).
- PIN y contraseñas con hash; 5 intentos fallidos bloquean el ingreso 15 minutos (RNF04).

## Simulaciones

Mercado Pago está **simulado** (primera versión): no se conecta con ningún servicio externo ni se piden datos de tarjeta. El sistema **no envía correos ni SMS**: los avisos se ven en *Mis reservas* y, si el cliente lo permite, como notificaciones del navegador. WhatsApp solo se abre con el mensaje ya escrito.

## Persistencia y limitaciones

- Los datos se guardan en `localStorage`: quedan solo en ese navegador y dispositivo. **También al publicarlo en Vercel:** cada visitante tiene sus propios datos y no se comparten ni se sincronizan.
- PIN y contraseñas se guardan con hash (PBKDF2-HMAC-SHA256, sal aleatoria, 10.000 iteraciones), nunca en texto plano. Al no haber servidor, los permisos se controlan solo en el navegador y quien abra las herramientas de desarrollo puede ver o modificar `localStorage`. No es seguridad real: para eso hace falta un servidor. Los usuarios de demostración son públicos en este README.
- Para volver a los datos de demostración: consola del navegador (F12) y `localStorage.clear(); location.reload()`.

## Decisiones de implementación (donde el documento no precisa)

- Atributos técnicos agregados al modelo: `Cancha.activa` (baja lógica), `Reserva.creada_en` (plazo de la seña), `Reserva.canal`, `Reserva.cancelada_por` (cliente o complejo), `Reserva.politica_aceptada` (RF23), `Personal.activo`, y en `Cliente` y `Personal` los intentos fallidos de ingreso; en `Cliente`, también la fecha de consentimiento de datos.
- El uso del saldo a favor se registra como un pago propio con medio "saldo a favor" (casos de uso 9.4 y 9.5).
- Las reservas que no hizo el cliente desde la página (cargadas por el personal, de turnos fijos o repetidas con un botón) piden aceptar la política de cancelación al pagar la seña (RF23).
- Una reserva pendiente se libera al vencer el plazo o cuando empieza el turno.
- Al dar de baja un turno fijo, las reservas sin seña se liberan y las confirmadas siguen la política de 24 horas.
- El reporte de cancelaciones y ausencias por cliente no cuenta las suspensiones del complejo.
- Baja de cancha: no se permite si tiene reservas futuras activas o turnos fijos vigentes.
- Ingresos: dinero cobrado (señas y saldos); el saldo a favor aplicado no cuenta como ingreso nuevo. Ocupación: turnos confirmados, jugados o con ausencia.
- El administrador puede quitar un bloqueo (para corregir errores); si alguien estaba en lista de espera de ese turno, se le avisa.
