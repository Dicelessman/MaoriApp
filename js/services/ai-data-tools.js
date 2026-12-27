// @ts-nocheck
/**
 * Motore locale di lettura, aggregazione e azioni sui dati di MaoriApp2 per l'Assistente IA.
 * Lavora esclusivamente tramite DATA facade rispettando firestore.rules, auditLogs e cache.
 * @module services/ai-data-tools
 */

import { toJsDate, getCurrentScoutYear, getScoutYear, getScoutMedicalStatus } from '../utils/utils.js';

function norm(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function editDistance(a, b) {
  const s1 = norm(a);
  const s2 = norm(b);
  if (!s1 || !s2) return Math.max(s1.length, s2.length);
  const dp = Array.from({ length: s1.length + 1 }, () => new Array(s2.length + 1).fill(0));
  for (let i = 0; i <= s1.length; i++) dp[i][0] = i;
  for (let j = 0; j <= s2.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s1.length][s2.length];
}

function formatDateIt(d) {
  const jsDate = toJsDate(d);
  if (!jsDate || Number.isNaN(jsDate.getTime())) return '';
  const dd = String(jsDate.getDate()).padStart(2, '0');
  const mm = String(jsDate.getMonth() + 1).padStart(2, '0');
  const yyyy = jsDate.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatDateIso(d) {
  const jsDate = toJsDate(d);
  if (!jsDate || Number.isNaN(jsDate.getTime())) return '';
  const dd = String(jsDate.getDate()).padStart(2, '0');
  const mm = String(jsDate.getMonth() + 1).padStart(2, '0');
  const yyyy = jsDate.getFullYear();
  return `${yyyy}-${mm}-${dd}`;
}

function getScoutPattuglia(s) {
  return String(s?.pv_pattuglia || s?.pattuglia || '').trim();
}

function getScoutRuoloPattuglia(s) {
  return String(s?.pv_vcp_cp || s?.ruoloPattuglia || s?.ruolo || '').trim();
}

function isPassoDone(val) {
  if (!val) return false;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'object') return Boolean(val.done);
  return String(val).trim() !== '';
}

function formatPassoInfo(val) {
  if (!val) return { raggiunto: false, data: null, brevetto: false, distintivo: false };
  if (typeof val === 'object') {
    const rawDate = val.data || val.date || null;
    return {
      raggiunto: Boolean(val.done),
      data: rawDate ? formatDateIt(rawDate) || String(rawDate) : null,
      brevetto: Boolean(val.brevetto),
      distintivo: Boolean(val.distintivo),
    };
  }
  return {
    raggiunto: isPassoDone(val),
    data: typeof val === 'string' && val.trim() ? (formatDateIt(val) || val.trim()) : null,
    brevetto: false,
    distintivo: false,
  };
}

function getScoutProgressione(s) {
  const p1 = formatPassoInfo(s?.pv_traccia1);
  const p2 = formatPassoInfo(s?.pv_traccia2);
  const p3 = formatPassoInfo(s?.pv_traccia3);
  const hasPromessa = Boolean(s?.pv_promessa);
  const hasGiglio = Boolean(s?.pv_giglio_data);

  let passoRaggiunto = 0;
  if (p3.raggiunto) passoRaggiunto = 3;
  else if (p2.raggiunto) passoRaggiunto = 2;
  else if (p1.raggiunto) passoRaggiunto = 1;

  let passoLabel = 'Nessun Passo';
  if (hasGiglio) passoLabel = "Giglio d'Oro";
  else if (passoRaggiunto > 0) passoLabel = `${passoRaggiunto}° Passo`;
  else if (hasPromessa) passoLabel = 'Promessa';

  const sfide = {};
  for (const passo of ['1', '2', '3']) {
    for (const dir of ['io', 'al', 'mt']) {
      const code = s?.[`pv_sfida_${dir}_${passo}`];
      const data = s?.[`pv_sfida_${dir}_${passo}_data`];
      if (code && String(code).trim()) {
        sfide[`${passo}_${dir.toUpperCase()}`] = {
          codice: String(code).trim(),
          data: data ? (formatDateIt(data) || String(data)) : null,
        };
      }
    }
    const bianca = s?.[`pv_sfida_bianca_${passo}`];
    if (bianca && String(bianca).trim()) {
      sfide[`${passo}_BIANCA`] = String(bianca).trim();
    }
  }

  const specialita = Array.isArray(s?.specialita)
    ? s.specialita
        .map((sp) => {
          if (!sp) return null;
          if (typeof sp === 'string') return { nome: sp, ottenuta: false, data: null };
          const rawDate = sp.data || sp.dataConseguimento || null;
          return {
            nome: sp.nome || '',
            ottenuta: Boolean(sp.ottenuta || sp.brevetto || sp.consegnata || (!('ottenuta' in sp) && rawDate)),
            data: rawDate ? (formatDateIt(rawDate) || String(rawDate)) : null,
          };
        })
        .filter((sp) => sp && sp.nome)
    : [];

  return {
    promessa: s?.pv_promessa ? (formatDateIt(s.pv_promessa) || String(s.pv_promessa)) : null,
    passoRaggiunto,
    passoLabel,
    passo1: p1,
    passo2: p2,
    passo3: p3,
    giglioOro: hasGiglio ? (formatDateIt(s.pv_giglio_data) || String(s.pv_giglio_data)) : null,
    giglioNote: s?.pv_giglio_note || '',
    sfide,
    specialita,
    noteProgressione: s?.pv_note || '',
  };
}

function matchDateHint(rawDate, hint) {
  if (!hint) return true;
  const clean = norm(hint).replace(/\./g, '/').replace(/-/g, '/');
  const jsDate = toJsDate(rawDate);
  if (!jsDate || Number.isNaN(jsDate.getTime())) return false;
  const dd = jsDate.getDate();
  const mm = jsDate.getMonth() + 1;
  const yyyy = jsDate.getFullYear();

  const dmy = clean.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (dmy) {
    const hDay = Number(dmy[1]);
    const hMonth = Number(dmy[2]);
    const hYear = dmy[3] ? (dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3])) : null;
    if (dd === hDay && mm === hMonth && (!hYear || yyyy === hYear)) return true;
  }
  const ymd = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (ymd) {
    if (yyyy === Number(ymd[1]) && mm === Number(ymd[2]) && dd === Number(ymd[3])) return true;
  }
  return false;
}

function resolveFuzzyList(queryStr, items, getLabel) {
  const q = norm(queryStr);
  if (!q) return [];
  const exact = items.filter((item) => norm(getLabel(item)) === q);
  if (exact.length > 0) return exact;

  const tokens = q.split(/\s+/).filter(Boolean);
  const tokenMatches = items.filter((item) => {
    const label = norm(getLabel(item));
    return tokens.every((t) => label.includes(t));
  });
  if (tokenMatches.length > 0) return tokenMatches;

  // Fallback tollerante su typo singoli (es. "Airono" -> "Aironi")
  const scored = items
    .map((item) => {
      const label = norm(getLabel(item));
      const words = label.split(/\s+/);
      const bestDist = Math.min(editDistance(q, label), ...words.map((w) => editDistance(q, w)));
      return { item, bestDist };
    })
    .filter((x) => x.bestDist <= (q.length >= 6 ? 2 : 1))
    .sort((a, b) => a.bestDist - b.bestDist);

  if (scored.length === 0) return [];
  const topDist = scored[0].bestDist;
  return scored.filter((x) => x.bestDist === topDist).map((x) => x.item);
}

export function createAiDataTools({ DATA, UI, getCurrentUser }) {
  async function ensureState(forceRefresh = false) {
    const state = await DATA.loadAll(forceRefresh);
    return {
      scouts: Array.isArray(state?.scouts) ? state.scouts : [],
      staff: Array.isArray(state?.staff) ? state.staff : [],
      activities: Array.isArray(state?.activities) ? state.activities : [],
      presences: Array.isArray(state?.presences) ? state.presences : [],
    };
  }

  function resolveActivity(activities, { activityId, dateHint, search } = {}) {
    if (activityId) {
      const found = activities.find((a) => a.id === activityId);
      return found ? [found] : [];
    }
    let pool = [...activities];
    if (dateHint) {
      const byDate = pool.filter((a) => matchDateHint(a.data, dateHint));
      if (byDate.length > 0) pool = byDate;
      else if (!search) return [];
    }
    if (search) {
      const q = norm(search);
      const byText = pool.filter((a) =>
        norm(`${a.descrizione || ''} ${a.tipo || ''} ${a.luogo || ''}`).includes(q)
      );
      if (byText.length > 0) pool = byText;
      else if (!dateHint) return [];
    }
    if (!dateHint && !search) {
      // Nessuna indicazione esplicita: scegli l'attività di oggi oppure la più vicina nel tempo
      const todayIso = formatDateIso(new Date());
      const todayActs = pool.filter((a) => formatDateIso(a.data) === todayIso);
      if (todayActs.length > 0) return todayActs;
      const nowMs = Date.now();
      const sorted = [...pool].sort((a, b) => {
        const da = Math.abs((toJsDate(a.data)?.getTime() || 0) - nowMs);
        const db = Math.abs((toJsDate(b.data)?.getTime() || 0) - nowMs);
        return da - db;
      });
      return sorted.slice(0, 1);
    }
    return pool;
  }

  function notifyUiUpdated(toolName) {
    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('maori:data-updated', { detail: { toolName } }));
      }
      if (UI) {
        if (typeof UI.loadGaraDataForYear === 'function' && UI.garaState?.selectedYear) {
          Promise.resolve(UI.loadGaraDataForYear(UI.garaState.selectedYear)).then(() => {
            UI.renderGaraDashboard?.();
          }).catch(() => {});
        }
        if (typeof UI.renderCurrentPage === 'function') {
          UI.renderCurrentPage();
        }
      }
    } catch (_) {
      // non-blocking
    }
  }

  // -------------------- TOOL READ / AGGREGATE --------------------

  async function queryScouts(args = {}) {
    const { scouts } = await ensureState();
    const search = norm(args.search);
    const patt = norm(args.pattuglia);
    const onlyMedical = Boolean(args.onlyWithMissingMedical);
    const passoFilter = args.passo !== undefined && args.passo !== null && args.passo !== ''
      ? norm(args.passo)
      : '';
    const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 100);

    let list = scouts.filter((s) => {
      const sPatt = getScoutPattuglia(s);
      if (search) {
        const full = norm(`${s.nome || ''} ${s.cognome || ''} ${sPatt} ${getScoutRuoloPattuglia(s)}`);
        if (!full.includes(search)) return false;
      }
      if (patt) {
        if (!norm(sPatt).includes(patt)) return false;
      }
      if (passoFilter) {
        const prog = getScoutProgressione(s);
        if (passoFilter === 'giglio' || passoFilter.includes('giglio')) {
          if (!prog.giglioOro) return false;
        } else if (passoFilter === 'promessa') {
          if (!prog.promessa) return false;
        } else {
          const num = Number(passoFilter);
          if (!Number.isNaN(num) && prog.passoRaggiunto !== num) return false;
        }
      }
      if (onlyMedical) {
        const med = getScoutMedicalStatus(s);
        if (med.status === 'valid') return false;
      }
      return true;
    });

    const total = list.length;
    list = list.slice(0, limit).map((s) => {
      const med = getScoutMedicalStatus(s);
      const prog = getScoutProgressione(s);
      return {
        id: s.id,
        nome: s.nome || '',
        cognome: s.cognome || '',
        pattuglia: getScoutPattuglia(s),
        ruoloPattuglia: getScoutRuoloPattuglia(s),
        passoRaggiunto: prog.passoRaggiunto,
        passoLabel: prog.passoLabel,
        promessa: prog.promessa,
        giglioOro: prog.giglioOro,
        certificatoMedico: med.label || med.status || '',
      };
    });
    return { total, scouts: list };
  }

  async function getScoutDetail(args = {}) {
    const { scouts, activities, presences } = await ensureState();
    const matches = resolveFuzzyList(args.scoutQuery || '', scouts, (s) => `${s.nome || ''} ${s.cognome || ''}`);
    if (matches.length === 0) return { found: false, message: `Nessun esploratore trovato per "${args.scoutQuery}".` };
    if (matches.length > 1) {
      return {
        found: false,
        ambiguous: true,
        candidates: matches.map((s) => ({
          id: s.id,
          nomeCompleto: `${s.nome || ''} ${s.cognome || ''}`.trim(),
          pattuglia: getScoutPattuglia(s),
        })),
      };
    }
    const scout = matches[0];
    const med = getScoutMedicalStatus(scout);
    const prog = getScoutProgressione(scout);
    const scoutPres = presences
      .filter((p) => p.esploratoreId === scout.id)
      .map((p) => {
        const act = activities.find((a) => a.id === p.attivitaId);
        return {
          attivita: act ? `${formatDateIt(act.data)} - ${act.descrizione || act.tipo}` : p.attivitaId,
          stato: p.stato || 'NR',
          pagato: Boolean(p.pagato),
          tipoPagamento: p.tipoPagamento || null,
        };
      });
    const presenti = scoutPres.filter((p) => p.stato === 'Presente').length;
    const noteSanitarieParts = [
      scout.san_allergie ? `Allergie: ${scout.san_allergie}` : '',
      scout.san_intolleranze ? `Intolleranze: ${scout.san_intolleranze}` : '',
      scout.san_patologie ? `Patologie: ${scout.san_patologie}` : '',
      scout.san_farmaci ? `Farmaci: ${scout.san_farmaci}` : '',
      scout.san_altro || scout.allergie || scout.noteSanitarie || '',
    ].filter(Boolean);

    return {
      found: true,
      scout: {
        id: scout.id,
        nome: scout.nome || '',
        cognome: scout.cognome || '',
        pattuglia: getScoutPattuglia(scout),
        ruoloPattuglia: getScoutRuoloPattuglia(scout),
        dataNascita: scout.anag_dob || scout.dataNascita || '',
        emailEsploratore: scout.anag_email || '',
        telefonoEsploratore: scout.anag_telefono || '',
        emailGenitori: [scout.ct_g1_email, scout.ct_g2_email].filter(Boolean).join(', ') || scout.emailGenitore1 || scout.emailGenitori || '',
        telefonoGenitori: [scout.ct_g1_tel, scout.ct_g2_tel].filter(Boolean).join(', ') || scout.telefonoGenitore1 || scout.telefono || '',
        certificatoMedico: med,
        noteSanitarie: noteSanitarieParts.join(' | '),
        progressione: prog,
        presenzeTotali: scoutPres.length,
        presenti,
        percentualePresenza: scoutPres.length ? Math.round((presenti / scoutPres.length) * 100) : 0,
        ultimePresenze: scoutPres.slice(-10),
      },
    };
  }

  async function queryActivities(args = {}) {
    const { activities } = await ensureState();
    const q = norm(args.search);
    const tipo = norm(args.tipo);
    const year = args.annoScout || '';
    const todayMs = new Date().setHours(0, 0, 0, 0);
    const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 60);

    let list = activities.filter((a) => {
      if (args.dateHint && !matchDateHint(a.data, args.dateHint)) return false;
      if (q && !norm(`${a.descrizione || ''} ${a.tipo || ''} ${a.luogo || ''}`).includes(q)) return false;
      if (tipo && !norm(a.tipo || '').includes(tipo)) return false;
      if (year && getScoutYear(a.data) !== year) return false;
      if (args.upcomingOnly) {
        const ms = toJsDate(a.data)?.getTime() || 0;
        if (ms < todayMs) return false;
      }
      return true;
    });

    list.sort((a, b) => (toJsDate(b.data)?.getTime() || 0) - (toJsDate(a.data)?.getTime() || 0));
    return {
      total: list.length,
      activities: list.slice(0, limit).map((a) => ({
        id: a.id,
        data: formatDateIt(a.data),
        tipo: a.tipo || '',
        descrizione: a.descrizione || '',
        costo: Number(a.costo || 0),
        annoScout: getScoutYear(a.data),
      })),
    };
  }

  async function getActivityPresences(args = {}) {
    const { scouts, activities, presences } = await ensureState();
    const matches = resolveActivity(activities, args);
    if (matches.length === 0) return { found: false, message: 'Nessuna attività trovata con i criteri indicati.' };
    if (matches.length > 1) {
      return {
        found: false,
        ambiguous: true,
        candidates: matches.map((a) => ({ id: a.id, data: formatDateIt(a.data), descrizione: a.descrizione || a.tipo })),
      };
    }
    const act = matches[0];
    const actPres = presences.filter((p) => p.attivitaId === act.id);
    const byScout = new Map(actPres.map((p) => [p.esploratoreId, p]));
    const rows = scouts.map((s) => {
      const p = byScout.get(s.id);
      return {
        esploratore: `${s.nome || ''} ${s.cognome || ''}`.trim(),
        pattuglia: getScoutPattuglia(s),
        stato: p?.stato || 'NR',
        pagato: Boolean(p?.pagato),
        tipoPagamento: p?.tipoPagamento || null,
      };
    });
    const summary = {
      Presente: rows.filter((r) => r.stato === 'Presente').length,
      Assente: rows.filter((r) => r.stato === 'Assente').length,
      NR: rows.filter((r) => r.stato === 'NR').length,
      X: rows.filter((r) => r.stato === 'X').length,
      Pagati: rows.filter((r) => r.pagato).length,
    };
    return {
      found: true,
      attivita: { id: act.id, data: formatDateIt(act.data), tipo: act.tipo, descrizione: act.descrizione, costo: Number(act.costo || 0) },
      summary,
      rows,
    };
  }

  async function aggregatePresencesStats(args = {}) {
    const { scouts, activities, presences } = await ensureState();
    const targetYear = args.annoScout || getCurrentScoutYear();
    const actIds = new Set(activities.filter((a) => getScoutYear(a.data) === targetYear).map((a) => a.id));
    const pattFilter = norm(args.pattuglia);

    let stats = scouts
      .filter((s) => !pattFilter || norm(getScoutPattuglia(s)).includes(pattFilter))
      .map((s) => {
        const list = presences.filter((p) => p.esploratoreId === s.id && actIds.has(p.attivitaId));
        const rilevati = list.filter((p) => p.stato === 'Presente' || p.stato === 'Assente');
        const presenti = list.filter((p) => p.stato === 'Presente').length;
        const pct = rilevati.length > 0 ? Math.round((presenti / rilevati.length) * 100) : 0;
        return {
          id: s.id,
          nomeCompleto: `${s.nome || ''} ${s.cognome || ''}`.trim(),
          pattuglia: getScoutPattuglia(s),
          presenti,
          attivitaRilevate: rilevati.length,
          percentuale: pct,
        };
      });

    if (args.maxPct !== undefined && args.maxPct !== null) {
      stats = stats.filter((s) => s.percentuale <= Number(args.maxPct));
    }
    if (args.minPct !== undefined && args.minPct !== null) {
      stats = stats.filter((s) => s.percentuale >= Number(args.minPct));
    }
    stats.sort((a, b) => a.percentuale - b.percentuale);
    return { annoScout: targetYear, totaleAttivita: actIds.size, esploratori: stats };
  }

  async function queryPayments(args = {}) {
    const { scouts, activities, presences } = await ensureState();
    const targetYear = args.annoScout || getCurrentScoutYear();
    const paidActs = activities.filter((a) => {
      if (Number(a.costo || 0) <= 0) return false;
      if (args.dateHint) return matchDateHint(a.data, args.dateHint);
      return getScoutYear(a.data) === targetYear;
    });
    const scoutMap = new Map(scouts.map((s) => [s.id, s]));
    const items = [];
    let totaleAtteso = 0;
    let totaleIncassato = 0;

    for (const act of paidActs) {
      const costo = Number(act.costo || 0);
      const actPres = presences.filter((p) => p.attivitaId === act.id && p.stato === 'Presente');
      for (const p of actPres) {
        const s = scoutMap.get(p.esploratoreId);
        if (!s) continue;
        totaleAtteso += costo;
        if (p.pagato) totaleIncassato += costo;
        if (args.onlyUnpaid && p.pagato) continue;
        items.push({
          esploratore: `${s.nome || ''} ${s.cognome || ''}`.trim(),
          pattuglia: getScoutPattuglia(s),
          attivita: `${formatDateIt(act.data)} - ${act.descrizione || act.tipo}`,
          importo: costo,
          pagato: Boolean(p.pagato),
          tipoPagamento: p.tipoPagamento || null,
        });
      }
    }
    return {
      annoScout: targetYear,
      totaleAtteso,
      totaleIncassato,
      daIncassare: Math.max(0, totaleAtteso - totaleIncassato),
      voci: items.slice(0, 60),
    };
  }

  async function queryDeadlines(args = {}) {
    const [custom, state] = await Promise.all([
      DATA.getCustomDeadlines().catch(() => []),
      ensureState(),
    ]);
    const includeCompleted = Boolean(args.includeCompleted);
    const scadenze = (custom || [])
      .filter((d) => includeCompleted || !d.completata)
      .map((d) => ({
        id: d.id,
        titolo: d.titolo || d.nome || '',
        dataScadenza: formatDateIt(d.dataScadenza || d.data) || String(d.dataScadenza || ''),
        priorita: d.priorita || 'media',
        completata: Boolean(d.completata),
      }));

    const medicalIssues = state.scouts
      .map((s) => ({
        esploratore: `${s.nome || ''} ${s.cognome || ''}`.trim(),
        pattuglia: getScoutPattuglia(s),
        statoMedico: getScoutMedicalStatus(s),
      }))
      .filter((x) => x.statoMedico.status !== 'valid');

    return { scadenzePersonalizzate: scadenze, certificatiMediciDaVerificare: medicalIssues };
  }

  async function queryGaraStandings(args = {}) {
    const annoScout = args.annoScout || getCurrentScoutYear();
    const [patrolsRaw, categories, puntiRaw, state] = await Promise.all([
      DATA.getPatrols().catch(() => []),
      DATA.getGaraCategories(annoScout).catch(() => []),
      DATA.getGaraPunti(annoScout).catch(() => []),
      ensureState(),
    ]);

    const patrols = (patrolsRaw && patrolsRaw.length > 0) ? patrolsRaw : ['Aironi', 'Marmotte'];
    const totals = Object.fromEntries(patrols.map((p) => [p, 0]));
    const catFilter = norm(args.categoria);
    const pattFilter = norm(args.pattuglia);

    const filteredPunti = (puntiRaw || []).filter((entry) => {
      const pName = entry.pattuglia || '';
      if (pattFilter && !norm(pName).includes(pattFilter)) return false;
      if (catFilter && !norm(entry.categoriaNome || '').includes(catFilter)) return false;
      if (args.dateHint) {
        const act = state.activities.find((a) => a.id === entry.attivitaId);
        const rawDate = act?.data || entry.data;
        if (!matchDateHint(rawDate, args.dateHint)) return false;
      }
      return true;
    });

    for (const entry of (puntiRaw || [])) {
      const pName = entry.pattuglia || '';
      if (!pName) continue;
      totals[pName] = (totals[pName] || 0) + Number(entry.punti || 0);
    }

    const classifica = Object.entries(totals)
      .map(([pattuglia, totale]) => ({ pattuglia, totale }))
      .sort((a, b) => b.totale - a.totale);

    return {
      annoScout,
      classifica,
      categorie: (categories || []).map((c) => ({ id: c.id, nome: c.nome })),
      movimenti: filteredPunti.slice(0, 40).map((e) => ({
        pattuglia: e.pattuglia || '',
        categoria: e.categoriaNome || '',
        punti: Number(e.punti || 0),
        attivita: e.attivitaNome || formatDateIt(e.data),
        motivazione: e.motivazione || '',
      })),
    };
  }

  async function queryScorteAndBudgets(args = {}) {
    const scorte = await DATA.getScorte().catch(() => []);
    const q = norm(args.search);
    const filteredScorte = (scorte || [])
      .filter((item) => {
        if (q && !norm(`${item.nome || ''} ${item.lista || ''}`).includes(q)) return false;
        if (args.onlyLowStock) {
          return Number(item.quantita || 0) <= Number(item.quantitaMinima || 0);
        }
        return true;
      })
      .slice(0, 50)
      .map((item) => ({
        id: item.id,
        nome: item.nome || '',
        lista: item.lista || 'Generale',
        quantita: Number(item.quantita || 0),
        quantitaMinima: Number(item.quantitaMinima || 0),
        unita: item.unita || 'pz',
      }));

    let budget = null;
    if (args.activityQuery) {
      const { activities } = await ensureState();
      const actMatches = resolveActivity(activities, {
        dateHint: /\d/.test(args.activityQuery) ? args.activityQuery : '',
        search: args.activityQuery,
      });
      if (actMatches.length === 1) {
        budget = await DATA.getBudgetByActivity(actMatches[0].id).catch(() => null);
      }
    }

    return { scorte: filteredScorte, preventivo: budget };
  }

  // -------------------- TOOL ACTIONS (DIRECT IF UNAMBIGUOUS) --------------------

  async function executePresenceUpdate(args = {}) {
    const currentUser = getCurrentUser?.() || null;
    const { scouts, activities, presences } = await ensureState();

    const scoutMatches = args.scoutIdResolved
      ? scouts.filter((s) => s.id === args.scoutIdResolved)
      : resolveFuzzyList(args.scoutQuery, scouts, (s) => `${s.nome || ''} ${s.cognome || ''}`);

    if (scoutMatches.length === 0) {
      return { status: 'not_found', message: `Nessun esploratore trovato per "${args.scoutQuery}".` };
    }
    if (scoutMatches.length > 1) {
      return {
        status: 'ambiguous',
        field: 'scoutIdResolved',
        message: `Ho trovato ${scoutMatches.length} esploratori compatibili con "${args.scoutQuery}". Quale intendi?`,
        options: scoutMatches.map((s) => ({
          label: `${s.nome || ''} ${s.cognome || ''}`.trim() + (getScoutPattuglia(s) ? ` (${getScoutPattuglia(s)})` : ''),
          argsPatch: { scoutIdResolved: s.id },
        })),
      };
    }
    const scout = scoutMatches[0];

    const hint = args.activityDateOrQuery || '';
    const actMatches = args.activityIdResolved
      ? activities.filter((a) => a.id === args.activityIdResolved)
      : resolveActivity(activities, {
          dateHint: /\d/.test(hint) ? hint : '',
          search: !/\d/.test(hint) ? hint : '',
        });

    if (actMatches.length === 0) {
      return { status: 'not_found', message: `Nessuna attività trovata per "${hint || 'oggi'}".` };
    }
    if (actMatches.length > 1) {
      return {
        status: 'ambiguous',
        field: 'activityIdResolved',
        message: `Ho trovato ${actMatches.length} attività compatibili. Quale attività intendi?`,
        options: actMatches.map((a) => ({
          label: `${formatDateIt(a.data)} — ${a.descrizione || a.tipo}`,
          argsPatch: { activityIdResolved: a.id, scoutIdResolved: scout.id },
        })),
      };
    }
    const act = actMatches[0];

    const existing = presences.find((p) => p.esploratoreId === scout.id && p.attivitaId === act.id) || {};
    const prevStato = existing.stato || 'NR';
    const prevPagato = Boolean(existing.pagato);
    const prevTipo = existing.tipoPagamento || null;

    if (args.stato) {
      await DATA.updatePresence({ field: 'stato', value: args.stato, scoutId: scout.id, activityId: act.id }, currentUser);
    }
    if (args.pagato !== undefined && args.pagato !== null) {
      await DATA.updatePresence({ field: 'pagato', value: Boolean(args.pagato), scoutId: scout.id, activityId: act.id }, currentUser);
    }
    if (args.tipoPagamento) {
      await DATA.updatePresence({ field: 'tipoPagamento', value: args.tipoPagamento, scoutId: scout.id, activityId: act.id }, currentUser);
    }

    notifyUiUpdated('execute_presence_update');
    return {
      status: 'executed',
      summary: `${scout.nome} ${scout.cognome}: ${args.stato || 'aggiornato'} su "${act.descrizione || act.tipo}" (${formatDateIt(act.data)})`,
      undoSpec: {
        type: 'presence_restore',
        scoutId: scout.id,
        activityId: act.id,
        prevStato,
        prevPagato,
        prevTipo,
      },
    };
  }

  async function executeGaraPunti(args = {}) {
    const currentUser = getCurrentUser?.() || null;
    const { activities } = await ensureState();

    const hint = args.activityDateOrQuery || '';
    const actMatches = args.activityIdResolved
      ? activities.filter((a) => a.id === args.activityIdResolved)
      : resolveActivity(activities, {
          dateHint: /\d/.test(hint) ? hint : '',
          search: !/\d/.test(hint) ? hint : '',
        });

    if (actMatches.length === 0) {
      return { status: 'not_found', message: `Nessuna attività trovata per "${hint}".` };
    }
    if (actMatches.length > 1) {
      return {
        status: 'ambiguous',
        field: 'activityIdResolved',
        message: `Ho trovato ${actMatches.length} attività compatibili. Su quale vuoi assegnare i punti?`,
        options: actMatches.map((a) => ({
          label: `${formatDateIt(a.data)} — ${a.descrizione || a.tipo}`,
          argsPatch: { activityIdResolved: a.id },
        })),
      };
    }
    const act = actMatches[0];
    const annoScout = getScoutYear(act.data) || getCurrentScoutYear();

    const [patrolsRaw, categories] = await Promise.all([
      DATA.getPatrols().catch(() => []),
      DATA.getGaraCategories(annoScout).catch(() => []),
    ]);
    const patrols = (patrolsRaw && patrolsRaw.length > 0) ? patrolsRaw : ['Aironi', 'Marmotte'];

    const pattMatches = resolveFuzzyList(args.pattuglia, patrols, (p) => p);
    if (pattMatches.length === 0) {
      return { status: 'not_found', message: `Pattuglia "${args.pattuglia}" non trovata (disponibili: ${patrols.join(', ')}).` };
    }
    if (pattMatches.length > 1) {
      return {
        status: 'ambiguous',
        field: 'pattuglia',
        message: `Più pattuglie compatibili con "${args.pattuglia}". Quale intendi?`,
        options: pattMatches.map((p) => ({ label: p, argsPatch: { pattuglia: p, activityIdResolved: act.id } })),
      };
    }
    const pattuglia = pattMatches[0];

    const catMatches = args.categoriaIdResolved
      ? (categories || []).filter((c) => c.id === args.categoriaIdResolved)
      : resolveFuzzyList(args.categoria, categories || [], (c) => c.nome || '');

    if (catMatches.length === 0) {
      return {
        status: 'not_found',
        message: `Categoria Gara "${args.categoria}" non trovata per l'anno ${annoScout} (disponibili: ${(categories || []).map((c) => c.nome).join(', ') || 'nessuna'}).`,
      };
    }
    if (catMatches.length > 1) {
      return {
        status: 'ambiguous',
        field: 'categoriaIdResolved',
        message: `Ho trovato più categorie compatibili con "${args.categoria}". Quale intendi?`,
        options: catMatches.map((c) => ({
          label: c.nome,
          argsPatch: { categoriaIdResolved: c.id, activityIdResolved: act.id, pattuglia },
        })),
      };
    }
    const categoria = catMatches[0];
    const punti = Number(args.punti);
    const motivazione = String(args.motivo || '').trim() || `Assegnati via Maori AI (${act.descrizione || formatDateIt(act.data)})`;

    const entry = {
      pattuglia,
      attivitaId: act.id,
      attivitaNome: act.descrizione || act.tipo || formatDateIt(act.data),
      categoriaId: categoria.id,
      categoriaNome: categoria.nome,
      punti,
      motivazione,
      data: formatDateIso(act.data) || formatDateIso(new Date()),
      annoScout,
    };

    const createdIds = await DATA.addGaraPunti([entry], currentUser);
    notifyUiUpdated('execute_gara_punti');

    const createdId = Array.isArray(createdIds) ? createdIds[0] : (typeof createdIds === 'string' ? createdIds : null);
    return {
      status: 'executed',
      summary: `${punti >= 0 ? '+' : ''}${punti} punti in "${categoria.nome}" alla pattuglia ${pattuglia} (${formatDateIt(act.data)} — ${act.descrizione || act.tipo})`,
      undoSpec: createdId ? { type: 'gara_punti_delete', id: createdId } : null,
    };
  }

  async function executeDeadlineAdd(args = {}) {
    const currentUser = getCurrentUser?.() || null;
    const rawDate = String(args.dataScadenza || '').trim();
    let isoDate = rawDate;
    const dmy = rawDate.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/);
    if (dmy) {
      const dd = dmy[1].padStart(2, '0');
      const mm = dmy[2].padStart(2, '0');
      const yyyy = dmy[3] ? (dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]) : String(new Date().getFullYear());
      isoDate = `${yyyy}-${mm}-${dd}`;
    }

    const newId = await DATA.addCustomDeadline({
      titolo: String(args.titolo || '').trim(),
      dataScadenza: isoDate,
      descrizione: String(args.descrizione || '').trim(),
      priorita: args.priorita || 'media',
      completata: false,
    }, currentUser);

    notifyUiUpdated('execute_deadline_add');
    return {
      status: 'executed',
      summary: `Scadenza "${args.titolo}" aggiunta per il ${isoDate}`,
      undoSpec: newId ? { type: 'deadline_delete', id: newId } : null,
    };
  }

  async function executeScortaUpdate(args = {}) {
    const currentUser = getCurrentUser?.() || null;
    const scorte = await DATA.getScorte().catch(() => []);
    const matches = args.itemIdResolved
      ? scorte.filter((s) => s.id === args.itemIdResolved)
      : resolveFuzzyList(args.itemQuery, scorte, (s) => s.nome || '');

    if (matches.length === 0) {
      return { status: 'not_found', message: `Articolo "${args.itemQuery}" non trovato in magazzino.` };
    }
    if (matches.length > 1) {
      return {
        status: 'ambiguous',
        field: 'itemIdResolved',
        message: `Ho trovato ${matches.length} articoli compatibili con "${args.itemQuery}". Quale intendi?`,
        options: matches.map((s) => ({
          label: `${s.nome} (${s.quantita || 0} ${s.unita || 'pz'})`,
          argsPatch: { itemIdResolved: s.id },
        })),
      };
    }

    const item = matches[0];
    const prevQty = Number(item.quantita || 0);
    const nextQty = args.quantitaAssoluta !== undefined && args.quantitaAssoluta !== null
      ? Math.max(0, Number(args.quantitaAssoluta))
      : Math.max(0, prevQty + Number(args.quantitaDelta || 0));

    await DATA.updateScorta(item.id, { quantita: nextQty }, currentUser);
    notifyUiUpdated('execute_scorta_update');
    return {
      status: 'executed',
      summary: `Scorta "${item.nome}" aggiornata: ${prevQty} -> ${nextQty} ${item.unita || 'pz'}`,
      undoSpec: { type: 'scorta_restore', id: item.id, prevQty },
    };
  }

  async function undoAction(undoSpec) {
    if (!undoSpec || !undoSpec.type) return false;
    const currentUser = getCurrentUser?.() || null;
    if (undoSpec.type === 'presence_restore') {
      await DATA.updatePresence({ field: 'stato', value: undoSpec.prevStato, scoutId: undoSpec.scoutId, activityId: undoSpec.activityId }, currentUser);
      await DATA.updatePresence({ field: 'pagato', value: undoSpec.prevPagato, scoutId: undoSpec.scoutId, activityId: undoSpec.activityId }, currentUser);
      await DATA.updatePresence({ field: 'tipoPagamento', value: undoSpec.prevTipo, scoutId: undoSpec.scoutId, activityId: undoSpec.activityId }, currentUser);
    } else if (undoSpec.type === 'gara_punti_delete' && undoSpec.id) {
      await DATA.deleteGaraPunti(undoSpec.id, currentUser);
    } else if (undoSpec.type === 'deadline_delete' && undoSpec.id) {
      await DATA.deleteCustomDeadline(undoSpec.id, currentUser);
    } else if (undoSpec.type === 'scorta_restore' && undoSpec.id) {
      await DATA.updateScorta(undoSpec.id, { quantita: undoSpec.prevQty }, currentUser);
    } else {
      return false;
    }
    notifyUiUpdated('undo');
    return true;
  }

  async function runToolCall(name, args) {
    switch (name) {
      case 'query_scouts': return await queryScouts(args);
      case 'get_scout_detail': return await getScoutDetail(args);
      case 'query_activities': return await queryActivities(args);
      case 'get_activity_presences': return await getActivityPresences(args);
      case 'aggregate_presences_stats': return await aggregatePresencesStats(args);
      case 'query_payments': return await queryPayments(args);
      case 'query_deadlines': return await queryDeadlines(args);
      case 'query_gara_standings': return await queryGaraStandings(args);
      case 'query_scorte_and_budgets': return await queryScorteAndBudgets(args);
      case 'execute_presence_update': return await executePresenceUpdate(args);
      case 'execute_gara_punti': return await executeGaraPunti(args);
      case 'execute_deadline_add': return await executeDeadlineAdd(args);
      case 'execute_scorta_update': return await executeScortaUpdate(args);
      default: return { error: `Tool sconosciuto: ${name}` };
    }
  }

  return { runToolCall, undoAction };
}
