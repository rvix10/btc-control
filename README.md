# Control BTC

Aplicación web para llevar el control de **compras y retiros de Bitcoin**: ganancias
por compra y globales, saldo, resumen de retiros, precio en tiempo real, alertas y
proyección de ganancias según el valor de BTC.

**Tus datos se guardan solo en tu navegador.** No hay cuentas, ni servidor, ni nadie
que pueda verlos. Tampoco se sincronizan entre dispositivos: para eso están los
botones de exportar y restaurar respaldo.

---

## Empezar

Necesitas **Node.js 18 o superior**.

```bash
npm install
npm run dev
```

Abre <http://localhost:5173>.

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo con recarga en caliente |
| `npm run build` | Compila a producción en `dist/` |
| `npm run preview` | Sirve el `dist/` ya compilado |
| `npm run bot` | Bot de Telegram para alertas 24/7 (ver [`bot/README.md`](bot/README.md)) |

## Al abrirla por primera vez

Puedes elegir entre tres caminos:

- **Ya tengo bitcoin en una wallet** — indicas cuánto BTC tienes y cuánto invertiste
  en total, y se crea una compra de apertura. Es la forma más rápida de arrancar con
  el saldo correcto sin meter todo el historial.
- **Importar un respaldo** — restauras un `.json` exportado desde otra instalación.
- **Empezar de cero** — vas registrando cada compra a medida que las haces.

## Qué hace

- **Compras y retiros** con cálculo en ambos sentidos: escribes dos de los tres
  campos (BTC, total en USD, precio unitario) y el tercero se calcula solo.
- **Dashboard** con valor generado, ganancia realizada y no realizada, ROI y
  desglose por compra.
- **Proyección**: simulador de precio con curva de ganancia y escenarios rápidos.
- **Alertas de precio** dentro de la app, y un bot de Telegram opcional para que
  te avise aunque tengas todo cerrado.
- **Mercado**: comparador con el precio de Chivo Wallet, señales de compra y
  backtesting de estrategias (ver abajo).
- **Respaldos** en `.json`, para migrar de dispositivo o guardar copia.
- **Instalable** como app en el teléfono (PWA), funciona sin conexión.

Las ganancias usan **costo promedio ponderado**; el punto de equilibrio es ese costo
promedio.

**Precio en tiempo real.** Llega por el WebSocket público de Coinbase (se muestra como
mucho una actualización cada 2 s) y, como respaldo, se consulta por REST cada 30 s
cuando el WebSocket no trae nada: primero Coinbase y, si falla, CoinGecko (que
bloquea algunas redes móviles con un 403). Nada de esto necesita API key. Cada petición tiene un límite de 8 s y el
WebSocket se reconecta solo. Si pasan más de 90 s sin lecturas, el indicador cambia
de *En vivo* a *Desactualizado*. Puedes escribir el precio a mano tocando el número:
queda fijo en *Manual* hasta que toques el botón de refrescar.

## Pestaña Mercado

**Precio de Chivo Wallet.** Chivo no publica de dónde toma su precio. Anotas lo que
marca su pantalla *Convertir* ("1 BTC equivale aprox.") con la hora en que lo viste,
y la app guarda lo que marcaban Coinbase, Bitso, Kraken y Bitstamp en los 16 minutos
anteriores. Con 3 cotizaciones o más busca la fuente y el atraso (0 a 15 min) que
mejor explican a Chivo: la combinación cuya diferencia con Chivo varía menos. La
media de esa diferencia es el margen de Chivo, y con ella muestra el **precio
estimado en Chivo** en vivo. Compra y venta se calibran por separado. Con 10 a 20
cotizaciones en distintas horas el resultado es confiable. La pantalla de
Chivo no incluye su recargo, así que las conversiones ya hechas se anotan aparte
("Conversión ya hecha", con los USD y el BTC): muestran cuánto te cobró Chivo contra
el precio de Coinbase en ese minuto y no entran en la calibración. Bitso solo
sirve para momentos de los últimos 10 minutos y Kraken para las últimas 12 horas.

**Señales de compra.** Con velas diarias (Coinbase, o Bitstamp/Kraken de respaldo,
guardadas 6 h en el navegador) lee el RSI de 14 días, la media de 200 días, las
bandas de Bollinger de 20 días, la caída desde el máximo de 90 días y tu costo
promedio, y marca cada una como favorable, neutral o cara. No predicen el precio.

**Señales de venta.** Las mismas lecturas marcan zona de venta cuando el RSI pasa de
70, el precio está más de 25% sobre su media de 200 días, sobre la banda superior de
Bollinger, casi en el máximo de 90 días o cuando vas 30% o más en ganancia.

**Probabilidades y zonas.** Para 7, 30 o 90 días mira qué pasó en el historial después
de cada día, sobre todo en los días parecidos a hoy (RSI a 8 puntos y del mismo lado de
la media de 200 días). Muestra cuántas veces terminó más arriba, una zona de compra
(el nivel que el precio tocó a la baja en la mitad de los casos y en uno de cada
cuatro), una zona de venta (lo mismo hacia arriba) y la probabilidad de tocar ±5% a
±30%. Son frecuencias del pasado, no un pronóstico.

**Promediar a la baja.** Automática: toma tu saldo, tu costo promedio y el precio en
vivo. Si estás en pérdida muestra cuánto comprar hoy para recortar 25%, 50% y 75% la
distancia entre tu costo y el precio, cuánto tendría que subir BTC para salir sin
pérdida antes y después, y cuánto dinero quedaría expuesto. Acepta otro precio (por
ejemplo el de Chivo) y una meta de costo propia.

**Tus compras contra compra fija.** Compara el bitcoin que conseguiste con tus compras
contra repartir el mismo dinero en partes iguales cada semana entre tu primera y tu
última compra.

**Backtesting.** Compara tres formas de invertir el mismo aporte periódico en 1, 2,
3 y 4 años: compra fija (DCA), solo en caídas (guarda el aporte y compra cuando se
cumple la regla elegida) y mitad y mitad. Todas reciben el mismo dinero en las
mismas fechas; lo no gastado cuenta como efectivo. Una regla que gana en un periodo
y pierde en otro no es confiable.

La lógica está en `src/lib/` sin dependencias de React, y la usa también el bot.

## Publicar en GitHub Pages

`vite.config.js` usa `base: "./"`, así que el build funciona en cualquier subcarpeta.
El workflow de [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) compila
y publica en cada push a `main`. Solo hay que activarlo una vez en
**Settings → Pages → Source: GitHub Actions**.

Para instalarla en el teléfono, abre la URL publicada y usa *Agregar a pantalla de
inicio*.

## Estructura

```
├── index.html              # HTML base y metadatos PWA
├── vite.config.js
├── public/                 # manifest, service worker e iconos
├── scripts/iconos.mjs      # genera los iconos PNG (sin dependencias)
├── bot/                    # bot de Telegram para alertas 24/7
└── src/
    ├── main.jsx            # punto de entrada y registro del service worker
    ├── App.jsx             # toda la interfaz
    └── lib/
        ├── mercado.js      # precios y velas de Coinbase, Bitso, Kraken y Bitstamp
        └── indicadores.js  # RSI, medias, Bollinger, señales, backtest y calibración de Chivo
```

## Aviso

No es asesoría financiera. El precio de BTC es impredecible y las proyecciones son
simulaciones, no pronósticos. Revisa tus propios números antes de tomar decisiones.

## Licencia

MIT
