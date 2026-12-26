# OBD2 Garage 🚗🔧

> **Herramienta de diagnóstico OBD2** para talleres y usuarios finales. Compatible con adaptadores **ELM327** (Bluetooth/USB), lectura y borrado de DTCs, reportes en **español**, y **PWA instalable** en GitHub Pages. Ideal para mecánicos, aficionados y propietarios de vehículos que buscan diagnósticos rápidos y gratuitos.

> Con OBD2 Garage puedes diagnosticar tu vehículo sin instalar software costoso, generar informes claros en español y acceder a la herramienta desde cualquier navegador o móvil gracias a su **PWA en GitHub Pages**. Ahorra tiempo y dinero en el diagnóstico de fallos del motor, la lectura de códigos de error y la generación de reportes de reparación paso a paso.

Este repositorio nace como un escáner OBD2/KWP2000 y evoluciona hacia esa visión. El motor de diagnóstico soporta tanto el protocolo estándar **OBD2** (Mode 01-0A) como el protocolo **KWP2000** (ISO 14230-4) mediante inicializaciones específicas y perfiles de ECU optimizados. El plan de producto, el esquema de datos y el contrato de sincronización están en [`docs/ARQUITECTURA_SAAS.md`](docs/ARQUITECTURA_SAAS.md).

---

## 🌟 Características Principales

- **Conexión Serial/COM:** Detección automática y selección interactiva de los puertos serie y COM (Bluetooth SPP).
- **Soporte KWP2000 Completo:**
  - Inicialización rápida (Fast Init, `ATSP5`) e inicialización de 5 baudios (`ATSP4`).
  - Direccionamiento físico de ECU configurable mediante cabeceras personalizadas (Headers).
  - Mantenimiento de la sesión con el keep-alive nativo del ELM327 (`AT WM <header> 3E`), que solo se envía con el bus libre y no choca con los comandos.
  - Cabeceras activadas (`ATH1`) y desentramado KWP propio con validación de checksum.
- **Perfiles de ECU Personalizados:**
  - Perfil **General** (`GENERAL`, el que se elige por defecto): detección automática de protocolo (`ATSP0`) con el catálogo de comandos OBD2 y KWP2000 estándar. Es el punto de partida para un vehículo de otra marca todavía sin calibrar.
  - Los perfiles específicos **heredan** del General (`extends: 'GENERAL'`) y solo declaran lo suyo: protocolo, cabecera, sesiones, bloques de datos y comandos verificados.
  - Incluye un perfil preconfigurado para la ECU **Siemens VDO SIM2K-33** (motor de gasolina SAIC Wuling 2008), con cabeceras `81 11 F1` y sesiones de diagnóstico avanzadas.
  - **Vehículos no soportados:** la PWA tiene un *modo captura* que graba cada comando y su respuesta (los fracasos también) y descarga un JSON para enviarlo al desarrollador. Con ese archivo se reproduce la ECU en el laboratorio (`tools/capture-lab/`) y se genera el perfil.
  - **Perfiles publicables:** un perfil calibrado puede publicarse como `ecu-catalog.json` (datos, sin código). La PWA lo descarga al arrancar y lo fusiona con el incluido en la app, así el usuario recupera su vehículo sin actualizar nada. Si no hay red, se usa la copia guardada o la de la app.
  - Bloque `2101` decodificado en posiciones fijas y calibrado con capturas reales (RPM, mariposa, MAP, temperatura del refrigerante, voltaje, estado del motor, sensor de oxígeno); además velocidad, corrección de mezcla e inyección marcados como "por calibrar".
  - Identificación de la ECU (servicio `1A`) a partir del directorio `1A81` que reporta la propia ECU; los campos sin programar se muestran como tales.
- **Lectura y Decodificación de Sensores:**
  - Lectura en tiempo real de RPM del motor, velocidad del vehículo, temperatura del refrigerante, carga del motor, posición de la mariposa, voltaje de la batería, nivel de combustible y tiempo de funcionamiento del motor.
  - Modo KWP de lectura de bloques de datos primarios y secundarios.
- **Gestión Avanzada de DTCs (Códigos de Error):**
  - Lectura mediante el Modo 03 estándar de OBD2 o a través de los Servicios KWP2000 18 (lectura por máscara de estado), 13 y 17.
  - Borrado seguro de códigos de error (Modo 04 de OBD2 o Servicio KWP 14).
  - **Base de Datos Local en Español:** Identifica la causa, explicación, soluciones recomendadas y riesgos asociados de cada código.
  - **Generación de Reportes HTML:** Exporta un reporte visual interactivo y auto-contenido con los fallos detectados y sus guías de reparación paso a paso.
- **Robustez y Auto-Recuperación:**
  - Recuperación ante `BUS INIT: ERROR`: espera 6 s de silencio en la línea K (para que la ECU cierre la sesión anterior) y reintenta.
  - Cierre limpio de la sesión KWP (`82`) al salir, para que el siguiente arranque conecte de inmediato.
  - Los comandos al puerto serie se envían en cola, uno a la vez.
- **Consola de Comandos Personalizados:** Envío directo de tramas hexadecimales personalizadas y comandos AT/OBD/KWP para depuración avanzada.
- **Panel web compartido:** mismo diseño en el servidor local, la PWA y el ESP32, con **interfaz en español o inglés**, sensores configurables, gráficas en vivo e históricas y velocidad de respaldo por GPS.
- **Escaneo de Servicios del Módulo:** Comprobación rápida para descubrir qué servicios específicos (OBD2/KWP/UDS) admite la ECU conectada.

---

## 📁 Estructura del Proyecto

Monorepo con *npm workspaces*: un núcleo independiente de la plataforma y una aplicación por plataforma (ver [docs/PROYECTOS_FUTUROS.md](docs/PROYECTOS_FUTUROS.md)).

- 📄 [**index.js**](index.js): punto de entrada de compatibilidad; `npm start` desde la raíz sigue abriendo la consola.
- 📁 **packages/core/** (`@obdii/core`): núcleo sin dependencias de Node ni del navegador.
  - 📄 [**elm327.js**](packages/core/src/elm327.js): motor del protocolo ELM327 / KWP2000. Cola de comandos, desentramado KWP con checksum, reinicios y auto-recuperación. Recibe un *transporte* (la forma de conectarse al adaptador) y un *logger* opcional.
  - 📄 [**ecu-profiles.js**](packages/core/src/ecu-profiles.js): perfiles de ECU (el genérico `GENERAL` y la SIM2K-33, que hereda de él) y fórmulas de decodificación de los bloques KWP.
  - 📄 [**obd2-commands.js**](packages/core/src/obd2-commands.js): comandos OBD2 estándar, PIDs y sus fórmulas de conversión, más los catálogos de comandos (`GENERAL_COMMANDS`, `KWP_SIM2K33_COMMANDS`) que cada perfil declara.
  - 📄 [**dtc-database.js**](packages/core/src/dtc-database.js): base de datos de códigos de error y plantilla del reporte HTML en español.
  - 📁 [**test/**](packages/core/test/): pruebas con un ELM327 + ECU simulados a partir de capturas reales del vehículo (`npm test`).
  - 📄 [**diagnostics.js**](packages/core/src/diagnostics.js): lógica de alto nivel (DTCs con su explicación, muestreo en tiempo real, identificación de la ECU) que devuelve JSON; la usan el servidor web y, más adelante, la PWA y la app Android.
  - 📄 [**alerts.js**](packages/core/src/alerts.js): motor de alertas (umbrales configurables, retardo, margen de salida, repetición de las críticas).
  - 📄 [**trip-log.js**](packages/core/src/trip-log.js): grabación de datos (registros compactos y exportación a CSV).
  - 📄 [**session.js**](packages/core/src/session.js): `ObdSession`, la sesión compartida (conexión, tiempo real con recuperación escalonada, borrado). La usan el servidor y la PWA.
  - 📄 [**sim-transport.js**](packages/core/src/sim-transport.js): ELM327 + ECU SIM2K-33 simulados con capturas reales, para pruebas y demostraciones sin el auto.
- 📁 **packages/serial-node/** (`@obdii/serial-node`): transporte para Node.js con `serialport` (puerto COM / Bluetooth SPP). Lo usan la consola y el servidor web.
- 📁 **packages/ui/** (`@obdii/ui`): interfaz web común, sin paso de compilación (HTML + CSS + JavaScript). Pantallas de conexión, tiempo real (con modo tablero), gráficas en vivo e históricas, códigos, ECU, grabación y registro. Módulos propios para idioma (`i18n.js`), preferencias de sensores (`display-config.js`, `sensor-settings.js`), GPS (`gps-speed.js`) y lectura de CSV (`csv-chart.js`).
- 📁 **packages/web-serial/** (`@obdii/web-serial`): transporte Web Serial para el navegador (Chrome / Edge; adaptador USB o Bluetooth emparejado).
- 📁 **apps/server/** (`@obdii/server`): servidor web local; se conecta al ELM327 y sirve la interfaz a todos los dispositivos de la red.
- 📁 **apps/shop-server/** (`@obd2/shop-server`): API SaaS del taller (Fase 3): multitenante por organización, roles, auditoría y SQLite sin dependencias. Ver [docs/ARQUITECTURA_SAAS.md](docs/ARQUITECTURA_SAAS.md).
- 📁 **packages/shop-core/** (`@obd2/shop-core`): núcleo de negocio del taller (roles, validación, UUID v7), compartido por el servidor y la futura PWA de taller.
- 📁 **apps/pwa/** (`@obdii/pwa`): app web instalable (PWA) que se conecta directo al ELM327 con Web Serial; se publica en GitHub Pages.
- 📁 **apps/cli/** (`@obdii/cli`): la aplicación de consola.
  - 📄 [**src/index.js**](apps/cli/src/index.js): menús interactivos, monitor en tiempo real, CSV y presentación con colores ANSI.
- 📁 [**firmware/esp32-elm327/**](firmware/esp32-elm327/README.md): firmware PlatformIO para un ESP32 que crea su propia red Wi-Fi, se conecta al ELM327 por Bluetooth y sirve el mismo panel OBD2 (`packages/ui`) con usuario y clave (fase 2). Simulador sin placa: `npm run esp32:mock`.
- 📄 [**docs/ESTADO_Y_PASOS.md**](docs/ESTADO_Y_PASOS.md): estado actual, instalación en Linux y pasos pendientes hasta terminar el proyecto.

---

## 🛠️ Requisitos e Instalación

### Requisitos Previos
1. **Node.js** v18 o superior instalado en el equipo.
2. Un adaptador **ELM327 Bluetooth** conectado al puerto OBD2 del vehículo.
3. El adaptador debe estar emparejado con tu sistema operativo antes de iniciar la aplicación. En Windows esto crea un puerto COM virtual (visible en el Administrador de Dispositivos); en Linux se crea `/dev/rfcomm0` con `npm run bt:up` (sin sudo) o con `rfcomm bind` (ver [docs/ESTADO_Y_PASOS.md](docs/ESTADO_Y_PASOS.md#6-usar-la-consola-y-el-servidor-en-linux-opcional)).

### Instalación

1. Clona el repositorio o descarga los archivos en una carpeta local:
   ```bash
   git clone https://github.com/rdsslab/obd2-garage.git
   cd obd2-garage
   ```

2. Instala las dependencias necesarias:
   ```bash
   npm install
   ```
   Desde la raíz instala todos los proyectos del monorepo y enlaza `@obdii/core` y `@obdii/serial-node`.

3. (Opcional) Ejecuta las pruebas del núcleo, que no necesitan el auto:
   ```bash
   npm test
   ```

---

## 🚀 Instrucciones de Uso

1. Conecta tu escáner ELM327 al puerto OBD2 del coche y pon el **contacto en posición ON** (o enciende el motor).
2. Ejecuta la aplicación desde la consola:
   ```bash
   npm start
   ```
3. **Selección del Puerto COM:** La aplicación listará los puertos seriales detectados. Windows crea **dos** puertos por adaptador Bluetooth emparejado: el *entrante* (dirección `000000000000`) nunca responde; elige el *saliente*, que la app marca como "probable ELM327" junto a la dirección MAC del adaptador.
4. **Inicialización:**
   - La aplicación detectará el protocolo del coche automáticamente.
   - Si la ECU requiere configuraciones especiales (como KWP2000), el motor intentará asociar un perfil predefinido o probará diferentes cabeceras físicas.
5. **Menú Interactivo:** Utiliza las opciones numéricas del `0` al `20` para interactuar con los sistemas del vehículo.

---

## 🌐 Servidor web local (varios dispositivos a la vez)

La laptop se conecta al ELM327 y publica una aplicación web en la red local. Teléfonos, tablets, otra PC o el navegador del radio del auto la abren al mismo tiempo y ven la misma sesión.

```bash
npm run server                      # elige el puerto desde la página
npm run server -- --com COM6        # conecta al arrancar
npm run server -- --sim             # agrega un puerto "SIM" para probar sin el auto
npm run server -- --port 8080       # otro puerto HTTP (por defecto 3000)
npm run server -- --pin 1234        # habilita «Borrar códigos» protegido con ese PIN
npm run server -- --logs D:/viajes  # carpeta de las grabaciones (por defecto logs/)
```

Al arrancar muestra las direcciones para abrir desde otros dispositivos (por ejemplo `http://192.168.1.20:3000`). Todos deben estar en la misma red: el Wi-Fi de casa o el hotspot de la laptop o del teléfono dentro del auto. Si otro dispositivo no puede abrir la página, permite Node.js en el firewall de Windows para redes privadas.

**Funciones:**
- **Conexión:** elegir puerto (marca el Bluetooth saliente como "probable ELM327") y perfil de ECU. Al conectar, la app lleva sola a **Tiempo real** y arranca la lectura de sensores.
- **Tiempo real:** el servidor lee la ECU **una sola vez** y envía cada muestra a todos los dispositivos (Server-Sent Events). Tarjetas con valor, barra y mín/máx, siempre en este orden: velocidad, RPM, temperatura, batería, acelerador, estado del motor y el resto. El color pasa de azul (frío/bajo) a verde, ámbar cerca del máximo y rojo en zona peligrosa; los umbrales de las alertas configuradas también mueven el color. Las escalas sin confirmar llevan la marca "sin confirmar".
  - **Modo tablero:** pocos valores en grande, pensado para el radio del auto. Se abre directo con `http://<ip>:3000/?tablero#live`.
  - **Gráficas:** pestaña con un plano cartesiano por sensor numérico, en el mismo orden; **botón Iniciar/Detener propio**, ventana de 30/60/120 s, ejes con la escala configurada del sensor y traza coloreada por zona. «Iniciar» dibuja los datos en vivo; «Cargar CSV» (de una grabación o del CLI) y la lista de **grabaciones guardadas** dibujan el histórico con sus fechas reales. «Tiempo real» o «Limpiar» vuelven a las muestras en vivo, y al iniciar el tiempo real desde otro panel también se sale del histórico.
  - **Grabar CSV:** guarda las muestras en el dispositivo que lo pide, incluida la columna de bytes crudos. Las grabaciones se cortan solas cada 10 minutos o 2.000 muestras y se conservan 15 días por defecto, ampliables de 15 en 15 con aviso; los agregados de 1 minuto, DTC y anomalías se guardan 12 meses.
- **Perfil:** pestaña propia para crear, editar y borrar el vehículo. Al abrir la app, el formulario muestra el vehículo activo listo para editar; «Nuevo vehículo» lo vacía para dar de alta otro. Obligatorios: alias, tipo de combustible (gasolina tipo 1/2/3), capacidad del tanque y kilometraje inicial (fijo tras crear el perfil). El resto de campos son opcionales. Muestra el **kilometraje actual**: el más reciente entre la última tanqueada y los ajustes manuales, o el inicial si no hay registros. Aquí se ajusta el kilometraje a mano, con fecha y hora (por defecto la local, editable), notas, historial, edición y borrado.
  - **Descargar datos del vehículo:** tarjeta con «Descargar JSON» (todos los datos sin procesar), «Informe HTML» (legible e imprimible) y «Respaldo completo» (todos los vehículos del dispositivo). Incluye el perfil, el kilometraje, los tanqueos, los gastos, los mantenimientos, el historial de códigos de error, las anomalías, la identificación ECU y las grabaciones de sensores de ese vehículo, tanto las del dispositivo como las del servidor. Cada lectura de DTCs y cada grabación se etiqueta con el vehículo activo; si cambias de vehículo con una grabación en curso, se guarda la anterior y se inicia otra.
  - **Importar datos:** restaura el JSON de un vehículo o el respaldo completo. Es idempotente (los registros repetidos se omiten), completa los vehículos existentes sin sobrescribir datos locales y no incluye las grabaciones de sensores (esas se descargan como CSV).
- **Combustible:** pestaña pensada para el teléfono: un panel de información y un botón **Registrar tanqueo** que abre el formulario en una ventana modal (volumen y precio con 3 decimales, que es la precisión que marcan los surtidores; «Usar actual» para el kilometraje, total pagado, tipo de combustible, tanque lleno o parcial y notas; el precio se calcula solo). El panel muestra, en orden: **métricas** (consumo y costo promedio y del último tramo, total pagado en combustible y último precio), **consumo según tanqueos** (el promedio de todos los tramos, no el último), la **gráfica de consumo a lo largo del tiempo** (un punto por tramo entre llenados completos) y el **historial** con edición, borrado y paginación (20, 50 o 100 registros). Los datos se guardan solo en este dispositivo.
  - **Moneda:** se elige en Perfil → **Unidades**, con lista de monedas y opción de escribir una propia. Es un ajuste global: afecta a tanqueos, precio, costo por kilómetro, mantenimientos y gastos.
- **Códigos:** DTCs con su estado (presente/memorizado, MIL) y la explicación, causas y soluciones de la base de datos. Botón para abrir el reporte HTML. **Filtros** por fechas, por tipo de código (P motor, B carrocería, C chasis, U red) y por estado (presentes/memorizados): se aplican a la lectura actual y al historial. El historial de lecturas está **paginado** (20, 50 o 100).
  - **Borrar códigos:** solo aparece si el servidor se inició con `--pin` (o la variable `OBD_PIN`). Pide confirmación y el PIN en cada borrado, se niega si el motor está en marcha y vuelve a leer los códigos después. Tras 5 PIN incorrectos se bloquea 60 s.
- **ECU:** identificación del servicio `1A`.
- **Registro:** eventos de la app (conexiones, lecturas de códigos, avisos y errores). Se guardan en el dispositivo 30 días (máximo 500 eventos) y se pueden **filtrar por fechas** y **paginar** (20, 50 o 100).

**Escrituras en la ECU:** la única es «Borrar códigos» (servicio `14 FF 00` / OBD2 `04`), y solo con PIN. No hay funciones para reiniciar la ECU ni activar actuadores. Si se cae la conexión con la ECU durante el tiempo real, recupera la sesión sola (≈6 s de silencio en la línea K, igual que la consola). `Ctrl+C` cierra la sesión con la ECU (`82`) antes de salir.

La pestaña inicial se puede elegir en la URL: `#conn`, `#live`, `#charts`, `#profile`, `#fuel`, `#dtc`, `#ecu`, `#rec`, `#cfg`, `#log`.

---

## 📱 App web instalable (PWA)

**Publicada en: https://rdsslab.github.io/obd2-garage/**

La misma interfaz, pero el navegador se conecta **directo** al ELM327 con Web Serial: no hace falta la laptop ni el servidor. Funciona en **Chrome o Edge**: en escritorio, y en Android con un Chrome reciente que soporte Web Serial por Bluetooth. No funciona en Firefox, en iPhone ni dentro de otras apps.

1. Empareja el ELM327 en los ajustes de Bluetooth del dispositivo (PIN habitual `1234` o `0000`).
2. Abre la PWA y, en **Conexión**, elige «Elegir adaptador…» y pulsa **Conectar**. El navegador muestra la lista de adaptadores; elige el ELM327. La próxima vez aparece como «usado antes».
3. Para instalarla, usa la opción «Instalar app» o «Agregar a la pantalla principal» de Chrome. Después funciona sin internet.

**Probar en esta computadora** (localhost cuenta como contexto seguro, así que Web Serial funciona):

```bash
npm run pwa          # compila apps/pwa/dist y la sirve en http://localhost:5173
npm run pwa:build    # solo compila
```

En Windows, el ELM327 emparejado aparece en el selector como su puerto COM (el saliente, p. ej. COM6).

**Limitaciones en Linux (Bluetooth clásico / RFCOMM):**
- La PWA directa usa **Web Serial**. En escritorio, Chrome/Edge enumeran bien adaptadores **USB** (`/dev/ttyUSB*`, `/dev/ttyACM*`), pero **no suelen listar** los TTY RFCOMM del kernel (`/dev/rfcomm*`) de un ELM327 Bluetooth clásico. En **Android** sí se puede elegir el ELM327 Bluetooth emparejado.
- **Web Bluetooth (BLE)** (opción “Elegir adaptador Bluetooth LE (BLE)…” en la PWA) solo funciona con ELM327 **BLE/GATT** (suelen anunciar “BLE 4.0 / compatible iOS”). **No** funciona con ELM327 Bluetooth clásico SPP (mini-clones más comunes).
- Opciones reales en Linux + BT clásico:
  1. **Adaptador ELM327 USB** (recomendado para PWA directa en Linux).
  2. **PWA en Android** con el mismo ELM327 BT clásico.
  3. **Modo servidor** (abre el puerto del lado de Node, sin Web Serial): `npm run bt:up && npm run server -- --com /dev/rfcomm0` y abrir `http://localhost:3000`.
  4. **Micro-puente local** (mantiene la PWA directa, pero requiere un proceso local mínimo): `npm run bt:up && npm run bridge -- --com /dev/rfcomm0`, luego en la PWA elegir “Puente local (/dev/rfcomm0 vía bridge)…”. Nota: si la PWA se sirve por HTTPS, el navegador puede bloquear `http://127.0.0.1` por contenido mixto; usar `http://localhost` o el modo servidor.
- `npm run bt:up` crea `/dev/rfcomm0` sin sudo (usuario en grupo `dialout`). El nodo se libera al cerrar la última app (`RELEASE_ONHUP`); repetir `bt:up` por sesión. Ver [docs/ESTADO_Y_PASOS.md](docs/ESTADO_Y_PASOS.md#6-usar-la-consola-y-el-servidor-en-linux-opcional).

**Publicación:** el workflow [.github/workflows/pages.yml](.github/workflows/pages.yml) prueba el núcleo, compila y publica `apps/pwa/dist` en GitHub Pages en cada push a `main` que toque la PWA, la interfaz o el núcleo. La compilación no usa dependencias: copia la interfaz y el núcleo y resuelve los módulos con un *import map*.

Diferencias con el servidor: la sesión es de un solo dispositivo, y «Borrar códigos» pide confirmación pero no PIN. La PWA sí puede usar el GPS (velocidad de respaldo, calibración y grabación). El service worker guarda los archivos en caché: si después de publicar no ves los cambios, haz una recarga forzada (`Ctrl+Mayús+R`) o cierra y vuelve a abrir la app.

### Servidor del taller (Fase 3, primer corte)

API multitenante para la futura PWA de taller: organizaciones con varias
ubicaciones, roles (`owner`, `admin`, `technician`, `reception`, `customer`),
auditoría de cada mutación y base SQLite local. Cero dependencias npm
(Node ≥ 22.5 con `node:sqlite`).

```bash
DB_FILE=data/shop.sqlite3 PORT=8787 npm run shop     # arranca API + PWA de taller
npm test -w @obd2/shop-server                        # pruebas de aislamiento y roles
```

Abre `http://localhost:8787/`: ahí vive la **PWA de taller** (login, vehículos,
llenados, gastos, mantenimiento, métricas). El mismo proceso sirve la API en
`/api/obd2-garage/...` y la interfaz en la raíz; se instala como app desde el
menú de Chrome. Por diseño **no se publica en GitHub Pages**: es una app de
negocio que apunta al servidor que cada taller configure.

**Modo offline:** sin red, las altas y borrados de vehículos, costos y planes
se guardan en una cola local (idempotente por `op_id`) y el indicador muestra
«Sin conexión / N pendientes»; al volver la conexión se envían solos por
`/sync/push`, con reintentos y resolución de conflictos (gana el servidor).
Las lecturas se sirven de la caché local (IndexedDB): la app arranca sin red,
y la lista de vehículos, la ficha (línea de tiempo, métricas) y los
formularios muestran los datos de la última sincronización. Solo Ajustes
(miembros, ubicaciones) exige conexión.

**Emparejamiento con la app del cliente:** en la ficha de cada vehículo,
«Generar código de emparejamiento» produce un código de 8 caracteres (10 min,
un solo uso) con QR. El cliente lo acepta desde la PWA personal (tarjeta
«Taller» del panel de conexión) sin crear cuenta y elige qué autoriza subir
(hoy el consentimiento queda registrado; la subida de DTC/grabaciones llega
con la fase de diagnóstico). Para que la PWA personal publicada alcance al
servidor, configúrale `CORS_ORIGINS` con su origen, p. ej.
`CORS_ORIGINS=https://rdsslab.github.io`. Los vínculos se revocan desde la
ficha (admin) o desde la app del cliente.

**Purga de retención (manual):** `POST /api/obd2-garage/admin/retention/purge`
con `{"days":180,"dryRun":true}` para previsualizar y sin `dryRun` para
ejecutar (owner/admin, auditada, por lotes con `PURGE_BATCH_SIZE`). Limpia el
historial de sincronización y auditoría vencidos conservando el estado actual
— nunca borra llenados, gastos ni mantenimiento.

**Diagnóstico:** la ficha del vehículo muestra el historial de códigos de
avería (cada lectura es un evento), las anomalías (con reconocer/cerrar) y las
grabaciones subidas. La PWA personal emparejada sube lecturas de DTC,
anomalías y bloques de grabación si su consentimiento (`dtc` / `recordings`)
lo autoriza; los bloques son idempotentes por `seq` y el servidor calcula
tamaño y SHA-256. En la PWA personal la pestaña **Códigos** muestra el
historial local de lecturas (12 meses) y la tarjeta **Taller** indica cuántos
datos están pendientes, cuántos esperan permiso y permite «Sincronizar ahora»
con reintento automático al volver la conexión.

**Adjuntos:** la ficha del vehículo incluye una galería de fotos y facturas.
Se suben imágenes (JPEG, PNG, WebP, GIF, HEIC) o PDF de hasta 5 MB; el
navegador reduce las fotos a 1,5 MB antes de enviarlas. El servidor guarda el
archivo como BLOB, calcula su SHA-256 y lo descarga con el `mime` correcto. Al
registrar combustible, gastos o servicios se puede adjuntar la factura en el
mismo formulario. El permiso de vínculo `attachments` permite a la app del
cliente subir adjuntos de su vehículo; borrar queda reservado al autor o a
owner/admin y se audita.

Variables: `JWT_KEY` (obligatoria en producción), `ALLOW_REGISTRATION`,
`CORS_ORIGINS`, `MAX_BODY_BYTES`, `LOGIN_ATTEMPTS_PER_MINUTE`. Rutas base:
`/api/obd2-garage/...` (con sufijo de entorno opcional, p. ej.
`/auth/register/prd`). El contrato completo está en
[docs/ARQUITECTURA_SAAS.md](docs/ARQUITECTURA_SAAS.md) §8.

La API ya cubre tenencia (organizaciones, ubicaciones, membresías), roles,
auditoría, vehículos, clientes, **catálogos** (globales + override por taller),
**libro de combustible y gastos**, **planes y registros de mantenimiento**
con la regla de costos (solo el autor o un admin edita/borra), línea de
tiempo y métricas por vehículo. La PWA de taller que la consumirá se sirve
desde este servidor; **no se publica en GitHub Pages**.

---

## 🚨 Alertas, sonido y calibración (interfaces web)

Funcionan igual en el servidor web y en la PWA. En la pestaña **Ajustes** se configuran el sonido, cada alerta con sus umbrales y la calibración GPS. Cada dispositivo guarda sus propios valores.

### Alertas
| Alerta | Condición por defecto (editable) |
|---|---|
| Sobrecalentamiento | Refrigerante ≥ 105 °C (crítica ≥ 110 °C) durante 5 s; se despeja bajo 100 °C |
| La batería no carga | Motor en marcha más de 30 s y < 12.8 V durante 20 s (crítica) |
| Sobrevoltaje | > 15.0 V durante 10 s (crítica) |
| Batería baja | Motor apagado y < 12.0 V (crítica < 11.6 V) durante 10 s |
| Contacto en ON sin arrancar | Más de 10 min con el contacto en ON y el motor apagado |
| Comunicación perdida | Se pierde el enlace con la ECU o el adaptador |
| Código de error nuevo | Códigos que aparecen durante la sesión (se releen cada 3 min); P1535 se ignora por defecto |
| Motor frío | < 50 °C y > 3500 RPM (informativa) |
| Exceso de revoluciones | > 5500 RPM |
| El motor no se calienta | Más de 15 min en marcha y < 70 °C (informativa) |
| Calentamiento anormal | El refrigerante sube > 5 °C/min con el motor sobre 70 °C |

- **Aviso en pantalla:** cada alerta muestra un aviso con botón «Entendido»; las informativas desaparecen solas.
- **Repetición:** las críticas se repiten cada 30 s hasta tocar «Entendido».
- **Sonido:**
  - 1 pitido para las informativas, 2 para las advertencias y 3 rápidos para las críticas;
  - después, la voz grabada en español o inglés (`packages/ui/src/sounds/<idioma>/<alerta>.wav`);
  - si el audio no se puede reproducir, la voz sintética del navegador; si tampoco está disponible, solo pitidos.
- **Otros avisos:** vibración en Android y notificación del sistema si la página está en segundo plano (requiere permiso).
- **Pantalla encendida:** se mantiene encendida durante el tiempo real.
- **Activar el sonido:** el navegador solo permite sonido después de tocar la página una vez.
- **Voces:** las genera `node tools/generate-voices.mjs` con las voces de Windows (Helena, es-ES; Zira, en-US). Los textos están en `packages/ui/src/sounds/phrases.js`. Para usar grabaciones propias, reemplaza los WAV conservando los nombres.

### Velocidad: escala y picos
La velocidad de la ECU (byte 18 del bloque 2101) está **confirmada con GPS**: 1 km/h por unidad entre 15 y 40 km/h (el velocímetro del tablero marca de más). El sensor a veces envía picos de 1.4–2× durante ~1 s (código P0501); la sesión los descarta (una subida mayor que 5 km/h por segundo + 3 se mantiene en el último valor bueno, hasta 3 s) solo en la **pantalla y las alertas**. Las **grabaciones conservan todos los picos**, porque son la evidencia del fallo del sensor: la columna `Vehicle Speed (ECU)` es lo que envió la ECU, `Vehicle Speed (pantalla, filtrada)` lo que se vio y `Pico de velocidad (1 = sí)` marca cada pico. Con muestreo de 1 por segundo, las muestras con pico se guardan igual. La cabecera del CSV y la lista de grabaciones indican cuántos picos hubo, y el registro anota «Pico de velocidad descartado». El CSV de calibración también guarda la velocidad tal como llegó (`ecu_kmh`), la de pantalla y la marca.

### Reconexión automática
Si se pierde el enlace (Bluetooth caído, adaptador desenchufado, teléfono que suspendió la app), la sesión pasa a **Reconectando…** y reintenta sola a los 2, 4, 8 y 15 s y luego cada 30 s, hasta 30 min. Al reconectar retoma el tiempo real o la vigilancia de batería. En la PWA también reintenta en cuanto la app vuelve a primer plano. **Desconectar** cancela los reintentos. Antes de llegar ahí, el tiempo real se recupera por pasos: tras 3 lecturas fallidas comprueba el adaptador (`ATRV`) y reintenta sin reiniciar; si sigue fallando, reabre la sesión KWP, luego reinicia el ELM327 y luego reabre el puerto; solo entonces pasa a la reconexión completa. La alerta «Comunicación perdida» aparece a partir del segundo paso y se despeja sola cuando vuelven los datos. Mientras no llegan datos, las tarjetas se ven atenuadas con «Sin datos nuevos hace N s». El registro indica por qué falló cada lectura (NO DATA, respuesta incompleta…), y una respuesta que llega tarde se descarta para que no se mezcle con la siguiente.

El voltaje junto a «Conectado» es el que mide el ELM327 (`ATRV`) y se relee cada 15 s durante el tiempo real; el de la tarjeta «Battery Voltage (ECU)» lo informa la ECU y puede diferir unas décimas.

### Vigilar batería
El botón **Vigilar batería (contacto apagado)** de la pestaña Conexión mide solo el voltaje con el ELM327 (`ATRV`) cada 30 s, sin hablar con la ECU, y activa la alerta de batería baja. Sirve, por ejemplo, para vigilar una batería débil o luces olvidadas mientras estás cerca. El ELM327 conectado también consume batería.

### Calibración de velocidad (GPS)
En la PWA del teléfono (HTTPS), en Ajustes → **Calibración de velocidad** → **Abrir calibración** (se abre en una ventana propia, para poder conducir con ella en pantalla):
1. Conéctate al vehículo.
2. Pulsa **Iniciar calibración**: arranca el tiempo real y pide permiso de ubicación.
3. Conduce a velocidades variadas y estables.

La pantalla compara la velocidad del GPS con la de la ECU y muestra en vivo:
- el ajuste `gps = a × byte18 + b`, calculado solo a velocidad estable (cambio del GPS < 2.5 km/h por segundo, porque la ECU va ~0.5–1 s detrás) y sin los puntos atípicos (picos del sensor); el CSV trae también el ajuste sin filtrar para comparar;
- el **byte del bloque 2101 que mejor sigue al GPS**, por si la velocidad real está en otro byte.

**Descargar CSV** genera un archivo con cada punto: velocidades, precisión, RPM, estado del motor y el bloque 2101 completo en hexadecimal, para analizarlo después. Las coordenadas no se guardan salvo que marques «Incluir coordenadas». Desde el servidor de la red local no funciona, porque los navegadores solo dan acceso al GPS en HTTPS o localhost.

---

## 🎛️ Idioma, sensores y gráficas históricas (interfaces web)

### Idioma de la interfaz
En **Ajustes → Idioma de la interfaz** eliges **Español** o **English**. Se traducen todas las pestañas, etiquetas, botones, avisos y textos de ayuda, y se guarda por dispositivo. El **Idioma de la voz** sigue siendo independiente: puedes tener la interfaz en inglés y las alertas habladas en español (o al revés). Las alertas usan el idioma de la interfaz para los textos en pantalla.

### Sensores visibles y escalas
En **Ajustes → Sensores visibles y escalas** hay un interruptor por sensor que lo muestra u oculta **a la vez en Tiempo real y en Gráficas**. Para cada sensor numérico se pueden editar:

| Parámetro | Uso |
|---|---|
| Mín / Máx | Escala de la barra y del eje Y de la gráfica |
| Normal desde | Color verde (tras el azul de frío/bajo) |
| Aviso desde | Color ámbar |
| Peligro desde | Color rojo |
| Aviso bajo / Peligro bajo | Umbrales inferiores (batería, nivel de combustible, corrección de mezcla) |

Valores por defecto: velocidad **0–150 km/h**, RPM 0–7000, refrigerante 0–120 °C, batería 10–16 V, acelerador 0–100 %, MAP 0–105, temperatura de admisión −10–90 °C. «Restaurar sensores» vuelve a esos valores. Las zonas se **fusionan con los umbrales de Alertas**: si una alerta está en rojo, el color no puede suavizarse a verde ni a ámbar aunque el sensor diga otra cosa. Los sensores ocultos dejan de dibujarse en ambos paneles.

### Velocidad de respaldo por GPS
Cuando la ECU **no envía velocidad o marca 0**, pero el GPS del dispositivo tiene un fix reciente (≤ 3 s) y marca **≥ 5 km/h**, la tarjeta y la gráfica muestran ese valor con la etiqueta **GPS** en color morado/cian en lugar de **ECU**. Con velocidad de ECU válida se sigue usando la ECU, aunque haya GPS. El GPS solo está disponible en la PWA publicada (HTTPS) o en `localhost`; en el servidor de la red local no funciona por las restricciones del navegador. Los CSV grabados con `gps_kmh` aplican la misma regla al visualizarse.

---

## ⏺️ Grabación de datos (pestaña Grabar)

Graba todo lo que se lee para analizarlo después. Se inicia y se detiene solo con el botón (también hay un botón **Grabar** en Tiempo real); si hay conexión y el tiempo real no está activo, lo inicia.

**Qué guarda cada grabación:**
- **Muestras:** todos los sensores traducidos y el bloque crudo de la ECU en hexadecimal; en «Vigilar batería», el voltaje del ELM327.
- **GPS** (solo PWA): velocidad, precisión, rumbo y altitud en cada muestra. Las coordenadas solo si marcas «Incluir coordenadas».
- **Eventos:** inicio y fin, alertas que saltan y se despejan, cambios en los códigos de error, comunicación perdida y recuperada, cambios de conexión, avisos de la sesión y cortes del GPS de más de 10 s.

**Muestreo:** todas las muestras (por defecto, unos 4–8 MB por hora) o 1 por segundo (unos 1.5 MB por hora).

**Dónde se guarda:**
| | Servidor web local | PWA |
|---|---|---|
| Almacenamiento | `logs/trip_<fecha>.jsonl` en el portátil (`--logs` para otra carpeta) | Almacenamiento del navegador (IndexedDB) |
| Escritura | cada registro al llegar | cada 3 s y al salir de la página |
| Si se corta | se conserva lo escrito | se conserva lo escrito; aparece como «interrumpida» |
| GPS | no (los navegadores solo dan la ubicación por HTTPS) | sí |
| Alertas grabadas | umbrales por defecto | los umbrales de ese dispositivo |
| Quién la controla | cualquier dispositivo de la red; borrar pide el PIN si el servidor tiene `--pin` | ese dispositivo |

En la PWA, mantén la app abierta y en primer plano: si el teléfono la suspende, la lectura del ELM327 se detiene. Mientras graba, la pantalla se mantiene encendida.

**CSV:** cabecera con perfil, adaptador, muestreo, inicio, fin y totales; después una fila por muestra o evento (`tipo` = `muestra` / `evento`), una columna por sensor con su unidad, las columnas del GPS y `raw_hex`. Se abre directamente en Excel o LibreOffice (UTF-8 con BOM).

---

## 📋 Opciones del Menú Interactiva

| Opción | Descripción |
| :--- | :--- |
| `1` | **Read All Sensors**: Lee y muestra los valores de todos los sensores configurados. |
| `2` - `9` | **Lectura Individual de Sensores**: RPM, velocidad, temperatura del motor, carga, acelerador, batería, nivel de gasolina y tiempo encendido. |
| `10` | **Read DTCs**: Busca códigos de error almacenados en la ECU. |
| `11` / `18`| **Clear DTCs**: Borra los fallos almacenados y apaga la luz MIL (Check Engine). |
| `12` | **Read VIN**: Recupera el número de chasis del vehículo. |
| `13` | **Send Custom Command**: Consola directa para ingresar cualquier comando OBD, KWP o comandos AT de configuración del integrado ELM327. |
| `14` | **Read Supported PIDs**: Muestra qué identificadores OBD2 estándar soporta la ECU. |
| `15` | **Scan ECU Services**: Verifica qué modos de servicio (OBD2/KWP/UDS) están activos. |
| `16` | **Read ECU Info (KWP 1A)**: Muestra información del hardware, software, proveedor y número de parte grabados en la ECU. |
| `17` | **Read KWP Data Blocks**: Muestra un volcado hexadecimal y decimal estructurado de los bloques de datos KWP en vivo. |
| `19` | **Guardar DTCs en HTML**: Genera un archivo `.html` auto-contenido con el diagnóstico detallado. |
| `20` | **Datos en tiempo real (monitor)**: Tablero que se actualiza en el mismo lugar (~3–4 lecturas/s en KWP) con valor, barra, mínimo y máximo de cada sensor. Opcionalmente graba un archivo `live_<fecha>.csv`. Se detiene con Enter; si se pierde la sesión, reconecta solo. |
| `0` | **Disconnect & Exit**: Cierra la sesión de diagnóstico, restablece el ELM327 a su modo por defecto (`ATZ`) y sale limpiamente. |

---

## 🔧 Detalles Técnicos de KWP2000 y el Perfil SIM2K-33

### El problema de los clones ELM327 v1.5
Con las cabeceras desactivadas (`ATH0`), los clones v1.5 **truncan las respuestas KWP que ocupan varias líneas**: al quitar las cabeceras de cada línea descartan también bytes de datos. Por eso el bloque `21 01` parecía tener longitud variable (9–35 bytes) y la respuesta del Servicio 18 perdía códigos de error.

La solución es trabajar con `ATH1` y desentramar nosotros cada mensaje ISO 14230 (`formato, destino, origen, [longitud], datos…, checksum`), validando el checksum. Con eso el bloque `21 01` mide siempre **78 bytes** y cada valor tiene una posición fija (ver `packages/core/src/ecu-profiles.js`, donde está documentado cómo se calibró cada campo).

### Sesión KWP y `BUS INIT: ERROR`
La ECU mantiene la sesión de diagnóstico abierta hasta que pasan ~5 s **sin tráfico** en la línea K. Si el ELM327 se reinicia (`ATZ`, cierre brusco de la app, corte del Bluetooth) mientras la sesión sigue abierta, todas las inicializaciones devuelven `BUS INIT: ERROR`, y reintentar de inmediato mantiene ocupado el bus, así que la ECU nunca cierra la sesión. La app espera 6 s en silencio antes de reintentar. Con el contacto apagado la ECU no responde a nada.

### Códigos específicos de GM-Wuling
Los códigos `P15xx` dependen del fabricante. La base de datos incluye las definiciones de Wuling (`P1535`, `P1536`, `P1545`). En particular, `P1535` (sensor de temperatura del evaporador del A/C, circuito abierto o en corto a +12 V) aparece de forma permanente en vehículos **sin A/C** cuya ECU está configurada para la versión con A/C.

---

## 📚 Documentación técnica

- [docs/ECU_SIM2K-33.md](docs/ECU_SIM2K-33.md): identificación de la ECU, servicios soportados (lectura y escritura), los 29 actuadores del servicio `30` con su función probable, plan de verificación y pendientes de investigación.
- [docs/PROYECTOS_FUTUROS.md](docs/PROYECTOS_FUTUROS.md): plan para separar el núcleo y crear las versiones de consola, servidor web en la laptop, PWA, app Android (teléfono y radio del auto) y un ESP32 conectado directo al OBD2 sin ELM327, con pros, contras y orden propuesto.
- [docs/CAPTURA_Y_PERFILES.md](docs/CAPTURA_Y_PERFILES.md): el ciclo completo para un vehículo no soportado — modo captura en la PWA, laboratorio (`tools/capture-lab/`), calibración y publicación de perfiles como `ecu-catalog.json`.

---

## 📄 Licencia

Este proyecto está bajo la Licencia ISC. Consúltalo en el archivo `package.json` para obtener más información.

**Creador:** edwinspire

---

## 📱 PWA en GitHub Pages

La aplicación web instalable está publicada en: https://rdsslab.github.io/obd2-garage/

### 🖼️ Vista previa de todas las pantallas de la PWA

Cada captura incluye una nota para agentes de IA: indica cómo navegar hasta esa pantalla y qué se necesita para regenerar la imagen en el futuro.

<table>
  <tr>
    <td>
      <b>🔌 Conexión</b><br>
      <img src="docs/images/pwa-conn.png" alt="Pantalla de conexión al ELM327" width="100%"/><br>
      <small>Navegar: botón `data-tab="conn"` o URL `#conn`. Muestra lista de puertos COM/Bluetooth y botón Conectar. Para actualizar: abrir la PWA, pulsar pestaña Conexión, capturar pantalla.</small>
    </td>
    <td>
      <b>📊 Tiempo real</b><br>
      <img src="docs/images/pwa-live.png" alt="Sensores del motor en tiempo real" width="100%"/><br>
      <small>Navegar: botón `data-tab="live"` o URL `#live`. Muestra sensores RPM, velocidad, temperatura, voltaje en tiempo real. Para actualizar: con ELM327 real conectado o modo demo (`?vivo=1`), pulsar pestaña Tiempo real.</small>
    </td>
    <td>
      <b>📈 Gráficas</b><br>
      <img src="docs/images/pwa-charts.png" alt="Gráficas históricas de sensores" width="100%"/><br>
      <small>Navegar: botón `data-tab="charts"` o URL `#charts`. Muestra planos cartesianos por sensor con ventana de tiempo. Para actualizar: con ELM327 real conectado o modo demo, pulsar pestaña Gráficas.</small>
    </td>
  </tr>
  <tr>
    <td>
      <b>🚗 Perfil</b><br>
      <img src="docs/images/pwa-profile.png" alt="Datos del vehículo y perfil" width="100%"/><br>
      <small>Navegar: botón `data-tab="profile"` o URL `#profile`. Muestra alias, combustible, tanque, kilometraje. Para actualizar: abrir la PWA, pulsar pestaña Perfil, capturar pantalla.</small>
    </td>
    <td>
      <b>🛠️ Mantenimiento</b><br>
      <img src="docs/images/pwa-maint.png" alt="Registro de mantenimientos y recordatorios" width="100%"/><br>
      <small>Navegar: botón `data-tab="maint"` o URL `#maint`. Muestra mantenimientos, recordatorios y historial de servicios. Para actualizar: abrir la PWA, pulsar pestaña Mantenimiento, capturar pantalla.</small>
    </td>
    <td>
      <b>⛽ Combustible</b><br>
      <img src="docs/images/pwa-fuel.png" alt="Tanqueos y consumo de combustible" width="100%"/><br>
      <small>Navegar: botón `data-tab="fuel"` o URL `#fuel`. Muestra tanqueos, consumo y costo por kilómetro. Para actualizar: abrir la PWA, pulsar pestaña Combustible, capturar pantalla.</small>
    </td>
  </tr>
  <tr>
    <td>
      <b>⚠️ Códigos DTC</b><br>
      <img src="docs/images/pwa-dtc.png" alt="Lectura y borrado de códigos de error" width="100%"/><br>
      <small>Navegar: botón `data-tab="dtc"` o URL `#dtc`. Muestra códigos de error con explicaciones en español. Para actualizar: con ELM327 real conectado o modo demo, pulsar pestaña Códigos.</small>
    </td>
    <td>
      <b>🔧 ECU</b><br>
      <img src="docs/images/pwa-ecu.png" alt="Información del módulo de control del motor" width="100%"/><br>
      <small>Navegar: botón `data-tab="ecu"` o URL `#ecu`. Muestra identificación del módulo de control (servicio 1A). Para actualizar: con ELM327 real conectado o modo demo, pulsar pestaña ECU.</small>
    </td>
    <td>
      <b>⏺️ Grabar</b><br>
      <img src="docs/images/pwa-rec.png" alt="Registro de viajes y datos de sensores" width="100%"/><br>
      <small>Navegar: botón `data-tab="rec"` o URL `#rec`. Muestra grabaciones de viajes con sensores y eventos. Para actualizar: abrir la PWA, pulsar pestaña Grabar, capturar pantalla.</small>
    </td>
  </tr>
  <tr>
    <td>
      <b>⚙️ Ajustes</b><br>
      <img src="docs/images/pwa-cfg.png" alt="Configuración de la aplicación" width="100%"/><br>
      <small>Navegar: botón `data-tab="cfg"` o URL `#cfg`. Muestra idioma, sensores visibles, umbrales de alertas y calibración GPS. Para actualizar: abrir la PWA, pulsar pestaña Ajustes, capturar pantalla.</small>
    </td>
    <td>
      <b>📋 Registro</b><br>
      <img src="docs/images/pwa-log.png" alt="Historial de eventos y alertas" width="100%"/><br>
      <small>Navegar: botón `data-tab="log"` o URL `#log`. Muestra historial de eventos, conexiones y alertas. Para actualizar: abrir la PWA, pulsar pestaña Registro, capturar pantalla.</small>
    </td>
    <td></td>
  </tr>
</table>

> Prueba la PWA ahora mismo y lleva el diagnóstico OBD2 en tu móvil sin instalar nada. Ideal para talleres y usuarios finales.

Las capturas mostradas son con datos simulados (modo demostración). Conecta tu adaptador ELM327 real para ver los datos de tu vehículo.

---

## 🔍 Palabras clave SEO

Diagnóstico OBD2, ELM327, PWA OBD2, lectura de fallos del motor, borrar DTC, reporte de fallos en español, herramienta gratuita para talleres, app web instalable, diagnóstico de coche en el navegador, SEO OBD2, clientes nuevos, mecánicos, automotriz.
