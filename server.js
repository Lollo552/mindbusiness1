// server.js — MindBusiness · Agent 1 (News Intelligence)
// Backend Express per Railway: chiama l'API Anthropic REALE con web search,
// seleziona le news più virali e le restituisce in JSON al portale React.
//
// Requisiti: Node 18+ (fetch nativo).  Deploy: Railway.
// Variabile d'ambiente da impostare su Railway: ANTHROPIC_API_KEY
//
// Avvio locale:  npm install && node server.js
// Chiamata:      POST /ricerca-news  { categorie: [...], focus: "", quante: 6 }

const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());                 // in produzione puoi restringere: cors({ origin: "https://tuo-dominio" })
app.use(express.json());

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6";   // alternativa più recente: "claude-sonnet-5"
const MAX_TOKENS = 8000;

// ── Prompt Agent 1 ──────────────────────────────────────────────────────
function buildPrompt({ categorie, focus, quante }) {
  const oggi = new Date().toLocaleDateString("it-IT", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  const cats = Array.isArray(categorie) && categorie.length
    ? categorie.join(", ")
    : "business, finanza personale, mindset, produttività";
  const focusLine = focus && String(focus).trim()
    ? ` Dai priorità a questo tema specifico: "${String(focus).trim()}".`
    : "";
  const n = Number(quante) || 6;

  return `Oggi è ${oggi}. Sei un Senior AI News Intelligence Analyst per il brand "MindBusiness", una pagina Instagram/TikTok italiana su business, finanza personale, mindset e produttività, per un pubblico italiano di 18-40 anni.\n\nUsa la ricerca web per trovare le notizie, i trend e i dati PIÙ RECENTI (ideale ultime 24-72 ore) e con maggiore potenziale VIRALE su questi ambiti: ${cats}.${focusLine}\n\nPriorità: alta viralità, novità, dati sorprendenti, curiosità, opinioni contrastanti, forte potenziale di engagement, storie che si prestano bene a Reel e caroselli.\nScarta: fake news, notizie non verificate, contenuti vecchi, duplicati, clickbait vuoto.\n\nRestituisci ESATTAMENTE le ${n} migliori notizie, ordinate per viralità decrescente.\n\nIMPORTANTISSIMO: rispondi SOLO con un array JSON valido. Nessun testo prima o dopo, nessuna spiegazione, nessun backtick markdown. Ogni oggetto deve avere ESATTAMENTE questi campi:\n{\n "titolo": "string",\n "riassunto": "string (2-3 frasi)",\n "fonte": "string",\n "link": "string (URL reale della fonte)",\n "data": "string",\n "perche_interessante": "string (1-2 frasi)",\n "target": "string",\n "viralita": number (1-10),\n "emozione": "string",\n "hook": ["3 hook pronti all'uso"],\n "keyword_seo": ["4-6 keyword"],\n "trend_correlati": ["2-4 trend"],\n "idee_contenuto": ["3 idee concrete es. Reel: ..., Carosello: ..., Thread: ..."]\n}`;
}

// ── Parser JSON resiliente (recupera oggetti anche se la risposta è troncata) ──
function safeParseNews(text) {
  let clean = String(text || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = clean.indexOf("[");
  if (start !== -1) clean = clean.slice(start);
  try { return JSON.parse(clean); } catch (e) { /* fallback sotto */ }

  const items = [];
  let depth = 0, inStr = false, esc = false, objStart = -1;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === "{") { if (depth === 0) objStart = i; depth++; }
    else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart !== -1) {
        try { items.push(JSON.parse(clean.slice(objStart, i + 1))); } catch (e) {}
        objStart = -1;
      }
    }
  }
  return items;
}

// ── Chiamata all'API Anthropic ──────────────────────────────────────────
async function callAnthropic(messages) {
  const r = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      messages,
      tools: [{
        type: "web_search_20250305",
        name: "web_search",
        max_uses: 8,
        // localizza i risultati sull'Italia
        user_location: { type: "approximate", country: "IT", timezone: "Europe/Rome" },
      }],
    }),
  });
  return r.json();
}

// ── Endpoint principale ─────────────────────────────────────────────────
app.post("/ricerca-news", async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY non impostata su Railway." });
  }
  try {
    const prompt = buildPrompt(req.body || {});
    let messages = [{ role: "user", content: prompt }];
    let collected = "";

    // Gestisce la ricerca agentica: se stop_reason === "pause_turn" si continua.
    for (let step = 0; step < 8; step++) {
      const data = await callAnthropic(messages);

      if (data && (data.type === "error" || data.error)) {
        const msg = (data.error && (data.error.message || data.error.type)) || "Errore API";
        return res.status(502).json({ error: msg });
      }
      const content = Array.isArray(data.content) ? data.content : [];
      collected += content
        .filter((b) => b && b.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n") + "\n";

      if (data.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content });
        continue;
      }
      break;
    }

    const news = safeParseNews(collected);
    if (!news.length) {
      return res.status(502).json({ error: "Nessuna news estratta dalla risposta." });
    }
    news.sort((a, b) => (Number(b.viralita) || 0) - (Number(a.viralita) || 0));
    res.json({ news, generatoIl: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ error: e.message || "Errore interno" });
  }
});

// health check
app.get("/", (_req, res) => res.json({ ok: true, agent: "MindBusiness · News Intelligence" }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Agent 1 in ascolto su :${PORT}`));
