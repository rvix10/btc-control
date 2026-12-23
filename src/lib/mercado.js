/**
 * Lecturas de mercado: precio actual y velas de varios exchanges.
 *
 * Módulo puro (sin React ni DOM): lo usan la app en el navegador y el bot en Node 18+.
 * Ninguna fuente necesita API key. Cada función lanza un error si la fuente falla,
 * para que quien llama decida si sigue con otra.
 *
 * Velas: siempre [{ t, o, h, l, c }] en orden ascendente, con t = inicio de la vela
 * en segundos UNIX.
 */

const TIMEOUT_MS = 8000;

async function getJSON(url, ms = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

const iso = (seg) => new Date(seg * 1000).toISOString();
const asc = (velas) => velas.filter((v) => v.c > 0).sort((a, b) => a.t - b.t);

/* ---------------- Coinbase Exchange ---------------- */
// Máximo 300 velas por petición. granularity en segundos: 60, 300, 900, 3600, 21600, 86400.
async function coinbaseVelas(inicio, fin, granularidad) {
  const url = `https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=${granularidad}&start=${iso(inicio)}&end=${iso(fin)}`;
  const d = await getJSON(url);
  if (!Array.isArray(d)) throw new Error("respuesta inesperada");
  // [time, low, high, open, close, volume]
  return asc(d.map((x) => ({ t: x[0], o: +x[3], h: +x[2], l: +x[1], c: +x[4] })));
}

/* ---------------- Kraken ---------------- */
// Devuelve como mucho las últimas 720 velas del intervalo (en minutos).
async function krakenVelas(inicio, _fin, granularidad) {
  const url = `https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=${granularidad / 60}&since=${inicio - granularidad}`;
  const d = await getJSON(url);
  if (d?.error?.length) throw new Error(d.error.join(", "));
  const clave = Object.keys(d?.result || {}).find((k) => k !== "last");
  if (!clave) throw new Error("respuesta sin datos");
  // [time, open, high, low, close, vwap, volume, count]
  return asc(d.result[clave].map((x) => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4] })));
}

/* ---------------- Bitstamp ---------------- */
async function bitstampVelas(inicio, fin, granularidad) {
  const limite = Math.min(1000, Math.ceil((fin - inicio) / granularidad) + 1);
  const url = `https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=${granularidad}&limit=${limite}&start=${inicio}`;
  const d = await getJSON(url);
  const filas = d?.data?.ohlc;
  if (!Array.isArray(filas)) throw new Error("respuesta sin datos");
  return asc(filas.map((x) => ({ t: +x.timestamp, o: +x.open, h: +x.high, l: +x.low, c: +x.close })));
}

/* ---------------- Bitso ---------------- */
// Bitso no publica velas: se arman velas de 1 minuto con sus últimas operaciones.
// Solo sirve para momentos recientes (las últimas ~100 operaciones del libro btc_usd).
async function bitsoVelas(inicio, fin) {
  const d = await getJSON("https://api.bitso.com/v3/trades/?book=btc_usd&limit=100");
  if (!d?.success || !Array.isArray(d.payload)) throw new Error("respuesta sin datos");
  const porMinuto = new Map();
  // payload viene de la más nueva a la más vieja; se recorre al revés para que el cierre sea la última
  for (const op of [...d.payload].reverse()) {
    const seg = Math.floor(Date.parse(op.created_at) / 1000);
    const t = seg - (seg % 60);
    const p = +op.price;
    const v = porMinuto.get(t);
    if (!v) porMinuto.set(t, { t, o: p, h: p, l: p, c: p });
    else { v.h = Math.max(v.h, p); v.l = Math.min(v.l, p); v.c = p; }
  }
  return asc([...porMinuto.values()]).filter((v) => v.t >= inicio - 60 && v.t <= fin);
}

/** Fuentes que se comparan con Chivo. `velas(inicio, fin, granularidad)` en segundos. */
export const FUENTES_MERCADO = [
  { id: "coinbase", nombre: "Coinbase", velas: coinbaseVelas, historico: true },
  { id: "bitso", nombre: "Bitso", velas: bitsoVelas, historico: false },
  { id: "kraken", nombre: "Kraken", velas: krakenVelas, historico: true },
  { id: "bitstamp", nombre: "Bitstamp", velas: bitstampVelas, historico: true },
];

/**
 * Velas de 1 minuto de cada fuente alrededor de un momento.
 * Devuelve { [id]: [[t, cierre], ...] } solo con las fuentes que respondieron, y
 * { errores: { [id]: mensaje } } con las que no.
 */
export async function minutosAlrededor(momentoSeg, antesMin = 16, despuesMin = 1) {
  const inicio = momentoSeg - antesMin * 60;
  const fin = momentoSeg + despuesMin * 60;
  const ahora = Date.now() / 1000;
  const refs = {};
  const errores = {};
  await Promise.all(FUENTES_MERCADO.map(async (f) => {
    // Bitso y Kraken solo guardan lo reciente: no tiene sentido pedirles un momento viejo
    if (!f.historico && ahora - momentoSeg > 10 * 60) { errores[f.id] = "solo tiene datos de los últimos minutos"; return; }
    if (f.id === "kraken" && ahora - momentoSeg > 11 * 3600) { errores[f.id] = "solo tiene las últimas 12 horas al minuto"; return; }
    try {
      const v = (await f.velas(inicio, fin, 60)).filter((x) => x.t >= inicio && x.t <= fin);
      if (!v.length) throw new Error("sin velas en ese rango");
      refs[f.id] = v.map((x) => [x.t, x.c]);
    } catch (e) {
      errores[f.id] = e.message || "error";
    }
  }));
  return { refs, errores };
}

/**
 * Velas diarias de los últimos `dias` días. Prueba Coinbase (paginando de 300 en 300),
 * luego Bitstamp y luego Kraken (este último solo llega a 720 días).
 */
export async function velasDiarias(dias = 1500) {
  const DIA = 86400;
  const fin = Math.floor(Date.now() / 1000 / DIA) * DIA + DIA;
  const inicio = fin - dias * DIA;
  const intentos = [
    { nombre: "Coinbase", leer: async () => {
      const todas = [];
      for (let a = inicio; a < fin; a += 299 * DIA) {
        const b = Math.min(fin, a + 299 * DIA);
        todas.push(...await coinbaseVelas(a, b, DIA));
      }
      return todas;
    } },
    { nombre: "Bitstamp", leer: async () => {
      const todas = [];
      for (let a = inicio; a < fin; a += 999 * DIA) todas.push(...await bitstampVelas(a, Math.min(fin, a + 999 * DIA), DIA));
      return todas;
    } },
    { nombre: "Kraken", leer: () => krakenVelas(inicio, fin, DIA) },
  ];
  const errores = [];
  for (const i of intentos) {
    try {
      const unicas = new Map();
      for (const v of await i.leer()) unicas.set(v.t, v);
      const velas = asc([...unicas.values()]);
      if (velas.length < 60) throw new Error(`solo ${velas.length} días`);
      return { velas, fuente: i.nombre };
    } catch (e) {
      errores.push(`${i.nombre}: ${e.message}`);
    }
  }
  throw new Error(errores.join(" · "));
}
