/**
 * Cálculos puros, sin red ni React: indicadores técnicos, lectura de señales,
 * backtesting de estrategias de compra y calibración del precio de Chivo.
 *
 * Lo usan la app (navegador) y el bot (Node). Las velas son [{ t, o, h, l, c }]
 * en orden ascendente, con t en segundos UNIX.
 *
 * Nada de esto predice el precio. Las señales describen dónde está el precio
 * respecto a su propio pasado reciente; el backtest dice cómo le habría ido a una
 * regla en el pasado, lo que no garantiza que vuelva a pasar.
 */

/* ===================== Indicadores ===================== */

/** Media móvil simple. Devuelve un arreglo del mismo largo, con null mientras no hay datos. */
export function sma(valores, n) {
  const out = new Array(valores.length).fill(null);
  let suma = 0;
  for (let i = 0; i < valores.length; i++) {
    suma += valores[i];
    if (i >= n) suma -= valores[i - n];
    if (i >= n - 1) out[i] = suma / n;
  }
  return out;
}

/** RSI de Wilder. null durante las primeras n velas. */
export function rsi(valores, n = 14) {
  const out = new Array(valores.length).fill(null);
  if (valores.length <= n) return out;
  let sube = 0, baja = 0;
  for (let i = 1; i <= n; i++) {
    const d = valores[i] - valores[i - 1];
    if (d > 0) sube += d; else baja -= d;
  }
  sube /= n; baja /= n;
  out[n] = baja === 0 ? 100 : 100 - 100 / (1 + sube / baja);
  for (let i = n + 1; i < valores.length; i++) {
    const d = valores[i] - valores[i - 1];
    sube = (sube * (n - 1) + Math.max(d, 0)) / n;
    baja = (baja * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = baja === 0 ? 100 : 100 - 100 / (1 + sube / baja);
  }
  return out;
}

/** Bandas de Bollinger: media de n y ± k desviaciones estándar. */
export function bollinger(valores, n = 20, k = 2) {
  const medio = sma(valores, n);
  return valores.map((_, i) => {
    if (medio[i] == null) return null;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (valores[j] - medio[i]) ** 2;
    const de = Math.sqrt(s / n);
    return { medio: medio[i], arriba: medio[i] + k * de, abajo: medio[i] - k * de };
  });
}

/* ===================== Señales actuales ===================== */

/**
 * Lee el estado actual del precio con varios indicadores diarios.
 * `precio` (opcional) reemplaza el cierre de la vela de hoy, que aún no termina.
 * `costoProm` (opcional) agrega la comparación con tu costo promedio.
 *
 * Cada señal tiene estado "favorable" (el precio está bajo respecto a ese criterio),
 * "neutral" o "caro".
 */
export function analizar(velas, { precio, costoProm } = {}) {
  if (!Array.isArray(velas) || velas.length < 30) return null;
  const cierres = velas.map((v) => v.c);
  const p = precio > 0 ? precio : cierres[cierres.length - 1];
  cierres[cierres.length - 1] = p;
  const ult = cierres.length - 1;

  const r = rsi(cierres, 14)[ult];
  const m50 = sma(cierres, 50)[ult];
  const m200 = sma(cierres, 200)[ult];
  const bb = bollinger(cierres, 20, 2)[ult];
  const ventana = velas.slice(-90);
  const max90 = Math.max(...ventana.map((v) => v.h), p);
  const caida = p / max90 - 1;

  const lista = [];
  if (r != null) {
    lista.push({
      id: "rsi", titulo: "RSI de 14 días", valor: r.toFixed(0),
      estado: r < 30 ? "favorable" : r > 70 ? "caro" : "neutral",
      texto: r < 30 ? "Por debajo de 30: el precio cayó rápido en dos semanas (sobreventa)."
        : r > 70 ? "Por encima de 70: subió rápido en dos semanas (sobrecompra). Zona de venta."
        : "Entre 30 y 70: sin exceso en ningún sentido.",
    });
  }
  if (m200 != null) {
    const d = p / m200 - 1;
    lista.push({
      id: "sma200", titulo: "Media de 200 días", valor: pctTxt(d),
      estado: d < 0 ? "favorable" : d > 0.25 ? "caro" : "neutral",
      texto: d < 0 ? "El precio está por debajo de su promedio de 200 días."
        : d > 0.25 ? "Más de 25% por encima de su promedio de 200 días: estirado, zona de venta."
        : "Por encima de su promedio de 200 días, sin alejarse mucho.",
    });
  }
  if (bb) {
    lista.push({
      id: "bollinger", titulo: "Bandas de Bollinger (20 días)", valor: p < bb.abajo ? "bajo la banda" : p > bb.arriba ? "sobre la banda" : "dentro",
      estado: p < bb.abajo ? "favorable" : p > bb.arriba ? "caro" : "neutral",
      texto: p < bb.abajo ? "Por debajo de la banda inferior: inusualmente bajo para el último mes."
        : p > bb.arriba ? "Por encima de la banda superior: inusualmente alto para el último mes. Zona de venta."
        : "Dentro del rango normal del último mes.",
    });
  }
  lista.push({
    id: "caida90", titulo: "Caída desde el máximo de 90 días", valor: pctTxt(caida),
    estado: caida <= -0.2 ? "favorable" : caida >= -0.03 ? "caro" : "neutral",
    texto: caida <= -0.2 ? "Está 20% o más por debajo del máximo de los últimos 3 meses."
      : caida >= -0.03 ? "Está casi en el máximo de los últimos 3 meses: buen momento para vender una parte."
      : "Algo por debajo del máximo de los últimos 3 meses.",
  });
  if (costoProm > 0) {
    const d = p / costoProm - 1;
    lista.push({
      id: "costo", titulo: "Frente a tu costo promedio", valor: pctTxt(d),
      estado: d < 0 ? "favorable" : d >= 0.3 ? "caro" : "neutral",
      texto: d < 0 ? "Comprar ahora baja tu costo promedio."
        : d >= 0.3 ? "Vas 30% o más en ganancia: zona para vender una parte y asegurarla."
        : "Comprar ahora sube tu costo promedio.",
    });
  }

  const tendencia = m50 != null && m200 != null
    ? (m50 > m200 ? "La media de 50 días está sobre la de 200: tendencia de fondo alcista."
                  : "La media de 50 días está bajo la de 200: tendencia de fondo bajista.")
    : null;

  return {
    precio: p, rsi: r, sma50: m50, sma200: m200, bollinger: bb, max90, caida,
    lista,
    favorables: lista.filter((s) => s.estado === "favorable").length,
    caras: lista.filter((s) => s.estado === "caro").length,
    tendencia,
  };
}

const pctTxt = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;

/* ===================== Backtesting ===================== */

/**
 * Regla de compra en caídas, evaluada al cierre de cada día.
 *  { tipo: "rsi", umbral: 30 }        → RSI(14) por debajo del umbral
 *  { tipo: "sma", n: 200, pct: 0 }    → cierre pct% o más por debajo de la media de n días
 *  { tipo: "caida", pct: 15 }         → cierre pct% o más por debajo del máximo de 90 días
 */
function preparaRegla(cierres, maximos, regla) {
  if (regla.tipo === "rsi") {
    const r = rsi(cierres, 14);
    return (i) => r[i] != null && r[i] < regla.umbral;
  }
  if (regla.tipo === "sma") {
    const m = sma(cierres, regla.n);
    return (i) => m[i] != null && cierres[i] <= m[i] * (1 - regla.pct / 100);
  }
  if (regla.tipo === "caida") {
    return (i) => {
      if (i < 89) return false;
      let mx = 0;
      for (let j = i - 89; j <= i; j++) mx = Math.max(mx, maximos[j]);
      return cierres[i] <= mx * (1 - regla.pct / 100);
    };
  }
  throw new Error("regla desconocida");
}

/**
 * Compara tres maneras de invertir el MISMO aporte periódico durante `anios`:
 *  - dca:     compra el aporte completo cada `cadaDias` días.
 *  - caidas:  guarda el aporte y compra todo lo guardado solo cuando se cumple la regla.
 *  - mixta:   compra la mitad cada vez y guarda la otra mitad para las caídas.
 * Todas reciben el mismo dinero en las mismas fechas, así que el valor final es comparable.
 * Lo que no se llegó a gastar cuenta como efectivo.
 *
 * Supuestos: se compra al cierre del día; `costoPct` se descuenta de cada compra.
 * Devuelve null si no hay historia suficiente para ese periodo.
 */
export function backtest(velas, { aporte = 25, cadaDias = 7, anios = 2, regla = { tipo: "rsi", umbral: 30 }, costoPct = 0 } = {}) {
  const cierres = velas.map((v) => v.c);
  const maximos = velas.map((v) => v.h);
  const ult = velas.length - 1;
  const desde = velas[ult].t - anios * 365 * 86400;
  const inicio = velas.findIndex((v) => v.t >= desde);
  // con menos de 200 días previos la media de 200 y el RSI no son confiables
  if (inicio < 0 || inicio < 200 || velas[inicio].t - desde > 3 * 86400) return null;

  const senal = preparaRegla(cierres, maximos, regla);
  const neto = 1 - costoPct / 100;
  const est = {
    dca: { btc: 0, gastado: 0, efectivo: 0, compras: [] },
    caidas: { btc: 0, gastado: 0, efectivo: 0, compras: [] },
    mixta: { btc: 0, gastado: 0, efectivo: 0, compras: [] },
  };
  const comprar = (e, usd, i) => {
    if (usd <= 0) return;
    e.btc += (usd * neto) / cierres[i];
    e.gastado += usd;
    e.compras.push({ t: velas[i].t, precio: cierres[i], usd });
  };

  let invertido = 0;
  for (let i = inicio; i <= ult; i++) {
    if ((i - inicio) % cadaDias === 0) {
      invertido += aporte;
      comprar(est.dca, aporte, i);
      est.caidas.efectivo += aporte;
      comprar(est.mixta, aporte / 2, i);
      est.mixta.efectivo += aporte / 2;
    }
    if (senal(i)) {
      comprar(est.caidas, est.caidas.efectivo, i); est.caidas.efectivo = 0;
      comprar(est.mixta, est.mixta.efectivo, i); est.mixta.efectivo = 0;
    }
  }

  const precioFinal = cierres[ult];
  const resumen = (e) => ({
    invertido,
    gastado: e.gastado,
    efectivo: e.efectivo,
    btc: e.btc,
    costoProm: e.btc > 0 ? e.gastado / e.btc : 0,
    valor: e.btc * precioFinal + e.efectivo,
    compras: e.compras,
  });
  const r = { dca: resumen(est.dca), caidas: resumen(est.caidas), mixta: resumen(est.mixta) };
  for (const k of Object.keys(r)) r[k].vsDca = r.dca.valor > 0 ? r[k].valor / r.dca.valor - 1 : 0;
  return { ...r, desde: velas[inicio].t, hasta: velas[ult].t, precioFinal, dias: ult - inicio + 1 };
}

/* ===================== Calibración del precio de Chivo ===================== */

/**
 * Precio de una serie de velas de 1 minuto ([[t, cierre], ...]) en el momento T:
 * el cierre del último minuto que ya había terminado en T.
 */
export function precioEn(serie, T) {
  if (!Array.isArray(serie)) return null;
  let mejor = null;
  for (const [t, c] of serie) if (t + 60 <= T && (!mejor || t > mejor[0])) mejor = [t, c];
  // si el último minuto terminado está a más de 5 min, el dato no sirve
  return mejor && T - (mejor[0] + 60) <= 300 ? mejor[1] : null;
}

/**
 * Busca qué fuente y qué atraso explican mejor las cotizaciones de Chivo.
 *
 * Para cada lado (compra/venta), fuente y atraso de 0 a `maxAtraso` minutos calcula la
 * diferencia de Chivo contra esa fuente: Chivo / fuente(t − atraso) − 1. Si Chivo usa
 * esa fuente con ese atraso y un margen fijo, esa diferencia sale casi constante, así que
 * gana la combinación con menor dispersión (desviación estándar). Su media es el margen.
 *
 * cotizaciones: [{ t, precio, lado, refs: { [fuente]: [[t, cierre], ...] } }]
 */
export function calibrar(cotizaciones, { maxAtraso = 15, minimo = 3 } = {}) {
  const lados = {};
  for (const lado of ["compra", "venta"]) {
    // las conversiones reales traen el recargo de Chivo: mezcladas con la pantalla falsean el margen
    const qs = cotizaciones.filter((q) => q.tipo !== "real" && q.lado === lado && q.precio > 0);
    const fuentes = new Set(qs.flatMap((q) => Object.keys(q.refs || {})));
    const combos = [];
    for (const f of fuentes) {
      for (let atraso = 0; atraso <= maxAtraso; atraso++) {
        const difs = [];
        for (const q of qs) {
          const ref = precioEn(q.refs?.[f], q.t - atraso * 60);
          if (ref > 0) difs.push(q.precio / ref - 1);
        }
        if (difs.length < 1) continue;
        const media = difs.reduce((a, b) => a + b, 0) / difs.length;
        const desv = difs.length > 1 ? Math.sqrt(difs.reduce((a, b) => a + (b - media) ** 2, 0) / (difs.length - 1)) : null;
        combos.push({ fuente: f, atraso, n: difs.length, media, desv });
      }
    }
    const maxN = Math.max(0, ...combos.map((c) => c.n));
    // solo compiten las combinaciones con casi todas las cotizaciones, para que una fuente
    // con dos datos no gane por suerte
    const candidatos = combos
      .filter((c) => c.desv != null && c.n >= Math.max(minimo, Math.ceil(maxN * 0.6)))
      .sort((a, b) => a.desv - b.desv || a.atraso - b.atraso);
    // referencia simple: Coinbase sin atraso, aunque haya pocas cotizaciones
    const directa = combos.find((c) => c.fuente === "coinbase" && c.atraso === 0) || null;
    lados[lado] = { n: qs.length, mejor: candidatos[0] || null, ranking: candidatos.slice(0, 8), directa, suficiente: !!candidatos[0] };
  }
  return lados;
}

/**
 * Lo que Chivo cobró en una conversión real: { ref, fuente, pct, usd }. Positivo = a su favor.
 * Se mide contra Coinbase en ese minuto; si no hay dato, contra Bitstamp o Kraken.
 */
export function cobroChivo(q) {
  if (q?.tipo !== "real" || !(q.usd > 0) || !(q.btc > 0)) return null;
  for (const fuente of ["coinbase", "bitstamp", "kraken"]) {
    const ref = precioEn(q.refs?.[fuente], q.t);
    if (!(ref > 0)) continue;
    const valor = q.btc * ref;
    const usd = q.lado === "venta" ? valor - q.usd : q.usd - valor;
    return { ref, fuente, usd, pct: usd / valor };
  }
  return null;
}

/** Precio estimado de Chivo ahora, con la combinación ganadora de calibrar(). */
export function estimarChivo(mejor, serieFuente, ahoraSeg) {
  if (!mejor) return null;
  const ref = precioEn(serieFuente, ahoraSeg - mejor.atraso * 60);
  if (!(ref > 0)) return null;
  const centro = ref * (1 + mejor.media);
  const margen = ref * (mejor.desv || 0);
  return { precio: centro, desde: centro - margen, hasta: centro + margen, ref };
}

/* ===================== Probabilidades y zonas ===================== */

function cuantil(ordenados, q) {
  if (!ordenados.length) return null;
  const pos = (ordenados.length - 1) * q;
  const a = Math.floor(pos), b = Math.ceil(pos);
  return ordenados[a] + (ordenados[b] - ordenados[a]) * (pos - a);
}

/**
 * Qué pasó en el historial `horizonte` días después de cada día, para dar probabilidades
 * y zonas en vez de un precio exacto.
 *
 * Para cada día del pasado mide: el cambio al cierre `horizonte` días después, lo más que
 * llegó a bajar y lo más que llegó a subir en ese lapso. Lo hace con todo el historial y
 * con los "días parecidos a hoy": RSI a 8 puntos del de hoy y del mismo lado de la media
 * de 200 días.
 *
 * Zona de compra: entre el nivel que el precio tocó a la baja en la mitad de los casos y
 * el que tocó en uno de cada cuatro. Zona de venta: lo mismo hacia arriba.
 *
 * Los casos se solapan (días seguidos comparten casi el mismo futuro), así que son menos
 * independientes de lo que parece el número de muestras.
 */
export function probabilidades(velas, { horizonte = 30, precio, niveles = [5, 10, 15, 20, 30] } = {}) {
  if (!Array.isArray(velas) || velas.length < 260 + horizonte) return null;
  const c = velas.map((v) => v.c);
  const ult = c.length - 1;
  const p = precio > 0 ? precio : c[ult];
  c[ult] = p;
  const r = rsi(c, 14);
  const m200 = sma(c, 200);
  const rsiHoy = r[ult];
  const bajoHoy = m200[ult] != null && p < m200[ult];

  const todos = [], parecidos = [];
  for (let i = 200; i + horizonte <= ult; i++) {
    let min = Infinity, max = -Infinity;
    for (let j = i + 1; j <= i + horizonte; j++) {
      min = Math.min(min, velas[j].l, c[j]);
      max = Math.max(max, velas[j].h, c[j]);
    }
    const caso = { ret: c[i + horizonte] / c[i] - 1, baja: min / c[i] - 1, sube: max / c[i] - 1 };
    todos.push(caso);
    if (rsiHoy != null && r[i] != null && Math.abs(r[i] - rsiHoy) <= 8 && (c[i] < m200[i]) === bajoHoy) parecidos.push(caso);
  }

  const resumir = (casos) => {
    const n = casos.length;
    if (!n) return { n: 0 };
    const ret = casos.map((x) => x.ret).sort((a, b) => a - b);
    const baja = casos.map((x) => x.baja).sort((a, b) => a - b);
    const sube = casos.map((x) => x.sube).sort((a, b) => a - b);
    return {
      n,
      pSube: casos.filter((x) => x.ret > 0).length / n,
      ret: { p10: cuantil(ret, 0.1), p25: cuantil(ret, 0.25), p50: cuantil(ret, 0.5), p75: cuantil(ret, 0.75), p90: cuantil(ret, 0.9) },
      // baja ordenada de más negativo a menos: el 50% de los casos bajó al menos hasta el cuantil 0.5
      zonaCompra: { mitad: cuantil(baja, 0.5), cuarto: cuantil(baja, 0.25) },
      zonaVenta: { mitad: cuantil(sube, 0.5), cuarto: cuantil(sube, 0.75) },
      toques: niveles.map((x) => ({
        pct: x,
        baja: casos.filter((k) => k.baja <= -x / 100).length / n,
        sube: casos.filter((k) => k.sube >= x / 100).length / n,
      })),
    };
  };

  const todo = resumir(todos);
  const par = resumir(parecidos);
  const base = par.n >= 40 ? par : todo;
  return {
    horizonte, precio: p, rsiHoy, bajoHoy,
    todo, parecidos: par,
    usaParecidos: base === par,
    zonaCompra: { desde: p * (1 + base.zonaCompra.cuarto), hasta: p * (1 + base.zonaCompra.mitad) },
    zonaVenta: { desde: p * (1 + base.zonaVenta.mitad), hasta: p * (1 + base.zonaVenta.cuarto) },
  };
}

/* ===================== Tus compras reales contra compra fija ===================== */

/**
 * Compara tus compras reales contra haber invertido el mismo dinero en partes iguales
 * cada semana, entre tu primera y tu última compra, al cierre de cada día de compra.
 * compras: [{ fecha: "AAAA-MM-DD", btc, precio, fee }]
 */
export function compararConDca(compras, velas, { cadaDias = 7 } = {}) {
  const validas = (compras || []).filter((c) => Number(c.btc) > 0 && Number(c.precio) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(c.fecha));
  if (validas.length < 2 || !velas?.length) return null;
  const seg = (f) => Date.parse(f + "T00:00:00Z") / 1000;
  const fechas = validas.map((c) => seg(c.fecha)).sort((a, b) => a - b);
  const desde = fechas[0], hasta = fechas[fechas.length - 1];
  if (hasta - desde < 14 * 86400 || desde < velas[0].t) return null;

  const invertido = validas.reduce((a, c) => a + Number(c.btc) * Number(c.precio) + (Number(c.fee) || 0), 0);
  const btcReal = validas.reduce((a, c) => a + Number(c.btc), 0);
  const cierreEn = (t) => {
    let mejor = null;
    for (const v of velas) { if (v.t <= t) mejor = v; else break; }
    return mejor?.c || null;
  };
  const fechasDca = [];
  for (let t = desde; t <= hasta; t += cadaDias * 86400) fechasDca.push(t);
  const parte = invertido / fechasDca.length;
  let btcDca = 0;
  for (const t of fechasDca) { const c = cierreEn(t); if (c) btcDca += parte / c; }
  return {
    desde, hasta, compras: validas.length, aportes: fechasDca.length, parte, invertido,
    real: { btc: btcReal, costoProm: invertido / btcReal },
    dca: { btc: btcDca, costoProm: btcDca ? invertido / btcDca : 0 },
    ventaja: btcDca ? btcReal / btcDca - 1 : 0, // >0: tus compras consiguieron más BTC que la compra fija
  };
}

/* ===================== Promediar a la baja ===================== */

/**
 * Cuánto comprar al precio `precio` para que tu costo promedio baje a `meta`.
 * Solo tiene solución si precio < meta < costo.
 */
export function promediar({ saldoBtc, costo, precio, meta }) {
  if (!(saldoBtc > 0 && costo > 0 && precio > 0)) return { error: "faltan datos" };
  if (precio >= costo) return { error: "sin pérdida" };
  if (!(meta > precio && meta < costo)) return { error: "meta fuera de rango" };
  const btc = (saldoBtc * (costo - meta)) / (meta - precio);
  return {
    btc,
    usd: btc * precio,
    ...situacion(saldoBtc, costo, precio),
    despues: situacion(saldoBtc + btc, meta, precio),
  };
}

/** Qué pasa con tu costo si inviertes `usd` al precio `precio`. */
export function conCompra({ saldoBtc, costo, precio, usd }) {
  const btc = usd / precio;
  const nuevoCosto = (saldoBtc * costo + usd) / (saldoBtc + btc);
  return { usd, btc, ...situacion(saldoBtc + btc, nuevoCosto, precio) };
}

function situacion(saldo, costo, precio) {
  return {
    saldo, costo,
    expuesto: saldo * costo,                 // dinero que tienes metido en BTC
    perdida: saldo * (precio - costo),       // pérdida si vendieras todo hoy
    subidaNecesaria: costo / precio - 1,     // cuánto debe subir BTC para salir sin pérdida
  };
}
