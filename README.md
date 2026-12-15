# Hub Recsa

[Entrar al Hub](https://marcelojopia.github.io/hub-recsa/) · [Abrir el optimizador](https://marcelojopia.github.io/hub-recsa/optimizador/)

## Uso diario

- Inicia sesión con tu cuenta de Supabase. En Inicio puedes abrir una etapa, revisar entregas o ir a las listas de compra pendientes.
- Usa **Ctrl + K** o **⌘ + K** para buscar un proyecto por nombre, dirección o cliente. La búsqueda acepta palabras en distinto orden y sin tildes.
- En Proyectos puedes arrastrar una tarjeta o cambiar su etapa en la ficha. La señal «Listo» permite indicar que se completó el trabajo sin iniciar la etapa siguiente.
- En Calendario puedes alternar entre días y semanas, desplegar procesos y filtrar por una etapa. El número de cada proyecto identifica su etapa actual.
- En Materiales puedes buscar por artículo o proyecto. El uso de archivos que muestra Inicio suma los tamaños registrados por el Hub y usa 1 GB como referencia. No representa la cuota real de otros servicios de la cuenta.
- En el optimizador puedes ingresar medidas o cargar una plantilla. Sin sesión los proyectos se guardan en el navegador. Con sesión se guardan en tu cuenta y puedes enviar al Hub una fila por tipo de plancha.

## Notificaciones

La campana reúne señales activas, altas de materiales de los últimos 30 días y atrasos de proyectos activos. Para mencionar a una o más personas, abre la ficha y elige **Señales y pendientes → Añadir → Etiquetar al equipo**. La mención identifica la cuenta en la descripción compartida de la señal. Es visible para el equipo.

Las cinco preferencias de Configuración se guardan en la cuenta de Supabase. Las lecturas se guardan por usuario en el navegador. La campana se actualiza con los cambios del taller, al abrirse y cada dos minutos mientras la pestaña está visible. Los atrasos usan la fecha de Santiago y el mismo calendario de etapas del Gantt. Listo silencia el atraso de la etapa actual.

## Desarrollo y pruebas

El sitio funciona con HTML, CSS y JavaScript en GitHub Pages, sin compilación. Sirve la carpeta por HTTP. Para ensayar escrituras usa un entorno de prueba, ya que `supabase-client.js` conecta con el servicio del taller.

`hub.js` gestiona la sesión y las rutas. `ui.js` reúne búsquedas, diálogos, estados de carga y consultas por páginas. Cada sección tiene su propio controlador. El cálculo y la agrupación de planchas residen en `optimizador/cuts.js`.

Ejecuta `node --test tests/recsa.test.cjs` con Node 20 o superior para probar las funciones sin conectarte a la base. Para publicar, actualiza la versión en la barra lateral, los enlaces a recursos y la referencia al archivo de iconos. Comprueba la versión en escritorio y teléfono.

Esta actualización usa el esquema existente. La carpeta `supabase` contiene los scripts de instalación y la función de administración del equipo. Mantén las credenciales de administración fuera del sitio público.

## Recursos

- [Inter](https://rsms.me/inter/) de Rasmus Andersson, distribuida por Fontsource bajo la [licencia SIL OFL](assets/LICENSE).
- [Bootstrap Icons](https://icons.getbootstrap.com/) bajo la [licencia MIT](assets/bootstrap-icons-LICENSE.txt).

## Respaldo

[Versión anterior al Hub](https://github.com/MarceloJopia/hub-recsa/tree/backup/antes-mvp-2026-12-01).
