# Club De Fútbol - Sistema web de reservas de canchas de fútbol 5

Implementación del documento *Requerimientos - Reservas de canchas de fútbol 5* (Taller de Tecnología, modelo en cascada).
HTML5 + CSS3 + JavaScript puro. Sin frameworks, sin dependencias, sin CDN, sin build.

## Ejecutar

- **Local (Windows):** abrir `index.html` con doble clic en Chrome, Firefox o Edge.
- **Vercel:** importar el repositorio con *Framework Preset: Other*, sin comando de build ni directorio de salida (se sirve la raíz).

## Usuarios de demostración (datos ficticios)

| Rol | Usuario o correo | Contraseña |
|---|---|---|
| Cliente | `cliente1@demo.local` | `Cliente123` |
| Cliente (con saldo a favor) | `cliente2@demo.local` | `Cliente123` |
| Empleado | `empleado` | `Empleado123` |
| Administrador | `admin` | `Admin123` |

También se puede registrar un cliente nuevo desde la pestaña "Registrarme".

## Qué hace cada rol

- **Cliente:** reservar (fecha, cancha y horario, confirmar, pagar seña), ver canchas y precios, Mis reservas (pagar seña, cancelar), saldo a favor, correos simulados.
- **Empleado:** agenda del día (cobrar saldo, presente o ausente), disponibilidad y carga de reservas telefónicas, de WhatsApp o presenciales a clientes ya registrados (búsqueda por nombre o teléfono), turnos fijos.
- **Administrador:** lo del empleado, más canchas (alta, modificación, baja), tarifas, horarios y duración, bloqueos por mantenimiento y reportes.

## Parámetros configurables por el administrador (RF12)

Horario de apertura y cierre, duración de los turnos, **hora de inicio de la franja nocturna**, **plazo para pagar la seña** y precios por cancha, día y franja.
Los valores iniciales (apertura 10:00, cierre 01:00, turnos de 60 minutos, nocturna desde las 20:00, plazo de 60 minutos) y los precios son de demostración y se pueden cambiar en la aplicación.

## Simulaciones

Mercado Pago y el envío de correos son **simulados** (primera versión): no se conecta con ningún servicio externo ni se piden datos de tarjeta. Los correos se ven en "Mis correos" (cliente) y "Correos simulados" (administrador).

## Persistencia y limitaciones

- Los datos se guardan en `localStorage`: quedan solo en ese navegador y dispositivo. **También al publicarlo en Vercel:** cada visitante tiene sus propios datos y no se comparten ni se sincronizan.
- Las contraseñas se guardan con hash (PBKDF2-HMAC-SHA256, sal aleatoria, 10.000 iteraciones), nunca en texto plano. Al no haber servidor, los permisos por rol se controlan solo en el navegador y quien abra las herramientas de desarrollo puede ver o modificar `localStorage`. No es seguridad real: para eso hace falta un servidor. Además, los usuarios de demostración son públicos en este README.
- Para volver a los datos de demostración: consola del navegador (F12) y `localStorage.clear(); location.reload()`.

## Decisiones de implementación (donde el documento no precisa)

- Atributos técnicos agregados al modelo, sin quitar ninguno: `Cancha.activa` (baja lógica), `Reserva.creada_en` (plazo de la seña), `Reserva.canal`, `Pago.saldo_aplicado` (parte pagada con saldo a favor; `Pago.monto` es el dinero realmente cobrado).
- Una reserva pendiente se libera al vencer el plazo o cuando empieza el turno.
- El horario 00:00 a 01:00 pertenece a la jornada del día anterior.
- Turno fijo: se genera una reserva por semana hasta la fecha elegida (el modelo no tiene campo de fecha de fin). Al baja, las pendientes pasan a Liberada y las confirmadas siguen la política de 24 horas. Como cada reserva nace pendiente de seña, se libera si el cliente no paga a tiempo (misma regla RF06).
- Baja de cancha: no se permite si tiene reservas futuras pendientes o confirmadas.
- Ingresos: dinero cobrado (señas y saldos); el saldo a favor aplicado no cuenta como ingreso nuevo. Ocupación: turnos confirmados, realizados o ausentes.
- Se puede quitar un bloqueo (para corregir errores).
