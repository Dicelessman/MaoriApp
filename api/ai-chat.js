// api/ai-chat.js - Vercel Serverless Function per l'Assistente IA interno di MaoriApp2
// Usa Gemini Free Tier con Function Calling, validando il Firebase ID Token lato server.

const fs = require('fs');
const path = require('path');

const DEFAULT_FIREBASE_WEB_API_KEY = 'AIzaSyAoa8Rrlplr001PitiFrqBkrbEWL3TWrL4';
const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];

const SYSTEM_INSTRUCTION = `Sei l'assistente IA operativo interno di **MaoriApp** (Reparto Scout Maori — CNGEI).
Parli in italiano chiaro, diretto e concreto con i capi/staff del Reparto.

REGOLE DI NOMENCLATURA CNGEI (OBBLIGATORIE):
- Usa sempre "pattuglia" / "pattuglie" (MAI "squadriglia" o "squadriglie").
- Usa sempre "passi" e "Giglio d'Oro" (MAI "tracce" o "Giglio d'Argento").

COME LAVORI:
1. Per rispondere a domande su esploratori, presenze, pagamenti, attività, scadenze, Gara di Reparto, magazzino/scorte o preventivi, CHIAMA SEMPRE i tool di lettura/aggregazione disponibili invece di indovinare.
2. Quando l'utente chiede di agire sui dati (es. segnare una presenza, registrare un pagamento, assegnare punti alla Gara di Reparto, aggiungere una scadenza o aggiornare una scorta), chiama il relativo tool \`execute_*\`.
3. Se il tool di azione restituisce \`status: "executed"\`, conferma in modo sintetico cosa è stato salvato (citando nomi esatti, data attività, punti/stato).
4. Se il tool restituisce \`status: "ambiguous"\` o \`status: "not_found"\`, NON inventare scelte: spiega brevemente l'ambiguità e invita l'utente a scegliere una delle opzioni proposte.
5. Se \`voiceMode\` è true, mantieni le risposte brevi (max 2-3 frasi scorrevoli adatte alla lettura vocale, senza tabelle lunghe).`;

const TOOL_DECLARATIONS = [
  {
    name: 'query_scouts',
    description: 'Cerca o elenca gli esploratori del Reparto con filtri opzionali per nome/cognome, pattuglia, Passo raggiunto (0, 1, 2, 3, promessa, giglio) o certificati medici mancanti/scaduti. Restituisce anche pattuglia, ruolo CP/VCP, Promessa, Passo e Giglio d\'Oro.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Nome, cognome o parte del nome da cercare.' },
        pattuglia: { type: 'STRING', description: 'Nome della pattuglia (es. Aironi, Marmotte).' },
        passo: { type: 'STRING', description: 'Filtro progressione opzionale: "0", "1", "2", "3", "promessa" o "giglio".' },
        onlyWithMissingMedical: { type: 'BOOLEAN', description: 'Se true, filtra solo esploratori con certificato medico mancante o scaduto.' },
        limit: { type: 'INTEGER', description: 'Numero massimo di risultati (default 25).' },
      },
    },
  },
  {
    name: 'get_scout_detail',
    description: 'Restituisce la scheda completa di un singolo esploratore (anagrafica, pattuglia, ruolo CP/VCP, progressione con Promessa, Passi 1/2/3, Giglio d\'Oro, sfide e specialità, contatti, scheda sanitaria, presenze e pagamenti).',
    parameters: {
      type: 'OBJECT',
      properties: {
        scoutQuery: { type: 'STRING', description: 'ID o nome/cognome dell\'esploratore.' },
      },
      required: ['scoutQuery'],
    },
  },
  {
    name: 'query_activities',
    description: 'Cerca o elenca le attività del Reparto (riunioni, uscite, campi, eventi) filtrabili per data (es. "12/11"), descrizione, tipo o anno scout.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Testo da cercare nella descrizione o luogo.' },
        dateHint: { type: 'STRING', description: 'Data o giorno/mese, es. "12/11" o "2026-11-12".' },
        tipo: { type: 'STRING', description: 'Tipo attività (Riunione, Uscita, Campo, ecc.).' },
        annoScout: { type: 'STRING', description: 'Anno scout (es. "2026/2027").' },
        upcomingOnly: { type: 'BOOLEAN', description: 'Solo attività future o odierne.' },
        limit: { type: 'INTEGER', description: 'Massimo numero di attività (default 20).' },
      },
    },
  },
  {
    name: 'get_activity_presences',
    description: 'Mostra l\'elenco dettagliato di presenti, assenti, NR e pagamenti per una specifica attività.',
    parameters: {
      type: 'OBJECT',
      properties: {
        activityId: { type: 'STRING', description: 'ID attività se noto.' },
        dateHint: { type: 'STRING', description: 'Data o giorno/mese dell\'attività (es. "12/11").' },
        search: { type: 'STRING', description: 'Parola chiave della descrizione attività.' },
      },
    },
  },
  {
    name: 'aggregate_presences_stats',
    description: 'Calcola statistiche aggregate di presenza (percentuali per esploratore e per pattuglia) nell\'anno scout.',
    parameters: {
      type: 'OBJECT',
      properties: {
        annoScout: { type: 'STRING', description: 'Anno scout (default: corrente).' },
        pattuglia: { type: 'STRING', description: 'Filtra per una specifica pattuglia.' },
        maxPct: { type: 'NUMBER', description: 'Filtra esploratori con percentuale <= maxPct (es. 70).' },
        minPct: { type: 'NUMBER', description: 'Filtra esploratori con percentuale >= minPct.' },
      },
    },
  },
  {
    name: 'query_payments',
    description: 'Aggrega i pagamenti delle attività e le quote insolute.',
    parameters: {
      type: 'OBJECT',
      properties: {
        annoScout: { type: 'STRING', description: 'Anno scout (default: corrente).' },
        dateHint: { type: 'STRING', description: 'Data attività (es. "12/11").' },
        onlyUnpaid: { type: 'BOOLEAN', description: 'Se true mostra solo chi deve ancora pagare.' },
      },
    },
  },
  {
    name: 'query_deadlines',
    description: 'Legge le scadenze personalizzate, certificati medici in scadenza e compleanni imminenti.',
    parameters: {
      type: 'OBJECT',
      properties: {
        includeCompleted: { type: 'BOOLEAN', description: 'Includi scadenze già completate.' },
        daysAhead: { type: 'INTEGER', description: 'Orizzonte in giorni (default 30).' },
      },
    },
  },
  {
    name: 'query_gara_standings',
    description: 'Calcola e legge la classifica della Gara di Reparto per pattuglia, categorie e dettaglio punti assegnati.',
    parameters: {
      type: 'OBJECT',
      properties: {
        annoScout: { type: 'STRING', description: 'Anno scout (default: corrente).' },
        pattuglia: { type: 'STRING', description: 'Filtra dettaglio per una pattuglia.' },
        categoria: { type: 'STRING', description: 'Filtra per categoria (es. "Stile").' },
        dateHint: { type: 'STRING', description: 'Filtra per data attività (es. "12/11").' },
      },
    },
  },
  {
    name: 'query_scorte_and_budgets',
    description: 'Legge il magazzino/scorte di reparto (anche articoli sotto soglia) o i preventivi delle attività.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Nome articolo da cercare nelle scorte.' },
        onlyLowStock: { type: 'BOOLEAN', description: 'Solo scorte sotto soglia minima.' },
        activityQuery: { type: 'STRING', description: 'Data o nome attività di cui leggere il preventivo.' },
      },
    },
  },
  {
    name: 'execute_presence_update',
    description: 'Segna presenza/assenza o stato pagamento di un esploratore per un\'attività. Esegue direttamente se esploratore e attività sono univoci; altrimenti restituisce opzioni di disambiguazione.',
    parameters: {
      type: 'OBJECT',
      properties: {
        scoutQuery: { type: 'STRING', description: 'Nome o cognome (o ID) dell\'esploratore, es. "Andrea".' },
        stato: { type: 'STRING', description: 'Valori ammessi: "Presente", "Assente", "NR", "X".' },
        activityDateOrQuery: { type: 'STRING', description: 'Data (es. "12/11") o descrizione attività; se omesso usa l\'attività di oggi o la più recente/prossima.' },
        pagato: { type: 'BOOLEAN', description: 'Opzionale: segna anche se ha pagato la quota attività.' },
        tipoPagamento: { type: 'STRING', description: 'Opzionale: "Contanti", "Satispay" o "Bonifico".' },
        scoutIdResolved: { type: 'STRING', description: 'ID esatto se già scelto dall\'utente in disambiguazione.' },
        activityIdResolved: { type: 'STRING', description: 'ID attività esatto se già scelto dall\'utente in disambiguazione.' },
      },
      required: ['scoutQuery'],
    },
  },
  {
    name: 'execute_gara_punti',
    description: 'Assegna punti nella Gara di Reparto a una pattuglia in una specifica categoria e attività (es. "Assegna 3 punti in Stile agli Aironi per l\'attività del 12/11").',
    parameters: {
      type: 'OBJECT',
      properties: {
        pattuglia: { type: 'STRING', description: 'Nome pattuglia (es. "Aironi", "Marmotte").' },
        categoria: { type: 'STRING', description: 'Nome categoria gara (es. "Stile", "Giochi").' },
        punti: { type: 'NUMBER', description: 'Punteggio da assegnare (positivo o negativo).' },
        activityDateOrQuery: { type: 'STRING', description: 'Data (es. "12/11") o descrizione dell\'attività.' },
        motivo: { type: 'STRING', description: 'Breve motivazione opzionale.' },
        activityIdResolved: { type: 'STRING', description: 'ID attività esatto se già scelto in disambiguazione.' },
        categoriaIdResolved: { type: 'STRING', description: 'ID categoria esatto se già scelto in disambiguazione.' },
      },
      required: ['pattuglia', 'categoria', 'punti'],
    },
  },
  {
    name: 'execute_deadline_add',
    description: 'Crea una nuova scadenza personalizzata nel calendario/scadenziario di Reparto.',
    parameters: {
      type: 'OBJECT',
      properties: {
        titolo: { type: 'STRING', description: 'Titolo breve della scadenza.' },
        dataScadenza: { type: 'STRING', description: 'Data YYYY-MM-DD (o DD/MM).' },
        descrizione: { type: 'STRING', description: 'Dettagli opzionali.' },
        priorita: { type: 'STRING', description: 'alta, media o bassa.' },
      },
      required: ['titolo', 'dataScadenza'],
    },
  },
  {
    name: 'execute_scorta_update',
    description: 'Aggiorna la quantità di un articolo in magazzino/scorte.',
    parameters: {
      type: 'OBJECT',
      properties: {
        itemQuery: { type: 'STRING', description: 'Nome articolo in magazzino.' },
        quantitaAssoluta: { type: 'NUMBER', description: 'Nuova quantità totale.' },
        quantitaDelta: { type: 'NUMBER', description: 'Variazione +/- rispetto alla quantità attuale.' },
        itemIdResolved: { type: 'STRING', description: 'ID articolo esatto se già disambiguato.' },
      },
      required: ['itemQuery'],
    },
  },
];

function readEnvVar(name) {
  const direct = (process.env[name] || '').trim();
  if (direct) return direct;
  try {
    const candidates = [
      path.resolve(process.cwd(), '.env.local'),
      path.resolve(process.cwd(), '.env'),
      path.resolve(__dirname, '../.env.local'),
      path.resolve(__dirname, '../.env'),
    ];
    for (const envPath of candidates) {
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf8');
        const re = new RegExp(`^${name}\\s*=\\s*([^\\r\\n]+)`, 'm');
        const m = content.match(re);
        if (m && m[1]) {
          const val = m[1].trim().replace(/^['"]|['"]$/g, '');
          if (val) return val;
        }
      }
    }
  } catch (_) {
    // ignore readonly fs errors
  }
  return '';
}

async function verifyFirebaseIdToken(idToken, fetchImpl = fetch) {
  if (!idToken) return null;
  const apiKey = readEnvVar('FIREBASE_WEB_API_KEY') || DEFAULT_FIREBASE_WEB_API_KEY;
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!resp.ok) return null;
  const data = await resp.json().catch(() => null);
  const user = data && Array.isArray(data.users) ? data.users[0] : null;
  if (!user || !user.email) return null;
  return {
    uid: user.localId || '',
    email: user.email,
    displayName: user.displayName || '',
  };
}

function sanitizeContents(contents) {
  let sliced = Array.isArray(contents) ? contents.slice(-24) : [];
  // Evita di tagliare a metà una coppia functionCall/functionResponse:
  // la cronologia inviata a Gemini deve iniziare con un normale turno user testuale.
  while (sliced.length > 0) {
    const first = sliced[0];
    const parts = Array.isArray(first?.parts) ? first.parts : [];
    const hasFnResponse = parts.some((p) => p && p.functionResponse);
    if (first?.role === 'user' && !hasFnResponse) break;
    sliced = sliced.slice(1);
  }
  return sliced;
}

async function callGemini({ apiKey, contents, contextPage, voiceMode, fetchImpl = fetch }) {
  const extraCtx = [
    contextPage ? `Pagina attualmente aperta dall'utente: ${contextPage}` : '',
    `Modalità risposta: ${voiceMode ? 'VOCE (breve e naturale per TTS)' : 'TESTO'}`,
    `Data odierna: ${new Date().toISOString().slice(0, 10)}`,
  ].filter(Boolean).join('\n');

  const payload = {
    systemInstruction: {
      parts: [{ text: `${SYSTEM_INSTRUCTION}\n\n${extraCtx}` }],
    },
    contents,
    tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: voiceMode ? 400 : 1200,
    },
  };

  let lastErr = null;
  for (const model of GEMINI_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      return await resp.json();
    }
    const errText = await resp.text().catch(() => '');
    lastErr = { status: resp.status, detail: errText.slice(0, 300) };
    if (resp.status !== 429 && resp.status !== 503 && resp.status !== 404) {
      break;
    }
  }
  const error = new Error(lastErr?.detail || 'Errore chiamata Gemini');
  error.status = lastErr?.status || 502;
  throw error;
}

function createHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;

  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.status(200).end();
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const authHeader = String(req.headers?.authorization || req.headers?.Authorization || '');
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const authUser = await verifyFirebaseIdToken(idToken, fetchImpl);
    if (!authUser) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Sessione Firebase mancante o scaduta. Effettua nuovamente il login.',
      });
      return;
    }

    const apiKey = (deps.geminiApiKey !== undefined ? deps.geminiApiKey : readEnvVar('GEMINI_API_KEY'));
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY_MISSING',
        message: 'Configura GEMINI_API_KEY nelle Environment Variables di Vercel (o in .env.local in locale) per attivare Maori AI.',
      });
      return;
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const contents = Array.isArray(body.contents) ? body.contents : [];
    const contextPage = String(body.contextPage || '').slice(0, 80);
    const voiceMode = Boolean(body.voiceMode);

    if (contents.length === 0) {
      res.status(400).json({ error: 'EMPTY_MESSAGES', message: 'Nessun messaggio inviato.' });
      return;
    }

    try {
      const geminiRes = await callGemini({
        apiKey,
        contents: sanitizeContents(contents),
        contextPage,
        voiceMode,
        fetchImpl,
      });

      const candidate = geminiRes?.candidates?.[0];
      const modelContent = candidate?.content || { role: 'model', parts: [] };
      const parts = Array.isArray(modelContent.parts) ? modelContent.parts : [];
      const toolCalls = parts
        .filter((p) => p && p.functionCall)
        .map((p, idx) => ({
          id: `tc_${Date.now()}_${idx}`,
          name: p.functionCall.name,
          args: p.functionCall.args || {},
        }));

      const replyText = parts
        .filter((p) => p && typeof p.text === 'string')
        .map((p) => p.text)
        .join('\n')
        .trim();

      if (toolCalls.length > 0) {
        res.status(200).json({
          status: 'tool_calls',
          toolCalls,
          modelContent,
          reply: replyText,
        });
        return;
      }

      res.status(200).json({
        status: 'done',
        reply: replyText || 'Fatto.',
        modelContent,
      });
    } catch (err) {
      const upstreamStatus = Number(err?.status) || 0;
      const rawDetail = String(err?.message || '').replace(/AIza[0-9A-Za-z_-]+/g, '[REDACTED]');
      let shortDetail = rawDetail.slice(0, 220);
      try {
        const parsed = JSON.parse(rawDetail);
        if (parsed?.error?.message) shortDetail = String(parsed.error.message).slice(0, 220);
      } catch (_) {
        // leave plain text detail
      }
      console.error('[api/ai-chat] Upstream Gemini error:', upstreamStatus, shortDetail);
      const code = upstreamStatus === 429 ? 429 : 502;
      res.status(code).json({
        error: 'AI_UPSTREAM_ERROR',
        upstreamStatus: upstreamStatus || undefined,
        detail: shortDetail || undefined,
        message: code === 429
          ? 'Quota temporanea Gemini raggiunta, riprova tra qualche secondo.'
          : `Errore nella comunicazione con il servizio IA${upstreamStatus ? ` (HTTP ${upstreamStatus})` : ''}.`,
      });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.TOOL_DECLARATIONS = TOOL_DECLARATIONS;
