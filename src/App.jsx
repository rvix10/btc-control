import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid,
  ComposedChart, Line, Scatter,
} from "recharts";
import {
  Bitcoin, Wallet, TrendingUp, TrendingDown, ArrowDownRight, ArrowUpRight,
  Plus, Trash2, RefreshCw, LayoutDashboard, ShoppingCart, Banknote, LineChart, Target,
  Pencil, Check, X, Upload, Download, RotateCcw, Bell, BellRing, Activity, Scale, FlaskConical,
} from "lucide-react";
import { FUENTES_MERCADO, minutosAlrededor, velasDiarias } from "./lib/mercado.js";
import { analizar, backtest, calibrar, estimarChivo, cobroChivo, precioEn, probabilidades, compararConDca, promediar, conCompra } from "./lib/indicadores.js";

/* ---------- Paleta (estilo "libro mayor" / terminal) ---------- */
const C = {
  bg: "#0d0f14",
  bg2: "#12151d",
  card: "#161a24",
  cardHi: "#1b2030",
  line: "#252b39",
  text: "#e7e9f0",
  mut: "#8b93a7",
  mut2: "#5b6377",
  orange: "#f7931a",
  orangeDim: "#a9640f",
  green: "#37c26a",
  red: "#f6524f",
  blue: "#4d8bff",
};

/* ---------- Persistencia (window.storage en Claude, localStorage en local) ---------- */
const hasStore = typeof window !== "undefined" && window.storage;
const hasLS = typeof window !== "undefined" && (() => {
  try { window.localStorage.setItem("__t", "1"); window.localStorage.removeItem("__t"); return true; } catch { return false; }
})();
async function storeGet(key, fallback) {
  try {
    if (hasStore) { const r = await window.storage.get(key); return r ? JSON.parse(r.value) : fallback; }
    if (hasLS) { const r = window.localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }
    return fallback;
  } catch { return fallback; }
}
async function storeSet(key, value) {
  try {
    if (hasStore) { await window.storage.set(key, JSON.stringify(value)); return; }
    if (hasLS) { window.localStorage.setItem(key, JSON.stringify(value)); }
  } catch {}
}

/* ---------- Formato ---------- */
const usd = (n) =>
  (isFinite(n) ? n : 0).toLocaleString("es-SV", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = (n) =>
  (isFinite(n) ? n : 0).toLocaleString("es-SV", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const btc = (n) => {
  if (!isFinite(n)) n = 0;
  return `₿ ${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 8 })}`;
};
const pct = (n) => `${n >= 0 ? "+" : ""}${(isFinite(n) ? n * 100 : 0).toFixed(2)}%`;
// hora local, no UTC: en El Salvador, después de las 6 p. m. UTC ya va en el día siguiente
const ahoraLocal = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const today = () => ahoraLocal().slice(0, 10);
/* llama a alCambiar(antes, ahora) cuando avanza la lectura, para que un formulario abierto no se quede atrás */
function useReloj(leer, alCambiar) {
  const ref = useRef(alCambiar);
  ref.current = alCambiar;
  useEffect(() => {
    let antes = leer();
    const iv = setInterval(() => {
      const ahora = leer();
      if (ahora !== antes) { ref.current(antes, ahora); antes = ahora; }
    }, 5000);
    return () => clearInterval(iv);
  }, []);
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const num = (v) => { const x = parseFloat(String(v).replace(",", ".")); return isFinite(x) ? x : 0; };
const d2 = (n) => (isFinite(n) ? (Math.round(n * 100) / 100).toString() : "");
const d8 = (n) => (isFinite(n) ? (Math.round(n * 1e8) / 1e8).toString() : "");

const mono = { fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace", fontVariantNumeric: "tabular-nums" };

/* ---------- Fuentes de precio ---------- */
// REST: se prueban en orden; si una falla (red, 403/429, timeout) se pasa a la siguiente.
// Coinbase primero: es la misma fuente que el WebSocket, y CoinGecko bloquea algunas IPs (403 de CloudFront)
const FUENTES = [
  { nombre: "Coinbase", url: "https://api.coinbase.com/v2/prices/BTC-USD/spot", leer: (d) => parseFloat(d?.data?.amount) },
  { nombre: "CoinGecko", url: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd", leer: (d) => d?.bitcoin?.usd },
];
// WebSocket público de Coinbase: una lectura por operación, sin API key
const WS_URL = "wss://ws-feed.exchange.coinbase.com";
const WS_MIN_MS = 2000;       // como mucho una actualización cada 2 s, para no re-renderizar en cada operación
const WS_SILENCIO_MS = 60000; // sin mensajes en este tiempo: conexión muerta, reconectar
const POLL_MS = 30000;        // consulta REST de respaldo
const TIMEOUT_MS = 8000;
const VIEJO_MS = 90000;       // sin lecturas en este tiempo: el precio se marca como desactualizado

async function consultarPrecio() {
  let ultimoError;
  for (const f of FUENTES) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(f.url, { signal: ctrl.signal, cache: "no-store" });
      if (!r.ok) throw new Error(`${f.nombre} HTTP ${r.status}`);
      const p = Number(f.leer(await r.json()));
      if (p > 0) return { precio: p, fuente: f.nombre };
      throw new Error(`${f.nombre}: respuesta sin precio`);
    } catch (e) {
      ultimoError = e;
    } finally {
      clearTimeout(t);
    }
  }
  throw ultimoError || new Error("sin fuentes");
}

/* ---------- Alertas de precio ---------- */
const TITULO = "Control BTC";
const canNotify = () => typeof window !== "undefined" && "Notification" in window;
const notifPerm = () => (canNotify() ? Notification.permission : "unsupported");

function notify(title, body) {
  try {
    if (canNotify() && Notification.permission === "granted") new Notification(title, { body, tag: "btc-" + uid() });
  } catch {}
}
/* beep sintetizado: sin archivos de audio que cargar */
function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type = "sine"; o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.45);
    o.start(); o.stop(ctx.currentTime + 0.45);
    setTimeout(() => ctx.close(), 700);
  } catch {}
}
/* una alerta se dispara solo al CRUZAR el objetivo, no por estar del otro lado */
const cruzo = (a, antes, ahora) =>
  a.tipo === "sube" ? antes < num(a.precio) && ahora >= num(a.precio)
                    : antes > num(a.precio) && ahora <= num(a.precio);

/* ---------- Importador (pegar lote: fecha, inversión, BTC) ---------- */
function parseFecha(s) {
  s = String(s).trim().split(/\s+/)[0]; // descarta la hora
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const p = s.split("/");
  if (p.length === 3) {
    let [d, mo, y] = p;
    if (y.length === 2) y = "20" + y;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}
function parseNum(s) {
  s = String(s).replace(/[^0-9.,-]/g, "");
  if (s.includes(".") && s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (s.includes(",")) s = s.replace(",", ".");
  return parseFloat(s) || 0;
}
function parseRows(text) {
  const out = [];
  String(text).split(/\r?\n/).forEach((line) => {
    line = line.trim();
    if (!line) return;
    if (/fecha/i.test(line) && /btc/i.test(line)) return; // salta encabezado
    let parts = line.split("\t");
    if (parts.length < 3) parts = line.split(/\s{2,}/);
    if (parts.length < 3) parts = line.split(/\s*[|;]\s*/);
    if (parts.length < 3) return;
    const fecha = parseFecha(parts[0]);
    const inv = parseNum(parts[1]);
    const b = parseNum(parts[2]);
    if (!fecha || inv <= 0 || b <= 0) return;
    out.push({ fecha, inv, btc: b, precio: inv / b });
  });
  return out;
}
/* Ejemplo genérico que se muestra como marcador en el importador. */
const EJEMPLO_IMPORT = [
  ["15/01/2026 10:30", "$100,00", "0,00152000"],
  ["03/02/2026 18:05", "50", "0,00074500"],
  ["27/02/2026", "200", "0,00291000"],
].map((r) => r.join("\t")).join("\n");

/* ================================================================= */
export default function App() {
  const [tab, setTab] = useState("dash");
  const [purchases, setPurchases] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [price, setPrice] = useState(0);
  const [priceStatus, setPriceStatus] = useState("idle"); // idle | loading | live | error | manual
  const [lastUpdated, setLastUpdated] = useState(0);
  const [fuente, setFuente] = useState("");
  const [tick, setTick] = useState(0); // -1 baja, 0 igual, 1 sube
  const [loaded, setLoaded] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [chivo, setChivo] = useState([]); // cotizaciones de Chivo registradas para calibrar su precio
  const [onboarded, setOnboarded] = useState(true); // hasta cargar, no parpadea la bienvenida
  const prevPrice = useRef(0);
  const priceRef = useRef(0);      // último precio mostrado (para la flecha ▲▼)
  const lecturaRef = useRef(0);    // hora de la última lectura en vivo aplicada
  const manualRef = useRef(false); // precio escrito a mano: no se pisa hasta tocar refrescar

  /* cargar */
  useEffect(() => {
    (async () => {
      const p = await storeGet("btc.purchases", []);
      const w = await storeGet("btc.withdrawals", []);
      const s = await storeGet("btc.settings", {});
      const al = await storeGet("btc.alerts", []);
      const ob = await storeGet("btc.onboarded", false);
      const ch = await storeGet("btc.chivo", []);
      setChivo(Array.isArray(ch) ? ch : []);
      setPurchases(Array.isArray(p) ? p : []);
      setWithdrawals(Array.isArray(w) ? w : []);
      setAlerts(Array.isArray(al) ? al : []);
      // si ya hay datos, no tiene sentido la bienvenida aunque no exista la marca
      setOnboarded(Boolean(ob) || (Array.isArray(p) && p.length > 0) || (Array.isArray(w) && w.length > 0));
      if (s.price) { setPrice(s.price); priceRef.current = s.price; }
      setLoaded(true);
      fetchPrice({ fallback: s.price });
    })();
  }, []);

  /* respaldo REST cada 30s: solo consulta si el WebSocket no trajo nada reciente */
  useEffect(() => {
    const iv = setInterval(() => {
      if (Date.now() - lecturaRef.current >= POLL_MS) fetchPrice({ silent: true });
    }, POLL_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") { document.title = TITULO; fetchPrice({ silent: true }); }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(iv); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  /* tiempo real: WebSocket de Coinbase, con reconexión y backoff */
  useEffect(() => {
    if (typeof WebSocket === "undefined") return;
    let ws, reintento = 0, tReconectar, tFlush, tSilencio, cerrado = false;
    let ultimoEmit = 0, pendiente = 0;

    const flush = () => {
      tFlush = null;
      if (!pendiente) return;
      ultimoEmit = Date.now();
      aplicarPrecio(pendiente, "Coinbase (WS)");
      pendiente = 0;
    };
    const vigilarSilencio = () => {
      clearTimeout(tSilencio);
      tSilencio = setTimeout(() => ws && ws.close(), WS_SILENCIO_MS);
    };
    const conectar = () => {
      try { ws = new WebSocket(WS_URL); } catch { return programar(); }
      ws.onopen = () => {
        reintento = 0;
        ws.send(JSON.stringify({ type: "subscribe", product_ids: ["BTC-USD"], channels: ["ticker"] }));
        vigilarSilencio();
      };
      ws.onmessage = (e) => {
        vigilarSilencio();
        let d;
        try { d = JSON.parse(e.data); } catch { return; }
        if (d.type !== "ticker" || d.product_id !== "BTC-USD") return;
        const p = parseFloat(d.price);
        if (!(p > 0)) return;
        pendiente = p;
        const espera = WS_MIN_MS - (Date.now() - ultimoEmit);
        if (espera <= 0) flush();
        else if (!tFlush) tFlush = setTimeout(flush, espera);
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => { clearTimeout(tSilencio); if (!cerrado) programar(); };
    };
    const programar = () => {
      clearTimeout(tReconectar);
      tReconectar = setTimeout(conectar, Math.min(30000, 1000 * 2 ** reintento++));
    };

    conectar();
    return () => {
      cerrado = true;
      clearTimeout(tReconectar); clearTimeout(tFlush); clearTimeout(tSilencio);
      if (ws) { ws.onclose = null; ws.close(); }
    };
  }, []);

  /* evaluar alertas en cada lectura de precio */
  useEffect(() => {
    if (!loaded || !price) return;
    const antes = prevPrice.current;
    prevPrice.current = price;
    if (!antes) return; // primera lectura: solo sirve de referencia
    const hits = alerts.filter((a) => !a.firedAt && cruzo(a, antes, price));
    if (!hits.length) return;
    const ids = new Set(hits.map((a) => a.id));
    setAlerts((prev) => prev.map((a) => (ids.has(a.id) ? { ...a, firedAt: Date.now(), firedPrice: price } : a)));
    hits.forEach((a) => notify(
      `BTC ${a.tipo === "sube" ? "subió a" : "bajó a"} ${usd0(price)}`,
      a.nota || `Alerta: ${a.tipo === "sube" ? "≥" : "≤"} ${usd0(num(a.precio))}`,
    ));
    beep();
    if (document.visibilityState !== "visible") document.title = `🔔 ${usd0(price)} · ${TITULO}`;
  }, [price, loaded, alerts]);

  /* marcar como vistas al abrir la pestaña */
  useEffect(() => {
    if (tab !== "alertas") return;
    setAlerts((prev) => (prev.some((a) => a.firedAt && !a.visto) ? prev.map((a) => (a.firedAt ? { ...a, visto: true } : a)) : prev));
  }, [tab]);

  /* otra pestaña guardó: se toma lo suyo. Sin esto, la pestaña vieja guarda encima y borra lo nuevo.
     Se relee también al volver a la vista, porque una pestaña congelada no recibe el aviso. */
  useEffect(() => {
    if (!loaded || hasStore || !hasLS) return;
    const claves = { "btc.purchases": setPurchases, "btc.withdrawals": setWithdrawals, "btc.alerts": setAlerts, "btc.chivo": setChivo };
    const releer = (clave) => {
      const texto = window.localStorage.getItem(clave);
      let v;
      try { v = JSON.parse(texto); } catch { return; }
      if (clave === "btc.onboarded") { if (v === true) setOnboarded(true); return; }
      if (Array.isArray(v)) claves[clave]((prev) => (JSON.stringify(prev) === texto ? prev : v));
    };
    const todas = [...Object.keys(claves), "btc.onboarded"];
    const alGuardar = (e) => { if (todas.includes(e.key)) releer(e.key); };
    const alVolver = () => { if (document.visibilityState === "visible") todas.forEach(releer); };
    window.addEventListener("storage", alGuardar);
    window.addEventListener("pageshow", alVolver);
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.removeEventListener("storage", alGuardar);
      window.removeEventListener("pageshow", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [loaded]);

  /* guardar */
  useEffect(() => { if (loaded) storeSet("btc.purchases", purchases); }, [purchases, loaded]);
  useEffect(() => { if (loaded) storeSet("btc.withdrawals", withdrawals); }, [withdrawals, loaded]);
  useEffect(() => { if (loaded) storeSet("btc.alerts", alerts); }, [alerts, loaded]);
  useEffect(() => { if (loaded) storeSet("btc.onboarded", onboarded); }, [onboarded, loaded]);
  useEffect(() => { if (loaded) storeSet("btc.chivo", chivo); }, [chivo, loaded]);
  useEffect(() => { if (loaded && price) storeSet("btc.settings", { price }); }, [price, loaded]);

  /* aplica una lectura en vivo (REST o WebSocket) */
  function aplicarPrecio(p, origen, desde = 0) {
    if (manualRef.current) return;
    if (desde && lecturaRef.current > desde) return; // llegó tarde: ya hay una lectura más nueva
    const old = priceRef.current;
    priceRef.current = p;
    lecturaRef.current = Date.now();
    setTick(old ? (p > old ? 1 : p < old ? -1 : 0) : 0);
    setPrice(p);
    setLastUpdated(lecturaRef.current);
    setFuente(origen);
    setPriceStatus("live");
  }

  async function fetchPrice(opts = {}) {
    const { silent = false, fallback } = opts;
    if (manualRef.current) return;
    if (!silent) setPriceStatus("loading");
    const desde = Date.now();
    try {
      const { precio, fuente: f } = await consultarPrecio();
      aplicarPrecio(precio, f, desde);
    } catch {
      // en silencio no se toca el estado: si no llegan lecturas, el badge lo marca como desactualizado
      if (!silent && lecturaRef.current <= desde) setPriceStatus(fallback ? "manual" : "error");
    }
  }

  /* precio que viene de un respaldo: se muestra hasta que llegue una lectura en vivo */
  function precioRespaldo(pr) {
    if (!(pr > 0) || lecturaRef.current) return;
    setPrice(pr); priceRef.current = pr; setPriceStatus("manual");
    fetchPrice({ silent: true });
  }

  /* ---------- Métricas globales (costo promedio ponderado) ---------- */
  const m = useMemo(() => {
    const btcComprado = purchases.reduce((a, p) => a + num(p.btc), 0);
    const invertido = purchases.reduce((a, p) => a + num(p.btc) * num(p.precio) + num(p.fee), 0);
    const costoProm = btcComprado > 0 ? invertido / btcComprado : 0;

    const btcRetirado = withdrawals.reduce((a, w) => a + num(w.btc), 0);
    const recibido = withdrawals.reduce((a, w) => a + num(w.btc) * num(w.precio) - num(w.fee), 0);
    const gananciaRealizada = withdrawals.reduce(
      (a, w) => a + (num(w.btc) * num(w.precio) - num(w.fee) - num(w.btc) * costoProm), 0);

    const saldoBTC = btcComprado - btcRetirado;
    const valorSaldo = saldoBTC * price;
    const costoSaldo = saldoBTC * costoProm;
    const gananciaNoRealizada = valorSaldo - costoSaldo;
    const gananciaTotal = gananciaRealizada + gananciaNoRealizada;
    const roi = invertido > 0 ? gananciaTotal / invertido : 0;
    const patrimonio = valorSaldo + recibido; // valor de lo que tienes + efectivo ya retirado

    return { btcComprado, invertido, costoProm, btcRetirado, recibido, gananciaRealizada,
      saldoBTC, valorSaldo, costoSaldo, gananciaNoRealizada, gananciaTotal, roi, patrimonio };
  }, [purchases, withdrawals, price]);

  const NAV = [
    { id: "dash", label: "Dashboard", icon: LayoutDashboard },
    { id: "compras", label: "Compras", icon: ShoppingCart },
    { id: "retiros", label: "Retiros", icon: Banknote },
    { id: "proy", label: "Proyección", icon: LineChart },
    { id: "alertas", label: "Alertas", icon: Bell },
    { id: "mercado", label: "Mercado", icon: Activity },
  ];
  const sinVer = alerts.filter((a) => a.firedAt && !a.visto).length;
  const activas = alerts.filter((a) => !a.firedAt).length;

  return (
    <div style={{ background: C.bg, color: C.text, minHeight: "100vh", fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif" }}>
      <style>{styleSheet}</style>
      <div style={{ maxWidth: 1120, margin: "0 auto", padding: "18px 16px 60px" }}>

        {/* ---------- Header ---------- */}
        <header className="flex items-center justify-between" style={{ marginBottom: 18, gap: 10 }}>
          <div className="flex items-center" style={{ gap: 11 }}>
            <div style={{ width: 40, height: 40, borderRadius: 11, background: C.orange, display: "grid", placeItems: "center", boxShadow: `0 0 24px ${C.orangeDim}66` }}>
              <Bitcoin size={23} color="#111" strokeWidth={2.4} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: -0.2 }}>Control BTC</div>
              <div className="app-sub" style={{ fontSize: 11.5, color: C.mut2, letterSpacing: 0.3, textTransform: "uppercase" }}>Libro de compras &amp; retiros</div>
            </div>
          </div>
          <PriceBadge price={price} status={priceStatus} tick={tick} lastUpdated={lastUpdated} fuente={fuente}
            onRefresh={() => { manualRef.current = false; fetchPrice({ fallback: price }); }}
            onSet={(v) => { if (!(v > 0)) return; manualRef.current = true; priceRef.current = v; setTick(0); setPrice(v); setPriceStatus("manual"); }} />
        </header>

        {!onboarded ? (
          <Bienvenida
            price={price}
            onEmpezar={() => { setOnboarded(true); setTab("compras"); }}
            onApertura={({ btc: b, total, fecha }) => {
              setPurchases([{ id: uid(), fecha: fecha || today(), btc: String(num(b)), precio: String(num(total) / num(b)), fee: "0" }]);
              setOnboarded(true);
              setTab("dash");
            }}
            onRestaurar={({ purchases: p, withdrawals: w, alerts: al, chivo: ch, price: pr }) => {
              setPurchases(p); setWithdrawals(w); setAlerts(al); if (ch) setChivo(ch);
              precioRespaldo(pr);
              setOnboarded(true);
              setTab("dash");
            }}
          />
        ) : (
        <>
        {/* ---------- Nav ---------- */}
        <nav className="flex app-nav" style={{ gap: 6, background: C.bg2, padding: 5, borderRadius: 13, border: `1px solid ${C.line}`, marginBottom: 18, overflowX: "auto" }}>
          {NAV.map((n) => {
            const on = tab === n.id;
            const Icon = n.icon;
            return (
              <button key={n.id} onClick={() => setTab(n.id)} className="tab-btn"
                style={{ flex: "1 0 auto", display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "9px 14px", borderRadius: 9,
                  background: on ? C.card : "transparent", color: on ? C.text : C.mut, fontWeight: on ? 650 : 500, fontSize: 13.5,
                  border: on ? `1px solid ${C.line}` : "1px solid transparent", cursor: "pointer", whiteSpace: "nowrap" }}>
                <Icon size={16} color={on ? C.orange : C.mut2} /> {n.label}
                {n.id === "alertas" && (sinVer > 0 || activas > 0) && (
                  <span className="tab-badge" style={{ ...mono, fontSize: 10.5, fontWeight: 700, borderRadius: 20, padding: "1px 6px",
                    background: sinVer > 0 ? C.red : C.line, color: sinVer > 0 ? "#fff" : C.mut }}>
                    {sinVer > 0 ? sinVer : activas}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <Backup purchases={purchases} withdrawals={withdrawals} alerts={alerts} chivo={chivo} price={price}
          onRestore={({ purchases: p, withdrawals: w, alerts: al, chivo: ch, price: pr }) => {
            setPurchases(p);
            setWithdrawals(w);
            setAlerts(al);
            if (ch) setChivo(ch);
            precioRespaldo(pr);
          }} />

        {tab === "dash" && <Dashboard m={m} price={price} purchases={purchases} onGoTo={setTab} />}
        {tab === "compras" && <Compras purchases={purchases} setPurchases={setPurchases} price={price} costoProm={m.costoProm} />}
        {tab === "retiros" && <Retiros withdrawals={withdrawals} setWithdrawals={setWithdrawals} price={price} costoProm={m.costoProm} saldoBTC={m.saldoBTC} />}
        {tab === "proy" && <Proyeccion m={m} price={price} setPrice={setPrice} />}
        {tab === "alertas" && <Alertas alerts={alerts} setAlerts={setAlerts} price={price} m={m} />}
        {tab === "mercado" && <Mercado price={price} m={m} chivo={chivo} setChivo={setChivo} purchases={purchases} />}
        </>
        )}
      </div>
    </div>
  );
}

/* ================= Respaldo (exportar / restaurar) ================= */
function Backup({ purchases, withdrawals, alerts, chivo, price, onRestore }) {
  const fileRef = useRef(null);
  const [msg, setMsg] = useState(null); // { text, error }

  const flash = (text, error = false) => {
    setMsg({ text, error });
    setTimeout(() => setMsg(null), 5000);
  };

  const exportar = () => {
    const data = {
      app: "btc-control",
      version: 1,
      exportadoEn: new Date().toISOString(),
      purchases,
      withdrawals,
      alerts,
      chivo,
      settings: { price },
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `btc-control-respaldo-${today()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flash(`Respaldo descargado · ${purchases.length} compra(s), ${withdrawals.length} retiro(s)`);
  };

  const restaurar = async (file) => {
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      const p = Array.isArray(d?.purchases) ? d.purchases : null;
      const w = Array.isArray(d?.withdrawals) ? d.withdrawals : null;
      if (!p && !w) throw new Error("formato no reconocido");
      const np = (p || []).map((r) => ({ ...r, id: r.id || uid() }));
      const nw = (w || []).map((r) => ({ ...r, id: r.id || uid() }));
      const ok = window.confirm(
        `Se REEMPLAZARÁN tus datos actuales (${purchases.length} compra(s), ${withdrawals.length} retiro(s))\n` +
        `por los del respaldo (${np.length} compra(s), ${nw.length} retiro(s)).\n\n¿Continuar?`
      );
      if (!ok) return;
      const na = (Array.isArray(d?.alerts) ? d.alerts : []).map((r) => ({ ...r, id: r.id || uid() }));
      // los respaldos viejos no traen cotizaciones de Chivo: en ese caso se conservan las actuales
      const nc = Array.isArray(d?.chivo) ? d.chivo : null;
      onRestore({ purchases: np, withdrawals: nw, alerts: na, chivo: nc, price: num(d?.settings?.price) });
      flash(`Respaldo restaurado · ${np.length} compra(s), ${nw.length} retiro(s)`);
    } catch (e) {
      flash(`No se pudo leer el archivo (${e.message}). ¿Es un respaldo .json de Control BTC?`, true);
    }
  };

  return (
    <div className="flex items-center justify-between" style={{ marginBottom: 18, flexWrap: "wrap", gap: 10 }}>
      <span style={{ fontSize: 11.5, color: msg ? (msg.error ? C.red : C.green) : C.mut2 }}>
        {msg ? msg.text : "Tus datos viven solo en este navegador. Descarga un respaldo de vez en cuando."}
      </span>
      <div className="flex" style={{ gap: 8 }}>
        <button onClick={exportar} style={btnGhost} title="Descargar un .json con compras, retiros y precio">
          <Download size={14} color={C.mut} /> Exportar respaldo
        </button>
        <button onClick={() => fileRef.current?.click()} style={btnGhost} title="Cargar un respaldo .json (reemplaza los datos actuales)">
          <RotateCcw size={14} color={C.mut} /> Restaurar respaldo
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: "none" }}
          onChange={(e) => { restaurar(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
    </div>
  );
}

/* ================= Badge de precio ================= */
function PriceBadge({ price, status, tick, lastUpdated, fuente, onRefresh, onSet }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState("");
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => { const iv = setInterval(() => setAhora(Date.now()), 5000); return () => clearInterval(iv); }, []);
  // "en vivo" solo si la última lectura es reciente; si no, se avisa aunque no haya habido un error explícito
  if (status === "live" && lastUpdated && ahora - lastUpdated > VIEJO_MS) status = "stale";
  const label = { live: "En vivo", stale: "Desactualizado", loading: "Cargando…", error: "Sin conexión", manual: "Manual", idle: "—" }[status] || "";
  const dot = { live: C.green, stale: C.orange, loading: C.orange, error: C.red, manual: C.blue, idle: C.mut2 }[status];
  const up = tick > 0, down = tick < 0;
  const tickColor = up ? C.green : down ? C.red : C.mut2;
  const hora = lastUpdated ? new Date(lastUpdated).toLocaleTimeString("es-SV", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : null;
  return (
    <div className="price-badge" style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, padding: "8px 11px", minWidth: 176 }}>
      <div className="flex items-center justify-between" style={{ marginBottom: 2 }}>
        <span style={{ fontSize: 10.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5, display: "flex", alignItems: "center", gap: 5 }}>
          <span className={status === "live" ? "pulse" : ""} style={{ width: 6, height: 6, borderRadius: 6, background: dot, display: "inline-block" }} /> BTC/USD · {label}
        </span>
        <span title={status === "manual" ? "Volver al precio en vivo" : "Actualizar precio"} style={{ display: "inline-flex" }}>
          <RefreshCw size={13} color={C.mut} style={{ cursor: "pointer" }} className={status === "loading" ? "spin" : ""} onClick={onRefresh} />
        </span>
      </div>
      {edit ? (
        <div className="flex items-center" style={{ gap: 6 }}>
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder={String(Math.round(price) || "")}
            onKeyDown={(e) => { if (e.key === "Enter") { onSet(num(v)); setEdit(false); setV(""); } }}
            style={{ ...mono, width: 92, background: C.bg2, border: `1px solid ${C.line}`, color: C.text, borderRadius: 7, padding: "3px 6px", fontSize: 15 }} />
          <button onClick={() => { onSet(num(v)); setEdit(false); setV(""); }} style={{ ...btnMini }}>OK</button>
        </div>
      ) : (
        <div className="flex items-center" style={{ gap: 6, cursor: "pointer" }} onClick={() => setEdit(true)} title="Editar precio manualmente">
          <span style={{ ...mono, fontSize: 19, fontWeight: 700, color: status === "live" && tick !== 0 ? tickColor : C.text }}>
            {price ? usd0(price) : "—"}
          </span>
          {status === "live" && tick !== 0 && <span style={{ color: tickColor, fontSize: 13, fontWeight: 700 }}>{up ? "▲" : "▼"}</span>}
        </div>
      )}
      {hora && !edit && (
        <div style={{ ...mono, fontSize: 9.5, color: status === "stale" ? C.orange : C.mut2, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>act. {hora}{fuente && status !== "manual" ? ` · ${fuente}` : ""}</div>
      )}
    </div>
  );
}

/* ================= DASHBOARD ================= */
function Dashboard({ m, price, purchases, onGoTo }) {
  const posT = m.gananciaTotal >= 0;
  const posR = m.gananciaRealizada >= 0;
  const posN = m.gananciaNoRealizada >= 0;

  if (purchases.length === 0) {
    return (
      <Empty icon={ShoppingCart} title="Aún no hay compras registradas"
        text="Registra tu primera compra de BTC para ver ganancias, saldo y proyección."
        cta="Registrar compra" onCta={() => onGoTo("compras")} />
    );
  }

  return (
    <div>
      {/* Patrimonio */}
      <div style={{ ...cardBox, padding: 20, marginBottom: 14, background: `linear-gradient(180deg, ${C.cardHi}, ${C.card})` }}>
        <div className="flex items-start justify-between" style={{ flexWrap: "wrap", gap: 14 }}>
          <div>
            <div style={{ fontSize: 11.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.6 }}>Valor generado</div>
            <div style={{ ...mono, fontSize: 38, fontWeight: 700, lineHeight: 1.05, marginTop: 4 }}>{usd(m.patrimonio)}</div>
            <div style={{ fontSize: 12, color: C.mut2, marginTop: 5, maxWidth: 330, lineHeight: 1.45 }}>
              BTC que tienes + efectivo que ya retiraste. No es saldo disponible.
            </div>
          </div>
          <div className="al-der">
            <div style={{ fontSize: 11.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.6 }}>Ganancia total</div>
            <div style={{ ...mono, fontSize: 30, fontWeight: 700, color: posT ? C.green : C.red, lineHeight: 1.05, marginTop: 4 }}>
              {posT ? "+" : ""}{usd(m.gananciaTotal)}
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 5, marginTop: 6, fontSize: 12.5, color: posT ? C.green : C.red,
              background: (posT ? C.green : C.red) + "1a", padding: "3px 9px", borderRadius: 20, fontWeight: 600 }}>
              {posT ? <TrendingUp size={14} /> : <TrendingDown size={14} />} ROI {pct(m.roi)}
            </div>
          </div>
        </div>

        {/* Desglose del patrimonio */}
        <div className="grid-hero" style={{ marginTop: 18 }}>
          <HeroStat label="Valor del saldo" value={usd(m.valorSaldo)} sub={btc(m.saldoBTC)} accent={C.orange} />
          <HeroStat label="Retirado (efectivo)" value={usd(m.recibido)} sub="Ya salió a dólares" accent={C.blue} />
        </div>
      </div>

      {/* KPIs */}
      <div className="grid-kpi" style={{ marginBottom: 14 }}>
        <Kpi label="Invertido" value={usd(m.invertido)} sub={`Costo prom. ${usd(m.costoProm)}/BTC`} />
        <Kpi label="Saldo en BTC" value={btc(m.saldoBTC)} sub={`Valor ${usd(m.valorSaldo)}`} accent={C.orange} />
        <Kpi label="Ganancia realizada" value={`${posR ? "+" : ""}${usd(m.gananciaRealizada)}`} sub="De retiros ya hechos" color={posR ? C.green : C.red} />
        <Kpi label="Ganancia no realizada" value={`${posN ? "+" : ""}${usd(m.gananciaNoRealizada)}`} sub="Del saldo a precio actual" color={posN ? C.green : C.red} />
      </div>

      {/* Composición */}
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={Wallet}>Composición del valor generado</SectionTitle>
        <Bar rows={[
          { label: "Costo del saldo (invertido vigente)", val: Math.max(m.costoSaldo, 0), color: C.mut2 },
          { label: "Ganancia no realizada", val: Math.max(m.gananciaNoRealizada, 0), color: C.orange },
          { label: "Efectivo retirado", val: Math.max(m.recibido, 0), color: C.blue },
        ]} />
      </div>

      {/* Ganancia por compra */}
      <div style={{ ...cardBox, padding: 16 }}>
        <SectionTitle icon={TrendingUp}>Ganancia por compra <span style={{ color: C.mut2, fontWeight: 500, fontSize: 12 }}>· evaluada a {usd(price)}</span></SectionTitle>
        <Ledger head={["Fecha", "BTC", "Precio compra", "Valor actual", "Ganancia", "%"]}>
          {[...purchases].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).map((p) => {
            const inv = num(p.btc) * num(p.precio) + num(p.fee);
            const val = num(p.btc) * price;
            const g = val - inv;
            const r = inv > 0 ? g / inv : 0;
            const pos = g >= 0;
            return (
              <tr key={p.id}>
                <td style={tdMut}>{p.fecha}</td>
                <td style={tdNum}>{num(p.btc).toFixed(8)}</td>
                <td style={tdNum}>{usd(num(p.precio))}</td>
                <td style={tdNum}>{usd(val)}</td>
                <td style={{ ...tdNum, color: pos ? C.green : C.red, fontWeight: 600 }}>{pos ? "+" : ""}{usd(g)}</td>
                <td style={{ ...tdNum, color: pos ? C.green : C.red }}>{pct(r)}</td>
              </tr>
            );
          })}
        </Ledger>
      </div>
    </div>
  );
}

/* ================= COMPRAS ================= */
function Compras({ purchases, setPurchases, price, costoProm }) {
  const [f, setF] = useState({ fecha: today(), btc: "", precio: "", total: "", fee: "" });
  useReloj(today, (antes, hoy) => setF((p) => (p.fecha === antes ? { ...p, fecha: hoy } : p)));
  const [last, setLast] = useState("total"); // qué campo manda: "precio" | "total"

  // valores efectivos (sincronizados)
  const bq = num(f.btc);
  const effPrecio = num(f.precio);
  const effTotal = num(f.total);
  const inversion = effTotal + num(f.fee);

  // handlers con cálculo en ambos sentidos
  const setBtc = (v) => setF((p) => {
    const n = { ...p, btc: v }; const b = num(v);
    if (b > 0) {
      if (last === "total" && num(p.total) > 0) n.precio = d2(num(p.total) / b);
      else if (num(p.precio) > 0) n.total = d2(b * num(p.precio));
    }
    return n;
  });
  const setPrecio = (v) => { setLast("precio"); setF((p) => {
    const n = { ...p, precio: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.total = d2(b * num(v));
    return n;
  }); };
  const setTotal = (v) => { setLast("total"); setF((p) => {
    const n = { ...p, total: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.precio = d2(num(v) / b);
    return n;
  }); };

  const add = () => {
    if (bq <= 0 || effPrecio <= 0) return;
    setPurchases((prev) => [...prev, { id: uid(), fecha: f.fecha || today(), btc: f.btc, precio: f.precio, fee: f.fee || "0" }]);
    setF({ fecha: today(), btc: "", precio: "", total: "", fee: "" });
    setLast("total");
  };
  const del = (id) => setPurchases((prev) => prev.filter((p) => p.id !== id));

  // edición de filas
  const [editId, setEditId] = useState(null);
  const [ed, setEd] = useState({});
  const [edLast, setEdLast] = useState("total"); // qué campo manda al editar
  const startEdit = (p) => {
    setEditId(p.id);
    setEd({ fecha: p.fecha, btc: p.btc, precio: p.precio, total: d2(num(p.btc) * num(p.precio)), fee: p.fee });
    setEdLast("total");
  };
  const cancelEdit = () => { setEditId(null); setEd({}); setEdLast("total"); };
  const saveEdit = () => {
    if (num(ed.btc) <= 0 || num(ed.precio) <= 0) return;
    setPurchases((prev) => prev.map((p) => (p.id === editId
      ? { ...p, fecha: ed.fecha || today(), btc: String(num(ed.btc)), precio: String(num(ed.precio)), fee: String(num(ed.fee) || 0) } : p)));
    cancelEdit();
  };

  // mismos cálculos que el formulario, aplicados a la fila en edición
  const edBtc = (v) => setEd((p) => {
    const n = { ...p, btc: v }; const b = num(v);
    if (b > 0) {
      if (edLast === "total" && num(p.total) > 0) n.precio = d2(num(p.total) / b);
      else if (num(p.precio) > 0) n.total = d2(b * num(p.precio));
    }
    return n;
  });
  const edPrecio = (v) => { setEdLast("precio"); setEd((p) => {
    const n = { ...p, precio: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.total = d2(b * num(v));
    return n;
  }); };
  const edTotal = (v) => { setEdLast("total"); setEd((p) => {
    const n = { ...p, total: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.precio = d2(num(v) / b);
    return n;
  }); };

  const ready = bq > 0 && effPrecio > 0;

  // importador de lote
  const [showImp, setShowImp] = useState(false);
  const [impText, setImpText] = useState("");
  const parsed = useMemo(() => parseRows(impText), [impText]);
  const impInv = parsed.reduce((a, r) => a + r.inv, 0);
  const impBtc = parsed.reduce((a, r) => a + r.btc, 0);
  const doImport = () => {
    if (parsed.length === 0) return;
    setPurchases((prev) => [...prev, ...parsed.map((r) => ({ id: uid(), fecha: r.fecha, btc: String(r.btc), precio: String(r.precio), fee: "0" }))]);
    setImpText("");
    setShowImp(false);
  };

  return (
    <div>
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={Plus}>Registrar compra</SectionTitle>
        <div className="grid-form">
          <Field label="Fecha"><input type="date" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} style={inp} /></Field>
          <Field label="Cantidad BTC"><input inputMode="decimal" placeholder="0.005" value={f.btc} onChange={(e) => setBtc(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} style={inp} /></Field>
          <Field label="Total de compra (USD)"><input inputMode="decimal" placeholder="100.00" value={f.total} onChange={(e) => setTotal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} style={{ ...inp, borderColor: last === "total" && effTotal > 0 ? C.orangeDim : C.line }} /></Field>
          <Field label="Precio por BTC (USD)"><input inputMode="decimal" placeholder={price ? String(Math.round(price)) : "0"} value={f.precio} onChange={(e) => setPrecio(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} style={{ ...inp, borderColor: last === "precio" && effPrecio > 0 ? C.orangeDim : C.line }} /></Field>
          <Field label="Comisión (USD)"><input inputMode="decimal" placeholder="0" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add()} style={inp} /></Field>
        </div>

        {/* Resumen calculado en vivo */}
        <div style={{ marginTop: 12, background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 11, padding: "11px 13px",
          display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }} className="calc-row">
          <Calc label="Cada BTC valía" value={ready ? usd(effPrecio) : "—"} hint={bq > 0 && effTotal > 0 ? `${d2(effTotal)} ÷ ${d8(bq)}` : "precio unitario"} />
          <Calc label="Valor de compra" value={ready ? usd(effTotal) : "—"} hint={`${d8(bq) || "0"} BTC`} accent />
          <Calc label="Inversión total" value={ready ? usd(inversion) : "—"} hint="+ comisión" />
        </div>

        <div className="flex items-center justify-between" style={{ marginTop: 12, flexWrap: "wrap", gap: 10 }}>
          <span style={{ fontSize: 12.5, color: C.mut }}>
            {ready && price > 0 && (
              <span style={{ color: effPrecio <= price ? C.green : C.red }}>
                {effPrecio <= price ? "▼ compraste por debajo" : "▲ compraste por encima"} del precio actual ({usd(price)})
              </span>
            )}
          </span>
          <button onClick={add} disabled={!ready} style={{ ...btnPrimary, opacity: ready ? 1 : 0.45, cursor: ready ? "pointer" : "not-allowed" }}><Plus size={16} /> Ingresar compra</button>
        </div>
        <div style={{ marginTop: 12, borderTop: `1px solid ${C.line}`, paddingTop: 12 }}>
          <button onClick={() => setShowImp((s) => !s)} style={{ background: "transparent", border: `1px solid ${C.line}`, color: C.mut, borderRadius: 9, padding: "7px 13px", fontSize: 12.5, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 7 }}>
            <Upload size={14} color={C.mut} /> {showImp ? "Ocultar importador" : "Importar lote (pegar tabla)"}
          </button>
        </div>
      </div>

      {showImp && (
        <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
          <SectionTitle icon={Upload}>Importar compras</SectionTitle>
          <p style={{ fontSize: 12, color: C.mut, marginTop: -6, marginBottom: 10, lineHeight: 1.5 }}>
            Una compra por línea: <b style={{ color: C.mut }}>fecha, inversión (USD), BTC</b> — separadas por tab, coma&nbsp;con&nbsp;punto&nbsp;y&nbsp;coma o varios espacios. Fechas en formato D/M/AAAA (la hora se ignora). El precio por BTC se calcula solo.
          </p>
          <textarea value={impText} onChange={(e) => setImpText(e.target.value)} spellCheck={false} placeholder={EJEMPLO_IMPORT}
            style={{ ...mono, width: "100%", minHeight: 160, background: C.bg2, border: `1px solid ${C.line}`, color: C.text, borderRadius: 10, padding: "10px 12px", fontSize: 12.5, outline: "none", resize: "vertical" }} />
          <div className="flex items-center justify-between" style={{ marginTop: 12, flexWrap: "wrap", gap: 10 }}>
            <span style={{ fontSize: 12.5, color: parsed.length ? C.mut : C.red }}>
              {parsed.length ? <>Se importarán <b style={{ color: C.text }}>{parsed.length}</b> compra(s) · Inversión <b style={{ ...mono, color: C.text }}>{usd(impInv)}</b> · <b style={{ ...mono, color: C.orange }}>{btc(impBtc)}</b></> : "Nada válido que importar todavía."}
            </span>
            <div className="flex" style={{ gap: 8 }}>
              <button onClick={() => setImpText("")} style={{ background: "transparent", border: `1px solid ${C.line}`, color: C.mut, borderRadius: 9, padding: "8px 13px", fontSize: 13, cursor: "pointer" }}>Vaciar</button>
              <button onClick={doImport} disabled={!parsed.length} style={{ ...btnPrimary, opacity: parsed.length ? 1 : 0.45, cursor: parsed.length ? "pointer" : "not-allowed" }}><Upload size={15} /> Importar {parsed.length || ""}</button>
            </div>
          </div>
        </div>
      )}

      <div style={{ ...cardBox, padding: 16 }}>
        <SectionTitle icon={ShoppingCart}>Compras registradas <span style={{ color: C.mut2, fontWeight: 500, fontSize: 12 }}>· {purchases.length}</span></SectionTitle>
        {purchases.length === 0 ? <MiniEmpty text="Sin compras todavía." /> : (
          <Ledger head={["Fecha", "BTC", "Precio", "Valor compra", "Comisión", "Invertido", ""]} minWidth={620}>
            {[...purchases].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).map((p) => {
              if (editId === p.id) {
                const valE = num(ed.total);
                return (
                  <tr key={p.id} style={{ background: C.bg2 }}>
                    <td style={tdBase}><input type="date" value={ed.fecha} onChange={(e) => setEd({ ...ed, fecha: e.target.value })} style={tinp} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.btc} onChange={(e) => edBtc(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right" }} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.precio} onChange={(e) => edPrecio(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right", borderColor: edLast === "precio" ? C.orangeDim : C.line }} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.total} onChange={(e) => edTotal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right", borderColor: edLast === "total" ? C.orangeDim : C.line }} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.fee} onChange={(e) => setEd({ ...ed, fee: e.target.value })} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right" }} /></td>
                    <td style={{ ...tdNum, fontWeight: 600 }}>{usd(valE + num(ed.fee))}</td>
                    <td style={{ ...tdBase, textAlign: "right", whiteSpace: "nowrap" }}>
                      <Check size={16} color={C.green} style={{ cursor: "pointer", marginRight: 10 }} onClick={saveEdit} />
                      <X size={16} color={C.mut2} style={{ cursor: "pointer" }} onClick={cancelEdit} />
                    </td>
                  </tr>
                );
              }
              const val = num(p.btc) * num(p.precio);
              return (
                <tr key={p.id}>
                  <td style={tdMut}>{p.fecha}</td>
                  <td style={tdNum}>{num(p.btc).toFixed(8)}</td>
                  <td style={tdNum}>{usd(num(p.precio))}</td>
                  <td style={{ ...tdNum, color: C.mut }}>{usd(val)}</td>
                  <td style={tdNum}>{usd(num(p.fee))}</td>
                  <td style={{ ...tdNum, fontWeight: 600 }}>{usd(val + num(p.fee))}</td>
                  <td style={{ ...tdBase, textAlign: "right", whiteSpace: "nowrap" }}>
                    <Pencil size={15} color={C.mut2} style={{ cursor: "pointer", marginRight: 10 }} className="edit" onClick={() => startEdit(p)} />
                    <Trash2 size={15} color={C.mut2} style={{ cursor: "pointer" }} className="del" onClick={() => del(p.id)} />
                  </td>
                </tr>
              );
            })}
          </Ledger>
        )}
      </div>
    </div>
  );
}

/* ================= RETIROS ================= */
function Retiros({ withdrawals, setWithdrawals, price, costoProm, saldoBTC }) {
  const [f, setF] = useState({ fecha: today(), btc: "", precio: "", total: "", fee: "" });
  useReloj(today, (antes, hoy) => setF((p) => (p.fecha === antes ? { ...p, fecha: hoy } : p)));
  const [last, setLast] = useState("total"); // qué campo manda: "precio" | "total"

  // valores efectivos (sincronizados)
  const bq = num(f.btc);
  const effPrecio = num(f.precio);
  const effTotal = num(f.total);          // bruto: BTC × precio, antes de comisión
  const recibe = effTotal - num(f.fee);   // neto que entra a tu bolsillo
  const gananciaPrev = recibe - bq * costoProm;
  const excede = bq > saldoBTC + 1e-9;
  const ready = bq > 0 && effPrecio > 0;

  // handlers con cálculo en ambos sentidos (BTC ↔ precio ↔ total)
  const setBtc = (v) => setF((p) => {
    const n = { ...p, btc: v }; const b = num(v);
    if (b > 0) {
      if (last === "total" && num(p.total) > 0) n.precio = d2(num(p.total) / b);
      else if (num(p.precio) > 0) n.total = d2(b * num(p.precio));
    }
    return n;
  });
  const setPrecio = (v) => { setLast("precio"); setF((p) => {
    const n = { ...p, precio: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.total = d2(b * num(v));
    return n;
  }); };
  const setTotal = (v) => { setLast("total"); setF((p) => {
    const n = { ...p, total: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.precio = d2(num(v) / b);
    return n;
  }); };

  const add = () => {
    if (bq <= 0 || effPrecio <= 0) return;
    setWithdrawals((prev) => [...prev, { id: uid(), fecha: f.fecha || today(), btc: f.btc, precio: f.precio, fee: f.fee || "0" }]);
    setF({ fecha: today(), btc: "", precio: "", total: "", fee: "" });
    setLast("total");
  };
  const del = (id) => setWithdrawals((prev) => prev.filter((w) => w.id !== id));

  // edición de filas
  const [editId, setEditId] = useState(null);
  const [ed, setEd] = useState({});
  const [edLast, setEdLast] = useState("rec"); // qué campo manda al editar: "precio" | "rec"
  const startEdit = (w) => {
    setEditId(w.id);
    setEd({ fecha: w.fecha, btc: w.btc, precio: w.precio, rec: d2(num(w.btc) * num(w.precio) - num(w.fee)), fee: w.fee });
    setEdLast("rec");
  };
  const cancelEdit = () => { setEditId(null); setEd({}); setEdLast("rec"); };
  const saveEdit = () => {
    if (num(ed.btc) <= 0 || num(ed.precio) <= 0) return;
    setWithdrawals((prev) => prev.map((w) => (w.id === editId
      ? { ...w, fecha: ed.fecha || today(), btc: String(num(ed.btc)), precio: String(num(ed.precio)), fee: String(num(ed.fee) || 0) } : w)));
    cancelEdit();
  };

  // mismos cálculos que el formulario: "Recibido" es neto (BTC × precio − comisión)
  const edBtc = (v) => setEd((p) => {
    const n = { ...p, btc: v }; const b = num(v);
    if (b > 0) {
      if (edLast === "rec" && num(p.rec) > 0) n.precio = d2((num(p.rec) + num(p.fee)) / b);
      else if (num(p.precio) > 0) n.rec = d2(b * num(p.precio) - num(p.fee));
    }
    return n;
  });
  const edPrecio = (v) => { setEdLast("precio"); setEd((p) => {
    const n = { ...p, precio: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.rec = d2(b * num(v) - num(p.fee));
    return n;
  }); };
  const edRec = (v) => { setEdLast("rec"); setEd((p) => {
    const n = { ...p, rec: v }; const b = num(p.btc);
    if (b > 0 && num(v) > 0) n.precio = d2((num(v) + num(p.fee)) / b);
    return n;
  }); };

  // importador de lote (fecha, recibido USD, BTC)
  const [showImp, setShowImp] = useState(false);
  const [impText, setImpText] = useState("");
  const parsed = useMemo(() => parseRows(impText), [impText]);
  const impRec = parsed.reduce((a, r) => a + r.inv, 0);
  const impBtc = parsed.reduce((a, r) => a + r.btc, 0);
  const doImport = () => {
    if (parsed.length === 0) return;
    setWithdrawals((prev) => [...prev, ...parsed.map((r) => ({ id: uid(), fecha: r.fecha, btc: String(r.btc), precio: String(r.precio), fee: "0" }))]);
    setImpText("");
    setShowImp(false);
  };

  const totRecibido = withdrawals.reduce((a, w) => a + num(w.btc) * num(w.precio) - num(w.fee), 0);
  const totGanancia = withdrawals.reduce((a, w) => a + (num(w.btc) * num(w.precio) - num(w.fee) - num(w.btc) * costoProm), 0);

  return (
    <div>
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={ArrowUpRight}>Registrar retiro / venta</SectionTitle>
        <div className="grid-form">
          <Field label="Fecha"><input type="date" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} style={inp} /></Field>
          <Field label="Cantidad BTC"><input inputMode="decimal" placeholder="0.003" value={f.btc} onChange={(e) => setBtc(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} style={inp} /></Field>
          <Field label="Total del retiro (USD)"><input inputMode="decimal" placeholder="100.00" value={f.total} onChange={(e) => setTotal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} style={{ ...inp, borderColor: last === "total" && effTotal > 0 ? C.orangeDim : C.line }} /></Field>
          <Field label="Precio por BTC (USD)"><input inputMode="decimal" placeholder={price ? String(Math.round(price)) : "0"} value={f.precio} onChange={(e) => setPrecio(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} style={{ ...inp, borderColor: last === "precio" && effPrecio > 0 ? C.orangeDim : C.line }} /></Field>
          <Field label="Comisión (USD)"><input inputMode="decimal" placeholder="0" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add()} style={inp} /></Field>
        </div>

        {/* Resumen calculado en vivo */}
        <div style={{ marginTop: 12, background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 11, padding: "11px 13px",
          display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }} className="calc-row">
          <Calc label="Cada BTC valía" value={ready ? usd(effPrecio) : "—"} hint={bq > 0 && effTotal > 0 ? `${d2(effTotal)} ÷ ${d8(bq)}` : "precio unitario"} />
          <Calc label="Valor del retiro" value={ready ? usd(effTotal) : "—"} hint={`${d8(bq) || "0"} BTC`} accent />
          <Calc label="Recibes (neto)" value={ready ? usd(recibe) : "—"} hint="− comisión" />
        </div>

        <div className="flex items-center justify-between" style={{ marginTop: 12, flexWrap: "wrap", gap: 10 }}>
          <div style={{ fontSize: 13, color: C.mut }}>
            {ready && <>Ganancia est. <b style={{ ...mono, color: gananciaPrev >= 0 ? C.green : C.red }}>{gananciaPrev >= 0 ? "+" : ""}{usd(gananciaPrev)}</b> <span style={{ color: C.mut2 }}>· vs costo prom. {usd(costoProm)}/BTC</span></>}
            {excede && <div style={{ color: C.red, fontSize: 12, marginTop: 3 }}>⚠ Excede tu saldo ({btc(saldoBTC)})</div>}
          </div>
          <button onClick={add} disabled={!ready} style={{ ...btnPrimary, opacity: ready ? 1 : 0.45, cursor: ready ? "pointer" : "not-allowed" }}><ArrowUpRight size={16} /> Ingresar retiro</button>
        </div>
        <div style={{ marginTop: 12, borderTop: `1px solid ${C.line}`, paddingTop: 12 }}>
          <button onClick={() => setShowImp((s) => !s)} style={{ background: "transparent", border: `1px solid ${C.line}`, color: C.mut, borderRadius: 9, padding: "7px 13px", fontSize: 12.5, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 7 }}>
            <Upload size={14} color={C.mut} /> {showImp ? "Ocultar importador" : "Importar lote (pegar tabla)"}
          </button>
        </div>
      </div>

      {showImp && (
        <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
          <SectionTitle icon={Upload}>Importar retiros</SectionTitle>
          <p style={{ fontSize: 12, color: C.mut, marginTop: -6, marginBottom: 10, lineHeight: 1.5 }}>
            Un retiro por línea: <b style={{ color: C.mut }}>fecha, recibido (USD), BTC</b> — separadas por tab, punto&nbsp;y&nbsp;coma o varios espacios. Fechas D/M/AAAA (la hora se ignora). El precio de venta se calcula solo.
          </p>
          <textarea value={impText} onChange={(e) => setImpText(e.target.value)} spellCheck={false}
            placeholder={"22/7/2026 10:30\t520,00\t0,00760000\n23/7/2026\t150\t0,00220000"}
            style={{ ...mono, width: "100%", minHeight: 140, background: C.bg2, border: `1px solid ${C.line}`, color: C.text, borderRadius: 10, padding: "10px 12px", fontSize: 12.5, outline: "none", resize: "vertical" }} />
          <div className="flex items-center justify-between" style={{ marginTop: 12, flexWrap: "wrap", gap: 10 }}>
            <span style={{ fontSize: 12.5, color: parsed.length ? C.mut : C.red }}>
              {parsed.length ? <>Se importarán <b style={{ color: C.text }}>{parsed.length}</b> retiro(s) · Recibido <b style={{ ...mono, color: C.text }}>{usd(impRec)}</b> · <b style={{ ...mono, color: C.orange }}>{btc(impBtc)}</b>{impBtc > saldoBTC + 1e-9 && <span style={{ color: C.red }}> · ⚠ supera tu saldo ({btc(saldoBTC)})</span>}</> : "Nada válido que importar todavía."}
            </span>
            <div className="flex" style={{ gap: 8 }}>
              <button onClick={() => setImpText("")} style={{ background: "transparent", border: `1px solid ${C.line}`, color: C.mut, borderRadius: 9, padding: "8px 13px", fontSize: 13, cursor: "pointer" }}>Vaciar</button>
              <button onClick={doImport} disabled={!parsed.length} style={{ ...btnPrimary, opacity: parsed.length ? 1 : 0.45, cursor: parsed.length ? "pointer" : "not-allowed" }}><Upload size={15} /> Importar {parsed.length || ""}</button>
            </div>
          </div>
        </div>
      )}

      <div className="grid-kpi" style={{ marginBottom: 14 }}>
        <Kpi label="Total retirado (efectivo)" value={usd(totRecibido)} sub={`${withdrawals.length} retiro(s)`} accent={C.blue} />
        <Kpi label="Ganancia de retiros" value={`${totGanancia >= 0 ? "+" : ""}${usd(totGanancia)}`} sub="vs costo promedio" color={totGanancia >= 0 ? C.green : C.red} />
        <Kpi label="BTC retirado" value={btc(withdrawals.reduce((a, w) => a + num(w.btc), 0))} sub="Salido de cartera" />
        <Kpi label="Saldo restante" value={btc(saldoBTC)} sub={usd(saldoBTC * price)} accent={C.orange} />
      </div>

      <div style={{ ...cardBox, padding: 16 }}>
        <SectionTitle icon={Banknote}>Resumen de retiros</SectionTitle>
        {withdrawals.length === 0 ? <MiniEmpty text="Sin retiros todavía." /> : (
          <Ledger head={["Fecha", "BTC", "Precio", "Recibido", "Ganancia", ""]} minWidth={560}>
            {[...withdrawals].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).map((w) => {
              if (editId === w.id) {
                const recE = num(ed.rec);
                const gE = recE - num(ed.btc) * costoProm;
                return (
                  <tr key={w.id} style={{ background: C.bg2 }}>
                    <td style={tdBase}><input type="date" value={ed.fecha} onChange={(e) => setEd({ ...ed, fecha: e.target.value })} style={tinp} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.btc} onChange={(e) => edBtc(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right" }} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.precio} onChange={(e) => edPrecio(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right", borderColor: edLast === "precio" ? C.orangeDim : C.line }} /></td>
                    <td style={tdBase}><input inputMode="decimal" value={ed.rec} onChange={(e) => edRec(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveEdit()} style={{ ...tinp, textAlign: "right", borderColor: edLast === "rec" ? C.orangeDim : C.line }} /></td>
                    <td style={{ ...tdNum, color: gE >= 0 ? C.green : C.red, fontWeight: 600 }}>{gE >= 0 ? "+" : ""}{usd(gE)}</td>
                    <td style={{ ...tdBase, textAlign: "right", whiteSpace: "nowrap" }}>
                      <Check size={16} color={C.green} style={{ cursor: "pointer", marginRight: 10 }} onClick={saveEdit} />
                      <X size={16} color={C.mut2} style={{ cursor: "pointer" }} onClick={cancelEdit} />
                    </td>
                  </tr>
                );
              }
              const rec = num(w.btc) * num(w.precio) - num(w.fee);
              const g = rec - num(w.btc) * costoProm;
              const pos = g >= 0;
              return (
                <tr key={w.id}>
                  <td style={tdMut}>{w.fecha}</td>
                  <td style={tdNum}>{num(w.btc).toFixed(8)}</td>
                  <td style={tdNum}>{usd(num(w.precio))}</td>
                  <td style={tdNum}>{usd(rec)}</td>
                  <td style={{ ...tdNum, color: pos ? C.green : C.red, fontWeight: 600 }}>{pos ? "+" : ""}{usd(g)}</td>
                  <td style={{ ...tdBase, textAlign: "right", whiteSpace: "nowrap" }}>
                    <Pencil size={15} color={C.mut2} style={{ cursor: "pointer", marginRight: 10 }} className="edit" onClick={() => startEdit(w)} />
                    <Trash2 size={15} color={C.mut2} style={{ cursor: "pointer" }} className="del" onClick={() => del(w.id)} />
                  </td>
                </tr>
              );
            })}
          </Ledger>
        )}
      </div>
    </div>
  );
}

/* ================= PROYECCIÓN ================= */
function Proyeccion({ m, price, setPrice }) {
  const base = price || m.costoProm || 1;
  const [target, setTarget] = useState(0);
  useEffect(() => { if (!target && base) setTarget(Math.round(base)); }, [base]);

  const tp = target || base;
  const projValorSaldo = m.saldoBTC * tp;
  const projNoRealizada = m.saldoBTC * (tp - m.costoProm);
  const projTotal = m.gananciaRealizada + projNoRealizada;
  const projPatrimonio = projValorSaldo + m.recibido;

  const min = Math.max(Math.round(m.costoProm * 0.6), 1);
  const max = Math.max(Math.round(base * 3), Math.ceil(tp * 1.1));

  const chart = useMemo(() => {
    const pts = [];
    const lo = Math.min(min, Math.round(m.costoProm));
    const hi = max;
    const step = (hi - lo) / 40;
    for (let p = lo; p <= hi; p += step) {
      pts.push({ precio: Math.round(p), ganancia: m.gananciaRealizada + m.saldoBTC * (p - m.costoProm) });
    }
    return pts;
  }, [m, min, max]);

  const scenarios = [
    { l: "Precio actual", mult: 1 },
    { l: "+25%", mult: 1.25 },
    { l: "+50%", mult: 1.5 },
    { l: "+100%", mult: 2 },
    { l: "+200%", mult: 3 },
  ];

  if (m.saldoBTC <= 1e-9) {
    return <Empty icon={Target} title="No hay saldo para proyectar" text="La proyección evalúa la ganancia potencial de tu saldo en BTC según su precio. Registra compras (o reduce retiros) para tener saldo." />;
  }
  const pos = projTotal >= 0;

  return (
    <div>
      <div style={{ ...cardBox, padding: 18, marginBottom: 14 }}>
        <SectionTitle icon={Target}>Simulador de precio</SectionTitle>
        <div className="flex items-baseline justify-between" style={{ marginBottom: 6, flexWrap: "wrap", gap: "8px 16px" }}>
          <div>
            <div style={{ fontSize: 11.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5 }}>Si BTC llega a (editable)</div>
            <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
              <span style={{ ...mono, fontSize: 30, fontWeight: 700, color: C.orange }}>$</span>
              <input inputMode="decimal" value={target || ""} onChange={(e) => setTarget(num(e.target.value))} placeholder={String(Math.round(base))}
                style={{ ...mono, fontSize: 30, fontWeight: 700, color: C.orange, background: "transparent", border: "none",
                  borderBottom: `2px solid ${C.orangeDim}`, outline: "none", width: 150, padding: "0 2px" }} />
            </div>
          </div>
          <div className="al-der">
            <div style={{ fontSize: 11.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5 }}>Ganancia total proyectada</div>
            <div style={{ ...mono, fontSize: 30, fontWeight: 700, color: pos ? C.green : C.red }}>{pos ? "+" : ""}{usd(projTotal)}</div>
          </div>
        </div>
        <input type="range" min={min} max={max} step={Math.max(1, Math.round((max - min) / 400))} value={tp}
          onChange={(e) => setTarget(num(e.target.value))} className="rng" style={{ width: "100%" }} />
        <div className="flex justify-between" style={{ ...mono, fontSize: 11, color: C.mut2, marginTop: 2 }}>
          <span>{usd0(min)}</span><span>break-even {usd0(m.costoProm)}</span><span>{usd0(max)}</span>
        </div>
        <div className="grid-kpi" style={{ marginTop: 16 }}>
          <Kpi label="Valor del saldo" value={usd(projValorSaldo)} sub={btc(m.saldoBTC)} accent={C.orange} />
          <Kpi label="Ganancia no realizada" value={`${projNoRealizada >= 0 ? "+" : ""}${usd(projNoRealizada)}`} sub="Solo del saldo" color={projNoRealizada >= 0 ? C.green : C.red} />
          <Kpi label="+ Ganancia realizada" value={usd(m.gananciaRealizada)} sub="Ya asegurada" />
          <Kpi label="Valor generado proyectado" value={usd(projPatrimonio)} sub="Saldo + efectivo retirado" accent={C.blue} />
        </div>
      </div>

      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={LineChart}>Curva de ganancia según el precio de BTC</SectionTitle>
        <div style={{ height: 240, marginTop: 8 }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chart} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="gpos" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={C.orange} stopOpacity={0.45} />
                  <stop offset="100%" stopColor={C.orange} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={C.line} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="precio" tick={{ fill: C.mut2, fontSize: 11 }} minTickGap={28} interval="preserveStartEnd" tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} stroke={C.line} />
              <YAxis tick={{ fill: C.mut2, fontSize: 11 }} tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`} stroke={C.line} width={44} />
              <Tooltip contentStyle={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 10, color: C.text }}
                labelFormatter={(v) => `BTC a ${usd0(v)}`} formatter={(v) => [usd(v), "Ganancia total"]} />
              <ReferenceLine x={Math.round(m.costoProm)} stroke={C.mut} strokeDasharray="4 4" label={{ value: "break-even", fill: C.mut, fontSize: 10, position: "insideTopLeft" }} />
              <ReferenceLine y={0} stroke={C.mut2} />
              <ReferenceLine x={Math.round(tp)} stroke={C.orange} strokeWidth={1.5} />
              <Area type="monotone" dataKey="ganancia" stroke={C.orange} strokeWidth={2} fill="url(#gpos)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div style={{ ...cardBox, padding: 16 }}>
        <SectionTitle icon={TrendingUp}>Escenarios rápidos</SectionTitle>
        <Ledger head={["Escenario", "Precio BTC", "Valor saldo", "Ganancia total", "vs invertido"]}>
          {scenarios.map((s) => {
            const p = base * s.mult;
            const gTot = m.gananciaRealizada + m.saldoBTC * (p - m.costoProm);
            const r = m.invertido > 0 ? gTot / m.invertido : 0;
            const pos2 = gTot >= 0;
            return (
              <tr key={s.l} style={{ cursor: "pointer" }} onClick={() => setTarget(Math.round(p))} className="scen">
                <td style={{ ...tdMut, color: C.text }}>{s.l}</td>
                <td style={tdNum}>{usd0(p)}</td>
                <td style={tdNum}>{usd(m.saldoBTC * p)}</td>
                <td style={{ ...tdNum, color: pos2 ? C.green : C.red, fontWeight: 600 }}>{pos2 ? "+" : ""}{usd(gTot)}</td>
                <td style={{ ...tdNum, color: pos2 ? C.green : C.red }}>{pct(r)}</td>
              </tr>
            );
          })}
        </Ledger>
        <p style={{ fontSize: 11.5, color: C.mut2, marginTop: 10, lineHeight: 1.5 }}>
          La proyección usa tu <b style={{ color: C.mut }}>costo promedio ponderado</b> ({usd(m.costoProm)}/BTC) como punto de equilibrio. Toca un escenario para cargarlo en el simulador. No es asesoría financiera: el precio real de BTC es impredecible.
        </p>
      </div>
    </div>
  );
}

/* ================= BIENVENIDA (primer uso) ================= */
function Bienvenida({ price, onEmpezar, onApertura, onRestaurar }) {
  const [modo, setModo] = useState(null); // null | "wallet" | "cero"
  const [f, setF] = useState({ btc: "", total: "", fecha: today() });
  useReloj(today, (antes, hoy) => setF((p) => (p.fecha === antes ? { ...p, fecha: hoy } : p)));
  const fileRef = useRef(null);
  const [err, setErr] = useState("");

  const bq = num(f.btc), tot = num(f.total);
  const precioMedio = bq > 0 && tot > 0 ? tot / bq : 0;
  const ready = bq > 0 && tot > 0;

  const leerArchivo = async (file) => {
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      const p = Array.isArray(d?.purchases) ? d.purchases : null;
      const w = Array.isArray(d?.withdrawals) ? d.withdrawals : null;
      if (!p && !w) throw new Error("no encontré compras ni retiros");
      onRestaurar({
        purchases: (p || []).map((r) => ({ ...r, id: r.id || uid() })),
        withdrawals: (w || []).map((r) => ({ ...r, id: r.id || uid() })),
        alerts: (Array.isArray(d?.alerts) ? d.alerts : []).map((r) => ({ ...r, id: r.id || uid() })),
        chivo: Array.isArray(d?.chivo) ? d.chivo : null,
        price: num(d?.settings?.price),
      });
    } catch (e) { setErr(`No pude leer el archivo: ${e.message}`); }
  };

  return (
    <div style={{ ...cardBox, padding: "32px 24px", maxWidth: 640, margin: "8px auto" }}>
      <div style={{ textAlign: "center", marginBottom: 26 }}>
        <div style={{ width: 54, height: 54, borderRadius: 15, background: C.orange, display: "grid", placeItems: "center",
          margin: "0 auto 14px", boxShadow: `0 0 28px ${C.orangeDim}66` }}>
          <Bitcoin size={30} color="#111" strokeWidth={2.4} />
        </div>
        <div style={{ fontWeight: 700, fontSize: 19 }}>Bienvenido a Control BTC</div>
        <div style={{ color: C.mut, fontSize: 13.5, marginTop: 7, lineHeight: 1.55, maxWidth: 420, margin: "7px auto 0" }}>
          Lleva el control de tus compras y retiros de bitcoin: ganancias, saldo y proyección.
          Tus datos se guardan <b style={{ color: C.mut }}>solo en este dispositivo</b> — no hay cuentas ni servidor.
        </div>
      </div>

      {!modo && (
        <div style={{ display: "grid", gap: 10 }}>
          <Opcion icon={Wallet} title="Ya tengo bitcoin en una wallet"
            text="Registra tu saldo actual como punto de partida. Es la forma más rápida de empezar con números correctos."
            onClick={() => setModo("wallet")} />
          <Opcion icon={Upload} title="Tengo un respaldo para importar"
            text="Restaura un archivo .json exportado desde otra instalación de Control BTC."
            onClick={() => fileRef.current?.click()} />
          <Opcion icon={Plus} title="Empezar de cero"
            text="Sin datos previos. Vas registrando cada compra a medida que las hagas."
            onClick={onEmpezar} />
          <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: "none" }}
            onChange={(e) => { leerArchivo(e.target.files?.[0]); e.target.value = ""; }} />
          {err && <div style={{ color: C.red, fontSize: 12.5, marginTop: 4 }}>{err}</div>}
        </div>
      )}

      {modo === "wallet" && (
        <div>
          <SectionTitle icon={Wallet}>Tu saldo actual</SectionTitle>
          <p style={{ fontSize: 12.5, color: C.mut, marginTop: -6, marginBottom: 14, lineHeight: 1.55 }}>
            Se creará <b style={{ color: C.mut }}>una compra de apertura</b> con estos datos. No necesitas el historial completo:
            basta con cuánto bitcoin tienes y cuánto te costó en total.
          </p>
          <div className="grid-form">
            <Field label="Bitcoin que tienes">
              <input inputMode="decimal" autoFocus placeholder="0.00250000" value={f.btc}
                onChange={(e) => setF({ ...f, btc: e.target.value })} style={inp} />
            </Field>
            <Field label="Cuánto invertiste en total (USD)">
              <input inputMode="decimal" placeholder="1000.00" value={f.total}
                onChange={(e) => setF({ ...f, total: e.target.value })} style={inp} />
            </Field>
            <Field label="Desde cuándo">
              <input type="date" value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} style={inp} />
            </Field>
          </div>

          <div style={{ marginTop: 12, background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 11, padding: "11px 13px",
            display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 10 }}>
            <Calc label="Tu costo promedio" value={ready ? usd(precioMedio) : "—"} hint="punto de equilibrio" accent />
            <Calc label={`Valor hoy${price ? ` a ${usd0(price)}` : ""}`} value={ready && price ? usd(bq * price) : "—"}
              hint={ready && price ? (bq * price >= tot ? "▲ vas ganando" : "▼ vas perdiendo") : "esperando precio"} />
          </div>

          <p style={{ fontSize: 11.5, color: C.mut2, marginTop: 10, lineHeight: 1.5 }}>
            Si no recuerdas cuánto invertiste, pon una estimación: el saldo en BTC será exacto igual,
            y solo el costo promedio quedará aproximado. Lo puedes corregir después en Compras.
          </p>

          <div className="flex items-center justify-between" style={{ marginTop: 16, gap: 10 }}>
            <button onClick={() => setModo(null)} style={btnGhost}>Volver</button>
            <button onClick={() => onApertura({ btc: f.btc, total: f.total, fecha: f.fecha })} disabled={!ready}
              style={{ ...btnPrimary, opacity: ready ? 1 : 0.45, cursor: ready ? "pointer" : "not-allowed" }}>
              <Check size={16} /> Crear mi registro
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
function Opcion({ icon: Icon, title, text, onClick }) {
  return (
    <button onClick={onClick} className="opcion" style={{ display: "flex", gap: 13, alignItems: "flex-start", textAlign: "left",
      background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 12, padding: "14px 16px", cursor: "pointer", width: "100%" }}>
      <div style={{ width: 34, height: 34, borderRadius: 9, background: C.card, display: "grid", placeItems: "center", flexShrink: 0 }}>
        <Icon size={17} color={C.orange} />
      </div>
      <div>
        <div style={{ fontWeight: 650, fontSize: 14, color: C.text }}>{title}</div>
        <div style={{ fontSize: 12.5, color: C.mut, marginTop: 3, lineHeight: 1.5 }}>{text}</div>
      </div>
    </button>
  );
}

/* ================= ALERTAS ================= */
function Alertas({ alerts, setAlerts, price, m }) {
  const [perm, setPerm] = useState(notifPerm());
  const [tipo, setTipo] = useState("baja");
  const [obj, setObj] = useState("");
  const [nota, setNota] = useState("");

  const objetivo = num(obj);
  // "sube" solo tiene sentido por encima del precio actual, y "baja" por debajo:
  // si no, la alerta nunca podría cruzarse y quedaría muerta.
  const valido = price > 0 && objetivo > 0 && (tipo === "sube" ? objetivo > price : objetivo < price);
  const motivo = !objetivo ? "" : !price ? "esperando precio…"
    : tipo === "sube" && objetivo <= price ? `Para "sube a" el objetivo debe ser mayor que ${usd0(price)}`
    : tipo === "baja" && objetivo >= price ? `Para "baja a" el objetivo debe ser menor que ${usd0(price)}` : "";

  const pedirPermiso = async () => {
    if (!canNotify()) return;
    try { setPerm(await Notification.requestPermission()); } catch {}
  };

  const add = () => {
    if (!valido) return;
    setAlerts((prev) => [...prev, { id: uid(), tipo, precio: String(objetivo), nota: nota.trim(), creada: Date.now(), firedAt: null }]);
    setObj(""); setNota("");
  };
  const del = (id) => setAlerts((prev) => prev.filter((a) => a.id !== id));
  const rearmar = (id) => setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, firedAt: null, firedPrice: null, visto: false } : a)));

  const preset = (p, t) => { setTipo(t); setObj(String(Math.round(p))); };
  const activas = alerts.filter((a) => !a.firedAt).sort((a, b) => num(b.precio) - num(a.precio));
  const disparadas = alerts.filter((a) => a.firedAt).sort((a, b) => b.firedAt - a.firedAt);

  return (
    <div>
      {/* estado de las notificaciones */}
      {perm !== "granted" && (
        <div style={{ ...cardBox, padding: 14, marginBottom: 14, borderLeft: `3px solid ${perm === "denied" ? C.red : C.orange}` }}>
          <div className="flex items-center justify-between" style={{ flexWrap: "wrap", gap: 10 }}>
            <div style={{ fontSize: 13, color: C.mut, lineHeight: 1.5 }}>
              {perm === "denied"
                ? <>Bloqueaste las notificaciones para este sitio. Habilítalas desde el candado 🔒 de la barra de direcciones; mientras tanto las alertas solo sonarán y se marcarán aquí.</>
                : perm === "unsupported"
                ? <>Tu navegador no soporta notificaciones. Las alertas igual suenan y quedan registradas aquí.</>
                : <>Activa las notificaciones del navegador para que te avise aunque estés en otra pestaña.</>}
            </div>
            {perm === "default" && <button onClick={pedirPermiso} style={btnPrimary}><Bell size={15} /> Activar notificaciones</button>}
          </div>
        </div>
      )}

      {/* crear */}
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={Plus}>Nueva alerta</SectionTitle>
        <div className="grid-form">
          <Field label="Condición">
            <div className="flex" style={{ gap: 6 }}>
              {[["baja", "Baja a", C.green], ["sube", "Sube a", C.red]].map(([t, lbl, col]) => (
                <button key={t} onClick={() => setTipo(t)} style={{ flex: 1, background: tipo === t ? col + "22" : C.bg2,
                  border: `1px solid ${tipo === t ? col : C.line}`, color: tipo === t ? col : C.mut, borderRadius: 9,
                  padding: "9px 6px", fontSize: 13, fontWeight: tipo === t ? 650 : 500, cursor: "pointer" }}>{lbl}</button>
              ))}
            </div>
          </Field>
          <Field label="Precio objetivo (USD)">
            <input inputMode="decimal" value={obj} onChange={(e) => setObj(e.target.value)} placeholder={price ? String(Math.round(price)) : "0"}
              onKeyDown={(e) => e.key === "Enter" && add()} style={{ ...inp, borderColor: motivo ? C.red : C.line }} />
          </Field>
          <Field label="Nota (opcional)">
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="comprar otros $50"
              onKeyDown={(e) => e.key === "Enter" && add()} style={{ ...inp, fontFamily: "inherit" }} />
          </Field>
          <Field label="&nbsp;">
            <button onClick={add} disabled={!valido} style={{ ...btnPrimary, width: "100%", justifyContent: "center",
              opacity: valido ? 1 : 0.45, cursor: valido ? "pointer" : "not-allowed" }}><Bell size={15} /> Crear alerta</button>
          </Field>
        </div>
        {motivo && <div style={{ fontSize: 12, color: C.red, marginTop: 8 }}>{motivo}</div>}

        {/* atajos basados en tus números */}
        {price > 0 && (
          <div style={{ marginTop: 14, borderTop: `1px solid ${C.line}`, paddingTop: 12 }}>
            <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 }}>Atajos</div>
            <div className="flex" style={{ gap: 8, flexWrap: "wrap" }}>
              {m.costoProm > price && <Chip onClick={() => preset(m.costoProm, "sube")} label={`Punto de equilibrio ${usd0(m.costoProm)}`} color={C.orange} />}
              {m.costoProm < price && <Chip onClick={() => preset(m.costoProm, "baja")} label={`Punto de equilibrio ${usd0(m.costoProm)}`} color={C.orange} />}
              <Chip onClick={() => preset(price * 0.95, "baja")} label={`−5% · ${usd0(price * 0.95)}`} color={C.green} />
              <Chip onClick={() => preset(price * 0.9, "baja")} label={`−10% · ${usd0(price * 0.9)}`} color={C.green} />
              <Chip onClick={() => preset(price * 1.05, "sube")} label={`+5% · ${usd0(price * 1.05)}`} color={C.red} />
              <Chip onClick={() => preset(price * 1.1, "sube")} label={`+10% · ${usd0(price * 1.1)}`} color={C.red} />
            </div>
          </div>
        )}
      </div>

      {/* activas */}
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={Bell}>Alertas activas <span style={{ color: C.mut2, fontWeight: 500, fontSize: 12 }}>· {activas.length}</span></SectionTitle>
        {activas.length === 0 ? <MiniEmpty text="Sin alertas activas. Crea una arriba." /> : (
          <Ledger head={["Condición", "Objetivo", "Falta", "Valor de tu saldo ahí", "Nota", ""]} minWidth={640}>
            {activas.map((a) => {
              const t = num(a.precio);
              const dist = price > 0 ? (t - price) / price : 0;
              const sube = a.tipo === "sube";
              return (
                <tr key={a.id}>
                  <td style={{ ...tdMut, color: sube ? C.red : C.green, whiteSpace: "nowrap" }}>{sube ? "▲ sube a" : "▼ baja a"}</td>
                  <td style={{ ...tdNum, fontWeight: 600 }}>{usd0(t)}</td>
                  <td style={{ ...tdNum, color: C.mut }}>{pct(dist)}</td>
                  <td style={tdNum}>{usd(m.saldoBTC * t)}</td>
                  <td style={{ ...tdBase, color: C.mut, fontSize: 12.5 }}>{a.nota || "—"}</td>
                  <td style={{ ...tdBase, textAlign: "right" }}>
                    <Trash2 size={15} color={C.mut2} style={{ cursor: "pointer" }} className="del" onClick={() => del(a.id)} />
                  </td>
                </tr>
              );
            })}
          </Ledger>
        )}
      </div>

      {/* disparadas */}
      {disparadas.length > 0 && (
        <div style={{ ...cardBox, padding: 16 }}>
          <SectionTitle icon={BellRing}>Historial de disparos <span style={{ color: C.mut2, fontWeight: 500, fontSize: 12 }}>· {disparadas.length}</span></SectionTitle>
          <Ledger head={["Cuándo", "Condición", "Objetivo", "Precio al disparar", "Nota", ""]} minWidth={640}>
            {disparadas.map((a) => {
              const sube = a.tipo === "sube";
              return (
                <tr key={a.id}>
                  <td style={tdMut}>{new Date(a.firedAt).toLocaleString("es-SV", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
                  <td style={{ ...tdMut, color: sube ? C.red : C.green, whiteSpace: "nowrap" }}>{sube ? "▲ subió a" : "▼ bajó a"}</td>
                  <td style={tdNum}>{usd0(num(a.precio))}</td>
                  <td style={{ ...tdNum, fontWeight: 600 }}>{usd0(num(a.firedPrice))}</td>
                  <td style={{ ...tdBase, color: C.mut, fontSize: 12.5 }}>{a.nota || "—"}</td>
                  <td style={{ ...tdBase, textAlign: "right", whiteSpace: "nowrap" }}>
                    <RotateCcw size={15} color={C.mut2} style={{ cursor: "pointer", marginRight: 10 }} className="edit" title="Volver a armar" onClick={() => rearmar(a.id)} />
                    <Trash2 size={15} color={C.mut2} style={{ cursor: "pointer" }} className="del" onClick={() => del(a.id)} />
                  </td>
                </tr>
              );
            })}
          </Ledger>
        </div>
      )}

      <p style={{ fontSize: 11.5, color: C.mut2, marginTop: 14, lineHeight: 1.6 }}>
        El precio llega en vivo mientras la app está abierta, así que las alertas solo se evalúan <b style={{ color: C.mut }}>con esta pestaña abierta</b> —
        si cierras el navegador no hay quien vigile. Una alerta se dispara al <b style={{ color: C.mut }}>cruzar</b> el objetivo y luego
        queda en el historial; puedes volver a armarla desde ahí. Los navegadores ralentizan las pestañas en segundo plano,
        así que en background la comprobación puede espaciarse a ~1 min.
      </p>
    </div>
  );
}
function Chip({ label, onClick, color }) {
  return (
    <button onClick={onClick} style={{ ...mono, background: C.bg2, border: `1px solid ${C.line}`, color, borderRadius: 20,
      padding: "5px 11px", fontSize: 11.5, cursor: "pointer", whiteSpace: "nowrap" }}>{label}</button>
  );
}

/* ================= MERCADO: precio de Chivo, señales y backtesting ================= */
const LADOS = { compra: "Comprar BTC", venta: "Vender BTC" };
const nombreFuente = (id) => FUENTES_MERCADO.find((f) => f.id === id)?.nombre || id;
const horaCorta = (seg) => new Date(seg * 1000).toLocaleString("es-SV", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const pct2 = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;
const COLOR_ESTADO = { favorable: C.green, neutral: C.mut2, caro: C.red };
const TXT_ESTADO = { favorable: "compra", neutral: "neutral", caro: "venta" };

function Mercado({ price, m, chivo, setChivo, purchases }) {
  return (
    <div>
      <ChivoPanel chivo={chivo} setChivo={setChivo} price={price} />
      <Promediar m={m} price={price} />
      <SenalesPanel price={price} m={m} purchases={purchases} />
      <p style={{ fontSize: 11.5, color: C.mut2, marginTop: 14, lineHeight: 1.6 }}>
        Nada de esto predice el precio. Las señales dicen dónde está BTC respecto a su propio pasado reciente,
        y el backtest dice cómo le habría ido a cada regla con los precios de antes, lo que no garantiza que se repita.
        No es asesoría financiera.
      </p>
    </div>
  );
}

/* ---------- Comparador con Chivo ---------- */
function ChivoPanel({ chivo, setChivo, price }) {
  const [real, setReal] = useState(false); // false: lo que marca la pantalla · true: conversión ya hecha
  const [lado, setLado] = useState("compra");
  const [precioQ, setPrecioQ] = useState("");
  const [usdQ, setUsdQ] = useState("");
  const [btcQ, setBtcQ] = useState("");
  const [hora, setHora] = useState(ahoraLocal);
  useReloj(ahoraLocal, (antes, ahora) => setHora((h) => (h === antes ? ahora : h)));
  const [aviso, setAviso] = useState(null); // { texto, error }
  const [cargando, setCargando] = useState(false);

  const calib = useMemo(() => calibrar(chivo), [chivo]);
  const derivado = num(usdQ) > 0 && num(btcQ) > 0 ? num(usdQ) / num(btcQ) : 0;
  const precioFinal = real ? derivado : num(precioQ);
  const reales = useMemo(() => chivo.filter((q) => q.tipo === "real").map((q) => ({ ...q, cobro: cobroChivo(q) })), [chivo]);
  const pantalla = useMemo(() => chivo.filter((q) => q.tipo !== "real"), [chivo]);
  const t = Math.floor(new Date(hora).getTime() / 1000);
  const enFuturo = t > Date.now() / 1000 + 60;
  // una cifra muy lejos del precio actual casi seguro es un error de tipeo
  const raro = precioFinal > 0 && price > 0 && Math.abs(precioFinal / price - 1) > 0.3;
  const valido = precioFinal > 0 && t > 0 && !enFuturo;

  const registrar = async () => {
    if (!valido || cargando) return;
    setCargando(true);
    setAviso({ texto: "Leyendo Coinbase, Bitso, Kraken y Bitstamp en ese momento…" });
    try {
      const { refs, errores } = await minutosAlrededor(t);
      const ok = Object.keys(refs);
      if (!ok.length) throw new Error(Object.entries(errores).map(([k, v]) => `${nombreFuente(k)}: ${v}`).join(" · "));
      setChivo((prev) => [...prev, { id: uid(), t, lado, precio: precioFinal, refs, creada: Date.now(),
        ...(real ? { tipo: "real", usd: num(usdQ), btc: num(btcQ) } : {}) }].sort((a, b) => a.t - b.t));
      setPrecioQ(""); setUsdQ(""); setBtcQ(""); setHora(ahoraLocal());
      const faltan = Object.keys(errores);
      setAviso({ texto: `Guardada con ${ok.map(nombreFuente).join(", ")}.` +
        (faltan.length ? ` Sin datos de ${faltan.map((k) => `${nombreFuente(k)} (${errores[k]})`).join("; ")}.` : "") });
    } catch (e) {
      setAviso({ texto: `No pude leer ninguna fuente (${e.message}). ${real ? "La conversión" : "La cotización"} no se guardó.`, error: true });
    } finally {
      setCargando(false);
    }
  };
  const borrar = (id) => setChivo((prev) => prev.filter((q) => q.id !== id));

  return (
    <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
      <SectionTitle icon={Scale}>Precio de Chivo Wallet</SectionTitle>
      <div style={{ fontSize: 12.5, color: C.mut, lineHeight: 1.55, marginBottom: 12 }}>
        Chivo no publica de dónde saca su precio. Anota lo que marca su pantalla <b style={{ color: C.text }}>Convertir</b> ("1 BTC equivale aprox.")
        y la hora: la app guarda lo que marcaban Coinbase, Bitso, Kraken y Bitstamp en esos minutos y busca cuál
        se parece más, con cuánto atraso y con qué diferencia. Con 10 a 20 cotizaciones en distintas horas el resultado es confiable.
      </div>

      {/* estimación en vivo */}
      {["compra", "venta"].map((l) => calib[l].suficiente && <EstimadoChivo key={l} lado={l} mejor={calib[l].mejor} />)}

      <CobroChivo reales={reales} />

      <div className="flex" style={{ gap: 6, marginTop: 4, marginBottom: 12 }}>
        {[[false, "Precio de la pantalla"], [true, "Conversión ya hecha"]].map(([k, lbl]) => (
          <button key={lbl} onClick={() => { setReal(k); setAviso(null); }} aria-pressed={real === k} style={{ flex: 1, background: real === k ? C.orange + "22" : C.bg2,
            border: `1px solid ${real === k ? C.orange : C.line}`, color: real === k ? C.orange : C.mut, borderRadius: 9,
            padding: "10px 6px", fontSize: 12.5, fontWeight: real === k ? 650 : 500, cursor: "pointer" }}>{lbl}</button>
        ))}
      </div>

      <div className="grid-form">
        <Field label="Operación en Chivo">
          <div className="flex" style={{ gap: 6 }}>
            {Object.entries(LADOS).map(([k, lbl]) => (
              <button key={k} onClick={() => setLado(k)} style={{ flex: 1, background: lado === k ? C.orange + "22" : C.bg2,
                border: `1px solid ${lado === k ? C.orange : C.line}`, color: lado === k ? C.orange : C.mut, borderRadius: 9,
                padding: "9px 4px", fontSize: 12.5, fontWeight: lado === k ? 650 : 500, cursor: "pointer" }}>{lbl}</button>
            ))}
          </div>
        </Field>
        {real ? (
          <>
            <Field label={lado === "venta" ? "USD que recibiste" : "USD que pagaste"}>
              <input inputMode="decimal" value={usdQ} onChange={(e) => setUsdQ(e.target.value)} placeholder="5.00" style={{ ...inp, borderColor: raro ? C.orange : C.line }} />
            </Field>
            <Field label={lado === "venta" ? "BTC que vendiste" : "BTC que recibiste"}>
              <input inputMode="decimal" value={btcQ} onChange={(e) => setBtcQ(e.target.value)} placeholder="0.00010003" style={{ ...inp, borderColor: raro ? C.orange : C.line }} />
            </Field>
          </>
        ) : (
          <Field label="1 BTC equivale aprox. (USD)">
            <input inputMode="decimal" value={precioQ} onChange={(e) => setPrecioQ(e.target.value)}
              placeholder="46701.55" style={{ ...inp, borderColor: raro ? C.orange : C.line }} />
          </Field>
        )}
        <Field label={real ? "Hora de la conversión" : "Hora en que lo viste"}>
          <input type="datetime-local" value={hora} onChange={(e) => setHora(e.target.value)} style={{ ...inp, borderColor: enFuturo ? C.red : C.line }} />
        </Field>
        <Field label="&nbsp;">
          <button onClick={registrar} disabled={!valido || cargando} style={{ ...btnPrimary, width: "100%", justifyContent: "center",
            opacity: valido && !cargando ? 1 : 0.45, cursor: valido && !cargando ? "pointer" : "not-allowed" }}>
            {cargando ? <RefreshCw size={15} className="spin" /> : <Plus size={15} />} {real ? "Guardar conversión" : "Guardar cotización"}
          </button>
        </Field>
      </div>
      {real && (
        <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 8, lineHeight: 1.5 }}>
          {derivado > 0 && <>Precio real: <span style={{ ...mono, color: C.text }}>{usd(derivado)}</span> por BTC. </>}
          Pon la hora exacta: el cobro se calcula con el precio de Coinbase en ese minuto. Esto no la agrega a Compras ni a Retiros.
        </div>
      )}
      {enFuturo && <div style={{ fontSize: 12, color: C.red, marginTop: 6 }}>La hora está en el futuro.</div>}
      {raro && <div style={{ fontSize: 12, color: C.orange, marginTop: 6 }}>Esa cifra está a más de 30% del precio actual. Revisa que esté bien escrita.</div>}
      {aviso && <div style={{ fontSize: 12, color: aviso.error ? C.red : C.mut, marginTop: 8 }}>{aviso.texto}</div>}
      <div style={{ fontSize: 11, color: C.mut2, marginTop: 6 }}>
        Bitso solo sirve para cotizaciones de los últimos 10 minutos y Kraken para las de las últimas 12 horas. Coinbase y Bitstamp sirven para cualquier fecha.
      </div>

      {/* resultado de la comparación */}
      {["compra", "venta"].map((l) => calib[l].n > 0 && <Calibracion key={l} lado={l} c={calib[l]} />)}

      {/* conversiones reales */}
      {reales.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
            Conversiones reales · {reales.length}
          </div>
          <Ledger head={["Hora", "Te cobró", "Operación", "USD", "BTC", "Precio real", "Mercado", ""]} minWidth={700}>
            {[...reales].reverse().map((q) => (
              <tr key={q.id}>
                <td style={tdMut}>{horaCorta(q.t)}</td>
                <td style={{ ...tdNum, color: !q.cobro ? C.mut2 : q.cobro.usd > 0 ? C.red : C.green }}>{q.cobro ? `${usd(q.cobro.usd)} (${pct2(q.cobro.pct)})` : "—"}</td>
                <td style={tdMut}>{LADOS[q.lado]}</td>
                <td style={tdNum}>{usd(q.usd)}</td>
                <td style={tdNum}>{q.btc.toFixed(8)}</td>
                <td style={{ ...tdNum, fontWeight: 600 }}>{usd(q.precio)}</td>
                <td style={tdNum} title={q.cobro ? nombreFuente(q.cobro.fuente) : ""}>{q.cobro ? usd(q.cobro.ref) : "—"}</td>
                <td style={{ ...tdBase, textAlign: "right" }}>
                  <Trash2 size={15} color={C.mut2} style={{ cursor: "pointer" }} className="del" onClick={() => borrar(q.id)} />
                </td>
              </tr>
            ))}
          </Ledger>
        </div>
      )}

      {/* cotizaciones guardadas */}
      <div style={{ marginTop: 16 }}>
        <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
          Precios de la pantalla guardados · {pantalla.length}
        </div>
        {pantalla.length === 0 ? <MiniEmpty text="Aún no hay cotizaciones. Empieza con la que ves ahora en Chivo." /> : (
          <Ledger head={["Hora", "Operación", "Chivo", "Coinbase", "Diferencia", "Fuentes", ""]} minWidth={620}>
            {[...pantalla].reverse().map((q) => {
              const cb = precioEn(q.refs?.coinbase, q.t);
              const dif = cb ? q.precio / cb - 1 : null;
              return (
                <tr key={q.id}>
                  <td style={tdMut}>{horaCorta(q.t)}</td>
                  <td style={tdMut}>{LADOS[q.lado]}</td>
                  <td style={{ ...tdNum, fontWeight: 600 }}>{usd(q.precio)}</td>
                  <td style={tdNum}>{cb ? usd(cb) : "—"}</td>
                  <td style={{ ...tdNum, color: dif == null ? C.mut2 : dif < 0 ? C.green : C.red }}>{dif == null ? "—" : pct2(dif)}</td>
                  <td style={{ ...tdNum, color: C.mut }}>{Object.keys(q.refs || {}).length}</td>
                  <td style={{ ...tdBase, textAlign: "right" }}>
                    <Trash2 size={15} color={C.mut2} style={{ cursor: "pointer" }} className="del" onClick={() => borrar(q.id)} />
                  </td>
                </tr>
              );
            })}
          </Ledger>
        )}
      </div>
    </div>
  );
}

/* cuánto cobra Chivo de verdad, según las conversiones ya hechas */
function CobroChivo({ reales }) {
  return ["compra", "venta"].map((lado) => {
    const c = reales.filter((q) => q.lado === lado && q.cobro).map((q) => q.cobro);
    if (!c.length) return null;
    const media = c.reduce((a, x) => a + x.pct, 0) / c.length;
    const total = c.reduce((a, x) => a + x.usd, 0);
    const min = Math.min(...c.map((x) => x.pct)), max = Math.max(...c.map((x) => x.pct));
    return (
      <div key={lado} style={{ background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 12, padding: "11px 14px", marginBottom: 10 }}>
        <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5 }}>Lo que te cobra Chivo · {LADOS[lado]}</div>
        <div style={{ ...mono, fontSize: 24, fontWeight: 700, marginTop: 3, color: media > 0 ? C.red : C.green }}>{pct2(media)}</div>
        <div style={{ fontSize: 11.5, color: C.mut, marginTop: 2, lineHeight: 1.5 }}>
          sobre el mercado: unos {usd(media * 100)} por cada $100 · {usd(total)} en {c.length} {c.length === 1 ? "conversión" : "conversiones"}
          {c.length > 1 && ` · entre ${pct2(min)} y ${pct2(max)}`}
          {c.length < 5 && " · con 5 el promedio es más confiable"}
        </div>
      </div>
    );
  });
}

function Calibracion({ lado, c }) {
  const titulo = lado === "compra" ? "Al comprar BTC" : "Al vender BTC";
  if (!c.suficiente) {
    return (
      <div style={{ background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 11, padding: 12, marginTop: 12, fontSize: 12.5, color: C.mut, lineHeight: 1.5 }}>
        <b style={{ color: C.text }}>{titulo}:</b> llevas {c.n} cotización(es). Con 3 empiezo a comparar fuentes.
        {c.directa && <> Por ahora, Chivo va <b style={{ ...mono, color: C.text }}>{pct2(c.directa.media)}</b> frente a Coinbase en el mismo minuto.</>}
      </div>
    );
  }
  const b = c.mejor;
  const disperso = b.desv > 0.004;
  return (
    <div style={{ background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 11, padding: 12, marginTop: 12 }}>
      <div style={{ fontSize: 12.5, color: C.mut, lineHeight: 1.55, marginBottom: 8 }}>
        <b style={{ color: C.text }}>{titulo}</b> ({c.n} cotizaciones): Chivo se parece más a <b style={{ color: C.orange }}>{nombreFuente(b.fuente)}</b>
        {b.atraso ? <> con <b style={{ color: C.text }}>{b.atraso} min</b> de atraso</> : " en el mismo minuto"}, y marca en promedio
        <b style={{ ...mono, color: C.text }}> {pct2(b.media)}</b> (±{(b.desv * 100).toFixed(2)}%).
        {disperso && <span style={{ color: C.orange }}> La diferencia varía bastante entre cotizaciones: puede que Chivo use otra fuente, cambie su margen o que alguna hora esté mal anotada.</span>}
      </div>
      <Ledger head={["Fuente", "Atraso", "Diferencia promedio", "Variación", "Cotizaciones"]} minWidth={460}>
        {c.ranking.slice(0, 4).map((r, i) => (
          <tr key={r.fuente + r.atraso}>
            <td style={{ ...tdMut, color: i === 0 ? C.orange : C.mut }}>{nombreFuente(r.fuente)}</td>
            <td style={tdNum}>{r.atraso} min</td>
            <td style={tdNum}>{pct2(r.media)}</td>
            <td style={{ ...tdNum, color: C.mut }}>±{(r.desv * 100).toFixed(2)}%</td>
            <td style={{ ...tdNum, color: C.mut }}>{r.n}</td>
          </tr>
        ))}
      </Ledger>
    </div>
  );
}

/* precio estimado de Chivo ahora, consultando la fuente ganadora cada 30 s */
function EstimadoChivo({ lado, mejor }) {
  const [est, setEst] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let vivo = true;
    const fuente = FUENTES_MERCADO.find((f) => f.id === mejor.fuente);
    const leer = async () => {
      try {
        const ahora = Date.now() / 1000;
        const velas = await fuente.velas(ahora - (mejor.atraso + 8) * 60, ahora, 60);
        const e = estimarChivo(mejor, velas.map((v) => [v.t, v.c]), ahora);
        if (!vivo) return;
        if (!e) throw new Error("sin datos recientes");
        setEst({ ...e, hora: Date.now() }); setErr("");
      } catch (e) { if (vivo) setErr(e.message || "error"); }
    };
    leer();
    const iv = setInterval(leer, 30000);
    return () => { vivo = false; clearInterval(iv); };
  }, [mejor.fuente, mejor.atraso, mejor.media, mejor.desv]);

  return (
    <div style={{ background: C.bg2, border: `1px solid ${C.line}`, borderLeft: `3px solid ${C.orange}`, borderRadius: 12, padding: "11px 14px", marginBottom: 10 }}>
      <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5 }}>
        Lo que marcaría la pantalla de Chivo ahora · {LADOS[lado]}
      </div>
      {est ? (
        <>
          <div style={{ ...mono, fontSize: 24, fontWeight: 700, marginTop: 3 }}>{usd(est.precio)}</div>
          <div style={{ ...mono, fontSize: 11.5, color: C.mut, marginTop: 2 }}>
            entre {usd0(est.desde)} y {usd0(est.hasta)} · {nombreFuente(mejor.fuente)} {usd0(est.ref)}{mejor.atraso ? ` hace ${mejor.atraso} min` : ""} {pct2(mejor.media)}
          </div>
        </>
      ) : (
        <div style={{ fontSize: 12.5, color: err ? C.red : C.mut, marginTop: 4 }}>{err ? `No pude leer ${nombreFuente(mejor.fuente)}: ${err}` : "Calculando…"}</div>
      )}
    </div>
  );
}

/* ---------- Señales de compra y backtesting ---------- */
const REGLAS = [
  { id: "rsi30", nombre: "RSI de 14 días bajo 30", regla: { tipo: "rsi", umbral: 30 } },
  { id: "rsi40", nombre: "RSI de 14 días bajo 40", regla: { tipo: "rsi", umbral: 40 } },
  { id: "sma200", nombre: "Precio bajo la media de 200 días", regla: { tipo: "sma", n: 200, pct: 0 } },
  { id: "caida15", nombre: "15% bajo el máximo de 90 días", regla: { tipo: "caida", pct: 15 } },
  { id: "caida25", nombre: "25% bajo el máximo de 90 días", regla: { tipo: "caida", pct: 25 } },
];
const ESTRATEGIAS = [
  ["dca", "Compra fija", "Compra el aporte completo cada vez."],
  ["caidas", "Solo en caídas", "Guarda el aporte y compra todo lo guardado cuando se cumple la regla."],
  ["mixta", "Mitad y mitad", "Compra la mitad cada vez y guarda la otra mitad para las caídas."],
];
const PERIODOS = [1, 2, 3, 4];

function SenalesPanel({ price, m, purchases }) {
  const [datos, setDatos] = useState(null); // { velas, fuente, ts }
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);

  const cargar = async (forzar = false) => {
    setCargando(true); setError("");
    try {
      if (!forzar) {
        const c = await storeGet("btc.velasDiarias", null);
        if (c?.velas?.length && Date.now() - c.ts < 6 * 3600e3) { setDatos(c); return; }
      }
      const { velas, fuente } = await velasDiarias(1700);
      const d = { velas, fuente, ts: Date.now() };
      setDatos(d);
      storeSet("btc.velasDiarias", d);
    } catch (e) {
      setError(e.message || "error");
    } finally {
      setCargando(false);
    }
  };
  useEffect(() => { cargar(); }, []);

  /* la vela de hoy sigue abierta: se completa con el precio en vivo */
  const velas = useMemo(() => {
    if (!datos?.velas?.length) return null;
    const v = datos.velas;
    const hoy = Math.floor(Date.now() / 1000 / 86400) * 86400;
    if (price > 0 && v[v.length - 1].t < hoy) return [...v, { t: hoy, o: price, h: price, l: price, c: price }];
    return v;
  }, [datos, price]);
  const lectura = useMemo(() => (velas ? analizar(velas, { precio: price, costoProm: m.costoProm }) : null), [velas, price, m.costoProm]);

  return (
    <>
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <div className="flex items-center justify-between" style={{ gap: 10, flexWrap: "wrap" }}>
          <SectionTitle icon={Activity}>Señales de compra y venta</SectionTitle>
          <button onClick={() => cargar(true)} style={{ ...btnGhost, marginBottom: 12 }} disabled={cargando}>
            <RefreshCw size={13} color={C.mut} className={cargando ? "spin" : ""} /> Actualizar historial
          </button>
        </div>
        {error && <div style={{ fontSize: 12.5, color: C.red, marginBottom: 8 }}>No pude bajar el historial de precios: {error}</div>}
        {!lectura ? <MiniEmpty text={cargando ? "Bajando el historial diario de BTC…" : "Sin historial todavía."} /> : (
          <>
            <div style={{ fontSize: 14, marginBottom: 10, display: "flex", gap: 18, flexWrap: "wrap" }}>
              <span>Para comprar: <b style={{ color: lectura.favorables >= 3 ? C.green : C.text }}>{lectura.favorables} de {lectura.lista.length}</b></span>
              <span>Para vender: <b style={{ color: lectura.caras >= 3 ? C.red : C.text }}>{lectura.caras} de {lectura.lista.length}</b></span>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              {lectura.lista.map((s) => (
                <div key={s.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 10, padding: "9px 11px" }}>
                  <span style={{ width: 9, height: 9, borderRadius: 9, background: COLOR_ESTADO[s.estado], marginTop: 5, flex: "0 0 auto" }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="flex justify-between" style={{ gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{s.titulo}</span>
                      <span style={{ ...mono, fontSize: 12.5, color: COLOR_ESTADO[s.estado] }}>{s.valor} · {TXT_ESTADO[s.estado]}</span>
                    </div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 2 }}>{s.texto}</div>
                  </div>
                </div>
              ))}
            </div>
            {lectura.tendencia && <div style={{ fontSize: 12, color: C.mut, marginTop: 10 }}>{lectura.tendencia}</div>}
            <div style={{ fontSize: 11, color: C.mut2, marginTop: 8 }}>
              Velas diarias de {datos.fuente}, bajadas {new Date(datos.ts).toLocaleString("es-SV", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}. La vela de hoy usa el precio en vivo.
            </div>
          </>
        )}
      </div>
      {velas && <ZonasPanel velas={velas} price={price} />}
      {velas && <EstrategiaReal purchases={purchases} velas={velas} price={price} />}
      {velas && <BacktestPanel velas={velas} />}
    </>
  );
}

function BacktestPanel({ velas }) {
  const [aporte, setAporte] = useState("25");
  const [cada, setCada] = useState(7);
  const [reglaId, setReglaId] = useState("rsi30");
  const [costo, setCosto] = useState("0");
  const [periodo, setPeriodo] = useState(2);

  const regla = REGLAS.find((r) => r.id === reglaId).regla;
  const resultados = useMemo(() => {
    const out = {};
    for (const anios of PERIODOS) out[anios] = backtest(velas, { aporte: num(aporte) || 0, cadaDias: cada, anios, regla, costoPct: num(costo) });
    return out;
  }, [velas, aporte, cada, reglaId, costo]);
  const sel = resultados[periodo];

  const grafico = useMemo(() => {
    if (!sel) return null;
    return {
      precio: velas.filter((v) => v.t >= sel.desde).map((v) => ({ t: v.t, c: v.c })),
      compras: sel.caidas.compras.map((c) => ({ t: c.t, compra: c.precio })),
    };
  }, [sel, velas]);

  return (
    <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
      <SectionTitle icon={FlaskConical}>Backtesting: ¿cómo le habría ido a cada forma de comprar?</SectionTitle>
      <div style={{ fontSize: 12.5, color: C.mut, lineHeight: 1.55, marginBottom: 12 }}>
        Las tres estrategias reciben el mismo dinero en las mismas fechas. Cambia solo <b style={{ color: C.text }}>cuándo</b> se compra.
        Lo que no se llegó a gastar cuenta como efectivo. Se compra al cierre del día.
      </div>
      <div className="grid-form">
        <Field label="Aporte (USD)">
          <input inputMode="decimal" value={aporte} onChange={(e) => setAporte(e.target.value)} style={inp} />
        </Field>
        <Field label="Cada cuánto">
          <select value={cada} onChange={(e) => setCada(Number(e.target.value))} style={{ ...inp, fontFamily: "inherit" }}>
            <option value={7}>Cada semana</option>
            <option value={14}>Cada 2 semanas</option>
            <option value={30}>Cada mes</option>
          </select>
        </Field>
        <Field label="Comprar en caídas cuando">
          <select value={reglaId} onChange={(e) => setReglaId(e.target.value)} style={{ ...inp, fontFamily: "inherit" }}>
            {REGLAS.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
        </Field>
        <Field label="Costo por compra (%)">
          <input inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} style={inp} />
        </Field>
      </div>

      <div style={{ marginTop: 14 }}>
        <Ledger head={["Valor final", ...PERIODOS.map((a) => `${a} año${a > 1 ? "s" : ""}`)]} minWidth={560}>
          <tr>
            <td style={tdMut}>Invertido</td>
            {PERIODOS.map((a) => <td key={a} style={{ ...tdNum, color: C.mut }}>{resultados[a] ? usd0(resultados[a].dca.invertido) : "—"}</td>)}
          </tr>
          {ESTRATEGIAS.map(([k, nombre]) => (
            <tr key={k}>
              <td style={{ ...tdMut, color: C.text }}>{nombre}</td>
              {PERIODOS.map((a) => {
                const r = resultados[a];
                if (!r) return <td key={a} style={{ ...tdNum, color: C.mut2 }}>sin historia</td>;
                const x = r[k];
                return (
                  <td key={a} style={tdNum}>
                    {usd0(x.valor)}
                    {k !== "dca" && <span style={{ fontSize: 11.5, marginLeft: 6, color: x.vsDca >= 0 ? C.green : C.red }}>{pct2(x.vsDca)}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </Ledger>
        <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 6 }}>
          El porcentaje compara contra la compra fija. Si una regla gana en un periodo y pierde en otro, no es confiable.
        </div>
      </div>

      <div className="flex" style={{ gap: 6, marginTop: 16, marginBottom: 8, flexWrap: "wrap" }}>
        {PERIODOS.map((a) => (
          <button key={a} onClick={() => setPeriodo(a)} disabled={!resultados[a]} style={{ ...btnGhost, padding: "5px 11px",
            color: periodo === a ? C.orange : C.mut, borderColor: periodo === a ? C.orange : C.line, opacity: resultados[a] ? 1 : 0.4 }}>
            {a} año{a > 1 ? "s" : ""}
          </button>
        ))}
      </div>
      {sel && (
        <>
          <Ledger head={["Estrategia", "Compras", "Costo promedio", "BTC", "Efectivo sin usar", "Valor final"]} minWidth={600}>
            {ESTRATEGIAS.map(([k, nombre, desc]) => (
              <tr key={k} title={desc}>
                <td style={{ ...tdMut, color: C.text }}>{nombre}</td>
                <td style={tdNum}>{sel[k].compras.length}</td>
                <td style={tdNum}>{sel[k].costoProm ? usd0(sel[k].costoProm) : "—"}</td>
                <td style={tdNum}>{sel[k].btc.toFixed(6)}</td>
                <td style={tdNum}>{usd0(sel[k].efectivo)}</td>
                <td style={{ ...tdNum, fontWeight: 600 }}>{usd0(sel[k].valor)}</td>
              </tr>
            ))}
          </Ledger>
          {grafico && (
            <div style={{ height: 240, marginTop: 14 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={grafico.precio} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={C.line} strokeDasharray="3 3" />
                  <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} stroke={C.mut2} fontSize={10.5}
                    tickFormatter={(t) => new Date(t * 1000).toLocaleDateString("es-SV", { month: "short", year: "2-digit" })} />
                  <YAxis stroke={C.mut2} fontSize={10.5} width={58} domain={["auto", "auto"]} tickFormatter={(v) => usd0(v)} />
                  <Tooltip contentStyle={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 12 }}
                    labelFormatter={(t) => new Date(t * 1000).toLocaleDateString("es-SV")} formatter={(v, n) => [usd0(v), n === "c" ? "Precio" : "Compra en caída"]} />
                  <Line dataKey="c" stroke={C.orange} dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  <Scatter data={grafico.compras} dataKey="compra" fill={C.green} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
          <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 6 }}>
            Puntos verdes: días en que la estrategia "Solo en caídas" habría comprado. Del {new Date(sel.desde * 1000).toLocaleDateString("es-SV")} al {new Date(sel.hasta * 1000).toLocaleDateString("es-SV")}.
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- Probabilidades y zonas ---------- */
const pct0 = (x) => `${Math.round(x * 100)}%`;
function ZonasPanel({ velas, price }) {
  const [h, setH] = useState(30);
  const z = useMemo(() => probabilidades(velas, { horizonte: h, precio: price }), [velas, price, h]);
  if (!z) return null;
  const base = z.usaParecidos ? z.parecidos : z.todo;
  return (
    <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
      <div className="flex items-center justify-between" style={{ gap: 10, flexWrap: "wrap" }}>
        <SectionTitle icon={Target}>Probabilidades y zonas</SectionTitle>
        <div className="flex" style={{ gap: 6, marginBottom: 12 }}>
          {[7, 30, 90].map((d) => (
            <button key={d} onClick={() => setH(d)} style={{ ...btnGhost, padding: "5px 11px",
              color: h === d ? C.orange : C.mut, borderColor: h === d ? C.orange : C.line }}>{d} días</button>
          ))}
        </div>
      </div>
      <div className="grid-hero">
        <HeroStat label={`Zona de compra · próximos ${h} días`} accent={C.green}
          value={`${usd0(z.zonaCompra.desde)} – ${usd0(z.zonaCompra.hasta)}`}
          sub={`${pct2(z.zonaCompra.hasta / z.precio - 1)} a ${pct2(z.zonaCompra.desde / z.precio - 1)} del precio de hoy`} />
        <HeroStat label={`Zona de venta · próximos ${h} días`} accent={C.red}
          value={`${usd0(z.zonaVenta.desde)} – ${usd0(z.zonaVenta.hasta)}`}
          sub={`${pct2(z.zonaVenta.desde / z.precio - 1)} a ${pct2(z.zonaVenta.hasta / z.precio - 1)} del precio de hoy`} />
      </div>
      <div style={{ fontSize: 12.5, color: C.mut, lineHeight: 1.55, marginTop: 12 }}>
        En los {base.n} casos {z.usaParecidos ? "del historial parecidos a hoy" : "del historial"}, BTC terminó más arriba
        {" "}<b style={{ color: C.text }}>{pct0(base.pSube)}</b> de las veces después de {h} días
        {z.usaParecidos && <> (con todo el historial, {pct0(z.todo.pSube)})</>}.
        La zona de compra va del nivel que el precio tocó a la baja en la mitad de esos casos al que tocó en uno de cada cuatro;
        la de venta, lo mismo hacia arriba.
        {z.usaParecidos
          ? <> "Parecidos a hoy" son los días con RSI a 8 puntos de {z.rsiHoy?.toFixed(0)} y el precio {z.bajoHoy ? "bajo" : "sobre"} su media de 200 días.</>
          : <> Hay pocos días parecidos a hoy, así que uso todo el historial.</>}
      </div>
      <div style={{ marginTop: 12 }}>
        <Ledger head={[`Probabilidad de tocar en ${h} días`, ...base.toques.map((t) => `±${t.pct}%`)]} minWidth={520}>
          <tr>
            <td style={{ ...tdMut, color: C.green }}>Baja a</td>
            {base.toques.map((t) => <td key={t.pct} style={tdNum}>{usd0(z.precio * (1 - t.pct / 100))}<span style={{ color: C.mut, marginLeft: 6 }}>{pct0(t.baja)}</span></td>)}
          </tr>
          <tr>
            <td style={{ ...tdMut, color: C.red }}>Sube a</td>
            {base.toques.map((t) => <td key={t.pct} style={tdNum}>{usd0(z.precio * (1 + t.pct / 100))}<span style={{ color: C.mut, marginLeft: 6 }}>{pct0(t.sube)}</span></td>)}
          </tr>
        </Ledger>
      </div>
      <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 8 }}>
        Son frecuencias del pasado, no una promesa. Los casos se solapan (días seguidos comparten casi el mismo futuro), así que hay menos información de la que sugiere el número de casos.
      </div>
    </div>
  );
}

/* ---------- Promediar a la baja (automática) ---------- */
function Promediar({ m, price }) {
  const [precioTxt, setPrecioTxt] = useState("");
  const [metaTxt, setMetaTxt] = useState("");
  const saldo = m.saldoBTC, costo = m.costoProm;
  const precio = num(precioTxt) || price;
  const hayPerdida = saldo > 0 && costo > 0 && precio > 0 && precio < costo;

  if (!(saldo > 0 && costo > 0)) {
    return (
      <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
        <SectionTitle icon={Scale}>Promediar a la baja</SectionTitle>
        <MiniEmpty text="Registra tus compras para calcular tu costo promedio." />
      </div>
    );
  }
  const hoy = { saldo, costo, perdida: saldo * (precio - costo), subidaNecesaria: costo / precio - 1, expuesto: saldo * costo };
  // metas automáticas: recortar 25%, 50% y 75% la distancia entre tu costo y el precio de hoy
  const metas = hayPerdida ? [0.25, 0.5, 0.75].map((f) => costo - (costo - precio) * f) : [];
  const metaPropia = num(metaTxt);
  const filas = [...metas.map((meta) => ({ meta, auto: true })), ...(metaPropia ? [{ meta: metaPropia, auto: false }] : [])]
    .map((f) => ({ ...f, r: promediar({ saldoBtc: saldo, costo, precio, meta: f.meta }) }));
  const montos = [50, 100, 250, 500];

  return (
    <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
      <SectionTitle icon={Scale}>Promediar a la baja</SectionTitle>
      <div className="grid-kpi">
        <Kpi label="Tu costo promedio" value={usd0(costo)} sub={btc(saldo)} />
        <Kpi label="Precio de hoy" value={usd0(precio)} sub={precioTxt ? "escrito a mano" : "en vivo"} />
        <Kpi label={hayPerdida ? "Pérdida si vendes hoy" : "Ganancia si vendes hoy"} value={usd(hoy.perdida)} color={hayPerdida ? C.red : C.green} />
        <Kpi label="Para salir sin pérdida" value={hayPerdida ? `BTC debe subir ${pct2(hoy.subidaNecesaria)}` : "ya estás arriba"} color={hayPerdida ? C.orange : C.green} />
      </div>

      {!hayPerdida ? (
        <div style={{ fontSize: 12.5, color: C.mut, marginTop: 12 }}>
          El precio está sobre tu costo promedio: no hay pérdida que nivelar. Si compras ahora, tu costo promedio sube.
        </div>
      ) : (
        <>
          <div style={{ fontSize: 12.5, color: C.mut, lineHeight: 1.55, marginTop: 12 }}>
            Comprar a este precio no borra la pérdida de hoy: baja el precio al que sales sin perder. Bajar el costo hasta el precio de hoy
            es imposible con una sola compra; cuanto más te acercas, más dinero hace falta.
          </div>
          <div style={{ marginTop: 10 }}>
            <Ledger head={["Bajar tu costo a", "Comprar hoy", "BTC debe subir", "Dinero expuesto", "Pérdida si vendes hoy"]} minWidth={600}>
              {filas.map(({ meta, auto, r }) => (
                <tr key={meta + (auto ? "a" : "p")}>
                  <td style={{ ...tdNum, textAlign: "left", fontWeight: 600 }}>{usd0(meta)}{!auto && <span style={{ color: C.mut2, fontWeight: 400 }}> · tu meta</span>}</td>
                  {r.error ? (
                    <td colSpan={4} style={{ ...tdMut, color: C.red }}>La meta debe estar entre {usd0(precio)} y {usd0(costo)}.</td>
                  ) : (
                    <>
                      <td style={{ ...tdNum, color: C.orange, fontWeight: 600 }}>{usd(r.usd)}</td>
                      <td style={tdNum}>{pct2(r.despues.subidaNecesaria)} <span style={{ color: C.mut2 }}>(hoy {pct2(r.subidaNecesaria)})</span></td>
                      <td style={tdNum}>{usd0(r.despues.expuesto)} <span style={{ color: C.red }}>+{usd0(r.usd)}</span></td>
                      <td style={{ ...tdNum, color: C.mut }}>{usd(r.despues.perdida)}</td>
                    </>
                  )}
                </tr>
              ))}
            </Ledger>
          </div>
          <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 10, marginBottom: 6 }}>Y si compras un monto fijo:</div>
          <Ledger head={["Si compras", "Tu costo queda en", "BTC debe subir", "Dinero expuesto"]} minWidth={480}>
            {montos.map((usdX) => {
              const r = conCompra({ saldoBtc: saldo, costo, precio, usd: usdX });
              return (
                <tr key={usdX}>
                  <td style={{ ...tdNum, textAlign: "left" }}>{usd0(usdX)}</td>
                  <td style={tdNum}>{usd0(r.costo)}</td>
                  <td style={tdNum}>{pct2(r.subidaNecesaria)}</td>
                  <td style={tdNum}>{usd0(r.expuesto)}</td>
                </tr>
              );
            })}
          </Ledger>
        </>
      )}

      <div className="flex" style={{ gap: 10, marginTop: 12, flexWrap: "wrap" }}>
        <Field label="Otro precio (opcional, ej. el de Chivo)">
          <input inputMode="decimal" value={precioTxt} onChange={(e) => setPrecioTxt(e.target.value)} placeholder={String(Math.round(price) || "")} style={{ ...inp, width: 170 }} />
        </Field>
        {hayPerdida && (
          <Field label="Tu meta de costo (opcional)">
            <input inputMode="decimal" value={metaTxt} onChange={(e) => setMetaTxt(e.target.value)} placeholder={String(Math.round((costo + precio) / 2))} style={{ ...inp, width: 170 }} />
          </Field>
        )}
      </div>
      <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 8 }}>
        Toma solo tu costo promedio y tu saldo de las compras y retiros registrados, y el precio en vivo. "Dinero expuesto" es lo que tendrías metido en BTC a tu costo.
        Promediar a la baja solo recupera si el precio vuelve a subir; si sigue bajando, la pérdida crece con el dinero nuevo.
      </div>
    </div>
  );
}

/* ---------- Tus compras reales contra compra fija ---------- */
function EstrategiaReal({ purchases, velas, price }) {
  const r = useMemo(() => compararConDca(purchases, velas), [purchases, velas]);
  return (
    <div style={{ ...cardBox, padding: 16, marginBottom: 14 }}>
      <SectionTitle icon={ShoppingCart}>Tus compras contra comprar fijo cada semana</SectionTitle>
      {!r ? (
        <MiniEmpty text="Hacen falta al menos 2 compras con 2 semanas o más entre la primera y la última, dentro del historial de precios." />
      ) : (
        <>
          <div style={{ fontSize: 14, marginBottom: 10 }}>
            {r.ventaja >= 0 ? "Tus compras consiguieron " : "Comprar fijo habría conseguido "}
            <b style={{ color: r.ventaja >= 0 ? C.green : C.red }}>{(Math.abs(r.ventaja) * 100).toFixed(1)}%</b>
            {r.ventaja >= 0 ? " más bitcoin que comprar fijo cada semana." : " más bitcoin que tus compras."}
          </div>
          <Ledger head={["", "BTC conseguido", "Costo promedio", "Valor hoy"]} minWidth={460}>
            <tr>
              <td style={{ ...tdMut, color: C.text }}>Tus {r.compras} compras</td>
              <td style={tdNum}>{r.real.btc.toFixed(8)}</td>
              <td style={tdNum}>{usd0(r.real.costoProm)}</td>
              <td style={tdNum}>{usd(r.real.btc * price)}</td>
            </tr>
            <tr>
              <td style={{ ...tdMut, color: C.text }}>{r.aportes} compras de {usd(r.parte)}</td>
              <td style={tdNum}>{r.dca.btc.toFixed(8)}</td>
              <td style={tdNum}>{usd0(r.dca.costoProm)}</td>
              <td style={tdNum}>{usd(r.dca.btc * price)}</td>
            </tr>
          </Ledger>
          <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 8 }}>
            Mismo dinero ({usd(r.invertido)}) repartido en partes iguales cada semana, del {new Date(r.desde * 1000).toLocaleDateString("es-SV")} al {new Date(r.hasta * 1000).toLocaleDateString("es-SV")}, al cierre del día. No cuenta tus retiros ni el margen de Chivo.
          </div>
        </>
      )}
    </div>
  );
}

/* ================= Componentes UI ================= */
const cardBox = { background: C.card, border: `1px solid ${C.line}`, borderRadius: 15 };
const inp = { ...mono, width: "100%", background: C.bg2, border: `1px solid ${C.line}`, color: C.text, borderRadius: 9, padding: "9px 11px", fontSize: 14.5, outline: "none" };
const btnPrimary = { display: "inline-flex", alignItems: "center", gap: 7, background: C.orange, color: "#111", border: "none", borderRadius: 10, padding: "9px 16px", fontWeight: 650, fontSize: 13.5, cursor: "pointer" };
const btnGhost = { display: "inline-flex", alignItems: "center", gap: 7, background: "transparent", border: `1px solid ${C.line}`, color: C.mut, borderRadius: 9, padding: "7px 13px", fontSize: 12.5, cursor: "pointer" };
const btnMini = { background: C.orange, color: "#111", border: "none", borderRadius: 6, padding: "3px 8px", fontWeight: 650, fontSize: 12, cursor: "pointer" };
const tdBase = { padding: "9px 10px", fontSize: 13, borderBottom: `1px solid ${C.line}` };
const tinp = { ...mono, width: "100%", minWidth: 74, background: C.card, border: `1px solid ${C.line}`, color: C.text, borderRadius: 6, padding: "5px 7px", fontSize: 12.5, outline: "none" };
const tdMut = { ...tdBase, color: C.mut };
const tdNum = { ...tdBase, ...mono, textAlign: "right", color: C.text };

function Kpi({ label, value, sub, color, accent }) {
  return (
    <div style={{ ...cardBox, padding: 14, borderLeft: accent ? `3px solid ${accent}` : `1px solid ${C.line}` }}>
      <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
      <div className="kpi-val" style={{ ...mono, fontSize: 20, fontWeight: 700, marginTop: 5, color: color || C.text, lineHeight: 1.15 }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: C.mut2, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}
function HeroStat({ label, value, sub, accent }) {
  return (
    <div style={{ background: C.bg2, border: `1px solid ${C.line}`, borderLeft: `3px solid ${accent}`, borderRadius: 12, padding: "13px 15px" }}>
      <div style={{ fontSize: 11, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5 }}>{label}</div>
      <div style={{ ...mono, fontSize: 26, fontWeight: 700, marginTop: 4, lineHeight: 1.1 }}>{value}</div>
      {sub && <div style={{ ...mono, fontSize: 12, color: C.mut, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}
function SectionTitle({ icon: Icon, children }) {
  return <div className="flex items-center" style={{ gap: 8, marginBottom: 12, fontWeight: 650, fontSize: 14 }}>
    {Icon && <Icon size={16} color={C.orange} />}{children}</div>;
}
function Field({ label, children }) {
  return <label style={{ display: "block" }}>
    <div style={{ fontSize: 11.5, color: C.mut, marginBottom: 5 }}>{label}</div>{children}</label>;
}
function Ledger({ head, children, minWidth = 480 }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", minWidth }}>
        <thead><tr>{head.map((h, i) => (
          <th key={i} style={{ padding: "7px 10px", fontSize: 10.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.5,
            textAlign: i === 0 || (i === head.length - 1 && h === "") ? "left" : "right", borderBottom: `1px solid ${C.line}`, fontWeight: 600 }}>{h}</th>
        ))}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function Bar({ rows }) {
  const total = rows.reduce((a, r) => a + r.val, 0) || 1;
  return (
    <div>
      <div style={{ display: "flex", height: 26, borderRadius: 7, overflow: "hidden", background: C.bg2 }}>
        {rows.map((r, i) => r.val > 0 && <div key={i} style={{ width: `${(r.val / total) * 100}%`, background: r.color }} title={`${r.label}: ${usd(r.val)}`} />)}
      </div>
      <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: "6px 18px" }}>
        {rows.map((r, i) => (
          <div key={i} className="flex items-center" style={{ gap: 6, fontSize: 12, color: C.mut }}>
            <span style={{ width: 9, height: 9, borderRadius: 3, background: r.color }} />
            {r.label} <b style={{ ...mono, color: C.text }}>{usd(r.val)}</b>
          </div>
        ))}
      </div>
    </div>
  );
}
function Empty({ icon: Icon, title, text, cta, onCta }) {
  return (
    <div style={{ ...cardBox, padding: "48px 24px", textAlign: "center" }}>
      <div style={{ width: 52, height: 52, borderRadius: 14, background: C.bg2, display: "grid", placeItems: "center", margin: "0 auto 14px" }}>
        <Icon size={24} color={C.orange} />
      </div>
      <div style={{ fontWeight: 650, fontSize: 16 }}>{title}</div>
      <div style={{ color: C.mut, fontSize: 13.5, marginTop: 6, maxWidth: 380, marginLeft: "auto", marginRight: "auto", lineHeight: 1.5 }}>{text}</div>
      {cta && <button onClick={onCta} style={{ ...btnPrimary, marginTop: 16 }}><Plus size={16} /> {cta}</button>}
    </div>
  );
}
function MiniEmpty({ text }) {
  return <div style={{ padding: "22px 0", textAlign: "center", color: C.mut2, fontSize: 13 }}>{text}</div>;
}
function Calc({ label, value, hint, accent }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, color: C.mut2, textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div style={{ ...mono, fontSize: 17, fontWeight: 700, color: accent ? C.orange : C.text, lineHeight: 1.2, marginTop: 2 }}>{value}</div>
      {hint && <div style={{ ...mono, fontSize: 10.5, color: C.mut2, marginTop: 1 }}>{hint}</div>}
    </div>
  );
}

/* ---------- estilos globales del artifact ---------- */
const styleSheet = `
  /* minmax(0, 1fr): una cifra larga no puede ensanchar la columna y sacar la tarjeta de la pantalla */
  .grid-kpi { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .grid-form { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .grid-hero { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .al-der { text-align: right; }
  td { white-space: nowrap; }
  @media (max-width: 720px) {
    .grid-kpi { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .grid-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .calc-row { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; gap: 6px !important; }
  }
  /* teléfono */
  @media (max-width: 560px) {
    .app-sub { display: none; }
    .price-badge { min-width: 0 !important; max-width: 60vw; }
    .grid-hero { grid-template-columns: minmax(0, 1fr); }
    .al-der { text-align: left; }
    /* las 6 pestañas caben: icono arriba, texto abajo */
    .app-nav { display: grid !important; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 3px !important; overflow: visible !important; }
    .tab-btn { position: relative; flex-direction: column; gap: 3px !important; padding: 7px 2px !important; font-size: 10.5px !important; min-width: 0; }
    /* las cifras se achican con la pantalla para no salirse de su tarjeta */
    .kpi-val { font-size: clamp(14px, 4.5vw, 20px) !important; overflow-wrap: anywhere; }
    .tab-badge { position: absolute; top: 3px; right: 4px; font-size: 9.5px !important; padding: 0 5px !important; }
  }
  input[type=date]::-webkit-calendar-picker-indicator { filter: invert(0.6); }
  .spin { animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .pulse { animation: pulse 1.8s ease-in-out infinite; }
  @keyframes pulse { 0%,100% { box-shadow: 0 0 0 0 ${C.green}88; } 50% { box-shadow: 0 0 0 4px ${C.green}00; } }
  .del:hover { color: ${C.red} !important; }
  .edit:hover { color: ${C.orange} !important; }
  .scen:hover td { background: ${C.cardHi}; }
  .tab-btn:hover { color: ${C.text}; }
  .opcion:hover { border-color: ${C.orangeDim} !important; background: ${C.cardHi} !important; }
  .rng { -webkit-appearance: none; appearance: none; height: 6px; border-radius: 6px;
    background: ${C.bg2}; border: 1px solid ${C.line}; outline: none; }
  .rng::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; border-radius: 50%;
    background: ${C.orange}; cursor: pointer; border: 3px solid ${C.bg}; box-shadow: 0 0 0 1px ${C.orange}; }
  .rng::-moz-range-thumb { width: 18px; height: 18px; border-radius: 50%; background: ${C.orange};
    cursor: pointer; border: 3px solid ${C.bg}; }
  ::-webkit-scrollbar { height: 8px; width: 8px; }
  ::-webkit-scrollbar-thumb { background: ${C.line}; border-radius: 8px; }
`;
