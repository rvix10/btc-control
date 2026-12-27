/**
 * Bot de Telegram para alertas de precio de BTC.
 *
 * Corre fuera del navegador, así que vigila el precio 24/7 aunque la app esté cerrada.
 * Sin dependencias: usa fetch nativo (Node 18+) y long polling (no necesita URL pública).
 *
 *   TELEGRAM_TOKEN=123:abc node bot/bot.js
 *
 * El estado (chats y alertas) se guarda en bot/estado.json.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { velasDiarias } from "../src/lib/mercado.js";
import { analizar } from "../src/lib/indicadores.js";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ESTADO = path.join(DIR, "estado.json");

/* Carga bot/.env si existe, para no tener que exportar el token en cada terminal.
   Las variables ya presentes en el entorno tienen prioridad. */
function cargarEnv(archivo) {
  try {
    for (const linea of fs.readFileSync(archivo, "utf8").split(/\r?\n/)) {
      const t = linea.trim();
      if (!t || t.startsWith("#")) continue;
      const i = t.indexOf("=");
      if (i < 0) continue;
      const clave = t.slice(0, i).trim();
      let valor = t.slice(i + 1).trim();
      if (/^(".*"|'.*')$/s.test(valor)) valor = valor.slice(1, -1);
      if (!(clave in process.env)) process.env[clave] = valor;
    }
  } catch {} // no existe: seguimos con el entorno tal cual
}
cargarEnv(path.join(DIR, ".env"));

const TOKEN = process.env.TELEGRAM_TOKEN;
const INTERVALO = Number(process.env.INTERVALO_SEG || 60) * 1000;
const API = `https://api.telegram.org/bot${TOKEN}`;

if (!TOKEN) {
  console.error("Falta TELEGRAM_TOKEN.");
  console.error("Crea bot/.env con:  TELEGRAM_TOKEN=tu-token-de-BotFather");
  console.error("(o expórtalo como variable de entorno antes de arrancar)");
  process.exit(1);
}

/* ---------- estado ---------- */
// config: por chat { costo, margen, avisos, umbral }. senales: por chat, qué avisos ya se mandaron.
const vacio = { chats: [], alerts: [], lastPrice: 0, offset: 0, config: {}, senales: {} };
let estado = vacio;
try {
  if (fs.existsSync(ESTADO)) estado = { ...vacio, ...JSON.parse(fs.readFileSync(ESTADO, "utf8")) };
} catch (e) {
  console.error("estado.json ilegible, arranco de cero:", e.message);
}
const guardar = () => {
  try { fs.writeFileSync(ESTADO, JSON.stringify(estado, null, 2)); }
  catch (e) { console.error("no pude guardar estado:", e.message); }
};

/* ---------- formato ---------- */
const usd = (n) => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("en-US");
const pct = (n) => `${n >= 0 ? "+" : ""}${(n * 100).toFixed(2)}%`;
const uid = () => Math.random().toString(36).slice(2, 8);

/* misma semántica que la app: dispara al CRUZAR el umbral, no por estar del otro lado */
const cruzo = (a, antes, ahora) =>
  a.tipo === "sube" ? antes < a.precio && ahora >= a.precio
                    : antes > a.precio && ahora <= a.precio;

/* ---------- telegram ---------- */
async function tg(metodo, body) {
  const r = await fetch(`${API}/${metodo}`, {
    method: "POST",
    // getUpdates espera hasta 50 s (long polling); el resto no debería tardar tanto
    signal: AbortSignal.timeout(metodo === "getUpdates" ? 65000 : 15000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await r.json();
  if (!d.ok) throw new Error(`${metodo}: ${d.description}`);
  return d.result;
}
const enviar = (chat_id, text) =>
  tg("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true })
    .catch((e) => console.error("sendMessage:", e.message));

const avisarATodos = (text) => Promise.all(estado.chats.map((c) => enviar(c, text)));

/* ---------- precio ---------- */
/* en orden: si una falla o limita las consultas (CoinGecko responde 429), se usa la siguiente */
const FUENTES = [
  { nombre: "CoinGecko", url: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd", leer: (d) => d?.bitcoin?.usd },
  { nombre: "Coinbase", url: "https://api.coinbase.com/v2/prices/BTC-USD/spot", leer: (d) => parseFloat(d?.data?.amount) },
  { nombre: "Kraken", url: "https://api.kraken.com/0/public/Ticker?pair=XBTUSD", leer: (d) => parseFloat(Object.values(d?.result || {})[0]?.c?.[0]) },
];

async function precioBTC() {
  const errores = [];
  for (const f of FUENTES) {
    try {
      const r = await fetch(f.url, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const p = Number(f.leer(await r.json()));
      if (p > 0) return p;
      throw new Error("respuesta sin precio");
    } catch (e) {
      errores.push(`${f.nombre}: ${e.message}`);
    }
  }
  throw new Error(errores.join(" · "));
}

/* ---------- señales (velas diarias, se bajan como mucho cada 15 min) ---------- */
const SENALES_MS = 15 * 60 * 1000;
let cacheVelas = { ts: 0, velas: null, fuente: "" };
async function lecturaSenales(costoProm) {
  if (!cacheVelas.velas || Date.now() - cacheVelas.ts > SENALES_MS) {
    const { velas, fuente } = await velasDiarias(400);
    cacheVelas = { ts: Date.now(), velas, fuente };
  }
  let velas = cacheVelas.velas;
  const p = estado.lastPrice;
  const hoy = Math.floor(Date.now() / 1000 / 86400) * 86400;
  // la vela de hoy sigue abierta: se completa con el último precio leído
  if (p > 0 && velas[velas.length - 1].t < hoy) velas = [...velas, { t: hoy, o: p, h: p, l: p, c: p }];
  return analizar(velas, { precio: p || undefined, costoProm });
}

const cfg = (chatId) => (estado.config[chatId] ||= { costo: 0, margen: null, avisos: false, umbral: 30 });
const ICONO = { favorable: "🟢", neutral: "⚪", caro: "🔴" };

function textoSenales(l) {
  const filas = l.lista.map((s) => `${ICONO[s.estado]} <b>${s.titulo}</b>: ${s.valor}\n   ${s.texto}`);
  return `<b>Señales</b> · BTC ${usd0(l.precio)}\n` +
    `Para comprar: <b>${l.favorables} de ${l.lista.length}</b> · Para vender: <b>${l.caras} de ${l.lista.length}</b>\n` +
    `🟢 compra · ⚪ neutral · 🔴 venta\n\n` +
    filas.join("\n") + (l.tendencia ? `\n\n${l.tendencia}` : "") +
    `\n\n<i>No predicen el precio: dicen dónde está frente a su propio pasado reciente.</i>`;
}

const lineaChivo = (chatId, p) => {
  const m = cfg(chatId).margen;
  return m == null ? "" : `\nChivo (estimado, ${m >= 0 ? "+" : ""}${m}%): <b>${usd(p * (1 + m / 100))}</b>`;
};

/* ---------- comandos ---------- */
const AYUDA = `<b>Alertas de BTC</b>

/precio — precio actual
/sube 70000 [nota] — avisar cuando suba a ese precio
/baja 60000 [nota] — avisar cuando baje a ese precio
/lista — ver alertas activas
/borrar &lt;id&gt; — borrar una alerta
/borrar todo — borrar todas

<b>Señales y Chivo</b>
/senales — cómo están hoy RSI, media de 200 días, Bollinger y caída desde el máximo
/avisos on|off — avisarme cuando el RSI baje del umbral (compra), pase de 100 menos el umbral (venta) o el precio baje de la media de 200 días
/umbral 30 — umbral de RSI para /avisos
/costo 52000 — tu costo promedio: aviso cuando el precio lo cruce
/margen -1.1 — diferencia de Chivo en %, para mostrar su precio estimado
/ayuda — este mensaje

Las alertas de /sube y /baja se disparan al <b>cruzar</b> el precio y luego se eliminan solas.`;

function configurar(chatId, cmd, arg) {
  const c = cfg(chatId);
  const borrar = /^(borrar|off|no)$/i.test(arg || "");
  if (cmd === "/costo") {
    if (borrar) { c.costo = 0; guardar(); return "Costo promedio borrado."; }
    const v = parseFloat(String(arg || "").replace(/[^0-9.]/g, ""));
    if (!(v > 0)) return c.costo ? `Tu costo promedio: <b>${usd0(c.costo)}</b>. Cámbialo con <code>/costo 52000</code>.` : "Ejemplo: <code>/costo 52000</code> (tu costo promedio en la app, en el Dashboard).";
    c.costo = v;
    guardar();
    return `✅ Costo promedio: <b>${usd0(v)}</b>. Te aviso cuando BTC lo cruce hacia abajo o hacia arriba.`;
  }
  if (cmd === "/margen") {
    if (borrar) { c.margen = null; guardar(); return "Margen de Chivo borrado."; }
    const v = parseFloat(String(arg || "").replace(",", "."));
    if (!isFinite(v) || Math.abs(v) > 20) return "Ejemplo: <code>/margen -1.1</code> si Chivo marca 1.1% menos que Coinbase. Sale de la pestaña Mercado de la app.";
    c.margen = v; guardar();
    return `✅ Margen de Chivo: ${v >= 0 ? "+" : ""}${v}%. Lo verás en /precio.`;
  }
  if (cmd === "/umbral") {
    const v = parseFloat(arg);
    if (!(v >= 10 && v <= 60)) return `Umbral actual de RSI: ${c.umbral}. Ejemplo: <code>/umbral 30</code> (entre 10 y 60).`;
    c.umbral = v; guardar();
    return `✅ Umbral de RSI: ${v}.`;
  }
  if (cmd === "/avisos") {
    const on = /^(on|si|sí|1)$/i.test(arg || "");
    const off = /^(off|no|0)$/i.test(arg || "");
    if (!on && !off) return `Avisos de señales: <b>${c.avisos ? "activados" : "apagados"}</b>. Usa <code>/avisos on</code> o <code>/avisos off</code>.`;
    c.avisos = on;
    // se arranca sin disparar: solo avisa de cambios desde ahora
    estado.senales[chatId] = { ...(estado.senales[chatId] || {}), armado: false };
    guardar();
    return on ? `✅ Te aviso cuando el RSI de 14 días baje de ${c.umbral} o el precio baje de la media de 200 días. Lo reviso cada 15 min.` : "Avisos de señales apagados.";
  }
}

function crearAlerta(chatId, tipo, args) {
  const precio = parseFloat(String(args[0] || "").replace(/[^0-9.]/g, ""));
  if (!precio || precio <= 0) return `Precio inválido. Ejemplo: <code>/${tipo} 70000 comprar otros $50</code>`;
  const ref = estado.lastPrice;
  if (ref) {
    if (tipo === "sube" && precio <= ref) return `BTC ya está en ${usd0(ref)}. Para /sube el objetivo debe ser mayor.`;
    if (tipo === "baja" && precio >= ref) return `BTC ya está en ${usd0(ref)}. Para /baja el objetivo debe ser menor.`;
  }
  const nota = args.slice(1).join(" ").trim();
  const a = { id: uid(), chat: chatId, tipo, precio, nota, creada: Date.now() };
  estado.alerts.push(a);
  guardar();
  const dist = ref ? ` (${pct((precio - ref) / ref)} desde ${usd0(ref)})` : "";
  return `✅ Alerta <code>${a.id}</code> creada: avisar si BTC ${tipo === "sube" ? "sube a" : "baja a"} <b>${usd0(precio)}</b>${dist}${nota ? `\n📝 ${nota}` : ""}`;
}

function listar(chatId) {
  const mias = estado.alerts.filter((a) => a.chat === chatId);
  if (!mias.length) return "No tienes alertas activas. Créalas con /sube o /baja.";
  const ref = estado.lastPrice;
  const filas = mias
    .sort((a, b) => b.precio - a.precio)
    .map((a) => {
      const d = ref ? ` · ${pct((a.precio - ref) / ref)}` : "";
      return `<code>${a.id}</code> ${a.tipo === "sube" ? "▲" : "▼"} <b>${usd0(a.precio)}</b>${d}${a.nota ? ` — ${a.nota}` : ""}`;
    });
  return `<b>Alertas activas</b>${ref ? ` · BTC ${usd0(ref)}` : ""}\n\n${filas.join("\n")}`;
}

function borrar(chatId, arg) {
  if (!arg) return "Indica el id: <code>/borrar a1b2c3</code> — o <code>/borrar todo</code>";
  const antes = estado.alerts.length;
  estado.alerts = arg.toLowerCase() === "todo"
    ? estado.alerts.filter((a) => a.chat !== chatId)
    : estado.alerts.filter((a) => !(a.chat === chatId && a.id === arg));
  const n = antes - estado.alerts.length;
  guardar();
  return n ? `🗑️ ${n} alerta(s) borrada(s).` : "No encontré esa alerta.";
}

async function manejar(msg) {
  const chatId = msg.chat?.id;
  const texto = (msg.text || "").trim();
  if (!chatId || !texto.startsWith("/")) return;

  if (!estado.chats.includes(chatId)) { estado.chats.push(chatId); guardar(); }

  const [cmdRaw, ...args] = texto.split(/\s+/);
  const cmd = cmdRaw.split("@")[0].toLowerCase();

  if (cmd === "/start") return enviar(chatId, `👋 Listo. Vigilo BTC cada ${INTERVALO / 1000}s.\n\n${AYUDA}`);
  if (cmd === "/ayuda" || cmd === "/help") return enviar(chatId, AYUDA);
  if (cmd === "/precio") {
    try {
      const p = await precioBTC();
      estado.lastPrice = p; guardar();
      return enviar(chatId, `₿ BTC/USD: <b>${usd(p)}</b>${lineaChivo(chatId, p)}`);
    } catch (e) { return enviar(chatId, `No pude consultar el precio: ${e.message}`); }
  }
  if (cmd === "/sube" || cmd === "/baja") return enviar(chatId, crearAlerta(chatId, cmd.slice(1), args));
  if (cmd === "/lista") return enviar(chatId, listar(chatId));
  if (cmd === "/senales" || cmd === "/señales") {
    try { return enviar(chatId, textoSenales(await lecturaSenales(cfg(chatId).costo || undefined))); }
    catch (e) { return enviar(chatId, `No pude bajar el historial de precios: ${e.message}`); }
  }
  if (["/costo", "/margen", "/umbral", "/avisos"].includes(cmd)) return enviar(chatId, configurar(chatId, cmd, args[0]));
  if (cmd === "/borrar") return enviar(chatId, borrar(chatId, args[0]));
  return enviar(chatId, `No conozco <code>${cmd}</code>.\n\n${AYUDA}`);
}

/* ---------- bucles ---------- */
async function escuchar() {
  for (;;) {
    try {
      const ups = await tg("getUpdates", { offset: estado.offset, timeout: 50 });
      for (const u of ups) {
        estado.offset = u.update_id + 1;
        if (u.message) await manejar(u.message);
      }
      if (ups.length) guardar();
    } catch (e) {
      console.error("getUpdates:", e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/* aviso cuando el precio cruza el costo promedio de cada chat */
async function vigilarCosto(antes, p) {
  if (!antes) return;
  for (const [chatId, c] of Object.entries(estado.config)) {
    if (!(c.costo > 0)) continue;
    if (antes >= c.costo && p < c.costo) {
      await enviar(chatId, `🟢 <b>BTC bajó de tu costo promedio</b> (${usd0(c.costo)}): está en ${usd(p)}.${lineaChivo(chatId, p)}\nComprar ahora bajaría tu costo promedio.`);
    } else if (antes < c.costo && p >= c.costo) {
      await enviar(chatId, `🔺 BTC volvió a estar sobre tu costo promedio (${usd0(c.costo)}): ${usd(p)}.`);
    }
  }
}

/* avisos de señales: RSI bajo el umbral y precio bajo la media de 200 días.
   Avisan al entrar en la zona y se rearman al salir con holgura, para no repetir. */
let ultimaRevision = 0;
async function vigilarSenales() {
  const chats = Object.entries(estado.config).filter(([, c]) => c.avisos);
  if (!chats.length || Date.now() - ultimaRevision < SENALES_MS) return;
  ultimaRevision = Date.now();
  for (const [chatId, c] of chats) {
    const l = await lecturaSenales(c.costo || undefined);
    if (!l || l.rsi == null) continue;
    const s = (estado.senales[chatId] ||= {});
    const rsiBajo = l.rsi < c.umbral;
    const rsiAlto = l.rsi > 100 - c.umbral;
    const bajoMedia = l.sma200 != null && l.precio < l.sma200;
    const avisos = [];
    if (s.armado) {
      if (rsiBajo && !s.rsiBajo) avisos.push(`RSI de 14 días en ${l.rsi.toFixed(0)}, bajo tu umbral de ${c.umbral}.`);
      if (bajoMedia && !s.bajoMedia) avisos.push(`El precio bajó de la media de 200 días (${usd0(l.sma200)}).`);
      if (rsiAlto && !s.rsiAlto) avisos.push(`🔴 Señal de venta: RSI de 14 días en ${l.rsi.toFixed(0)}, sobre ${100 - c.umbral}.`);
    }
    // se rearman con holgura: RSI 5 puntos sobre el umbral, precio 1% sobre la media
    s.rsiBajo = rsiBajo || (s.rsiBajo && l.rsi < c.umbral + 5);
    s.rsiAlto = rsiAlto || (s.rsiAlto && l.rsi > 100 - c.umbral - 5);
    s.bajoMedia = bajoMedia || (s.bajoMedia && l.sma200 != null && l.precio < l.sma200 * 1.01);
    s.armado = true;
    if (avisos.length) await enviar(chatId, `📣 <b>Aviso de señales</b>\n${avisos.join("\n")}\n\n${textoSenales(l)}`);
  }
}

async function vigilar() {
  for (;;) {
    try {
      const p = await precioBTC();
      const antes = estado.lastPrice;
      estado.lastPrice = p;

      if (antes) {
        const hits = estado.alerts.filter((a) => cruzo(a, antes, p));
        if (hits.length) {
          estado.alerts = estado.alerts.filter((a) => !hits.includes(a));
          for (const a of hits) {
            const flecha = a.tipo === "sube" ? "🔺" : "🔻";
            await enviar(a.chat,
              `${flecha} <b>BTC ${a.tipo === "sube" ? "subió" : "bajó"} a ${usd(p)}</b>\n` +
              `Objetivo: ${usd0(a.precio)}${a.nota ? `\n📝 ${a.nota}` : ""}`);
          }
        }
      }
      await vigilarCosto(antes, p);
      await vigilarSenales();
      guardar();
    } catch (e) {
      console.error("vigilar:", e.message);
    }
    await new Promise((r) => setTimeout(r, INTERVALO));
  }
}

const me = await tg("getMe").catch((e) => { console.error("Token inválido:", e.message); process.exit(1); });
console.log(`Bot @${me.username} arriba. Intervalo ${INTERVALO / 1000}s. ${estado.alerts.length} alerta(s), ${estado.chats.length} chat(s).`);
if (estado.chats.length) avisarATodos("♻️ Bot reiniciado, sigo vigilando.");
vigilar();
escuchar();
