#!/usr/bin/env node
/**
 * Interfaccia grafica locale (solo 127.0.0.1) per audit, backup e pulizia Firestore.
 *
 * Avvio:
 *   node scripts/firestore-cleanup-ui.mjs
 *
 * Opzioni:
 *   --port <numero>              Porta locale (default: 4177)
 *   --key <serviceAccount.json>  Precarica la chiave service account
 *   --no-open                    Non aprire automaticamente il browser
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { exec } from 'node:child_process';
import {
  READONLY_COLLECTIONS,
  CANONICAL_SPECIALITA_KEYS,
  serializeValue,
  valueType,
  classifyField,
  buildCleanupPlan,
  listTargetCollections,
  timestampSlug,
  ensureDir,
} from './firestore-audit-cleanup.mjs';

const DEFAULT_PORT = 4177;
const OUT_DIR = path.resolve(process.cwd(), 'backups');

let session = {
  admin: null,
  db: null,
  FieldValue: null,
  projectId: null,
  keySource: null,
};

function parseCliArgs(argv) {
  const opts = { port: DEFAULT_PORT, key: null, open: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port') opts.port = Number(argv[++i]) || DEFAULT_PORT;
    else if (argv[i] === '--key') opts.key = argv[++i];
    else if (argv[i] === '--no-open') opts.open = false;
  }
  return opts;
}

function findLocalKeyCandidates() {
  try {
    const files = fs.readdirSync(process.cwd());
    return files.filter(
      (f) => f.endsWith('.json') && (f.includes('serviceAccount') || f.includes('firebase-adminsdk'))
    );
  } catch {
    return [];
  }
}

async function connectWithServiceAccount(serviceAccount, sourceLabel) {
  let appMod;
  let fsMod;
  try {
    appMod = await import('firebase-admin/app');
    fsMod = await import('firebase-admin/firestore');
  } catch {
    throw new Error(
      'Pacchetto `firebase-admin` non installato. Esegui: npm install --no-save firebase-admin'
    );
  }
  const { initializeApp, cert, getApps, deleteApp } = appMod;
  const { getFirestore, FieldValue } = fsMod;

  if (!serviceAccount?.project_id || !serviceAccount?.private_key || !serviceAccount?.client_email) {
    throw new Error('JSON service account non valido (mancano project_id, client_email o private_key).');
  }

  // Reinizializza in modo pulito se si cambia progetto/chiave
  for (const existing of getApps()) {
    await deleteApp(existing);
  }

  const app = initializeApp({
    credential: cert(serviceAccount),
    projectId: serviceAccount.project_id,
  });

  session = {
    admin: app,
    db: getFirestore(app),
    FieldValue,
    projectId: serviceAccount.project_id,
    keySource: sourceLabel,
  };
  return { projectId: session.projectId, keySource: session.keySource };
}

function ensureConnected() {
  if (!session.db) throw new Error('Collega prima una chiave Service Account.');
}

async function doBackup(onlyCollection = null) {
  ensureConnected();
  ensureDir(OUT_DIR);
  const collections = await listTargetCollections(session.db, onlyCollection || null);
  const backupData = { createdAt: new Date().toISOString(), projectId: session.projectId, collections: {} };
  let totalDocs = 0;

  for (const colName of collections) {
    const snap = await session.db.collection(colName).get();
    if (snap.empty) continue;
    backupData.collections[colName] = {};
    for (const docSnap of snap.docs) {
      backupData.collections[colName][docSnap.id] = serializeValue(docSnap.data());
      totalDocs++;
    }
  }

  const fileName = `firestore-backup-${timestampSlug()}.json`;
  const filePath = path.join(OUT_DIR, fileName);
  fs.writeFileSync(filePath, JSON.stringify(backupData, null, 2), 'utf8');
  return {
    fileName,
    filePath,
    collectionsCount: Object.keys(backupData.collections).length,
    totalDocs,
  };
}

async function doAudit(onlyCollection = null) {
  ensureConnected();
  ensureDir(OUT_DIR);
  const collections = await listTargetCollections(session.db, onlyCollection || null);
  const resultCollections = [];
  let totalDocs = 0;
  let totalLegacy = 0;
  let totalUnknown = 0;

  for (const colName of collections) {
    const snap = await session.db.collection(colName).get();
    const fieldStats = new Map();
    const specialitaKeys = new Map();

    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      for (const [k, v] of Object.entries(data)) {
        if (!fieldStats.has(k)) {
          fieldStats.set(k, {
            key: k,
            count: 0,
            types: new Set(),
            status: classifyField(colName, k),
            sample: undefined,
          });
        }
        const entry = fieldStats.get(k);
        entry.count++;
        entry.types.add(valueType(v));
        if (entry.sample === undefined && v !== null && v !== '') {
          const sv = serializeValue(v);
          const s = typeof sv === 'string' ? sv : JSON.stringify(sv);
          entry.sample = s.length > 90 ? s.slice(0, 87) + '…' : s;
        }
      }

      if (colName === 'scouts' && Array.isArray(data.specialita)) {
        for (const sp of data.specialita) {
          if (sp && typeof sp === 'object') {
            for (const sk of Object.keys(sp)) {
              specialitaKeys.set(sk, (specialitaKeys.get(sk) || 0) + 1);
            }
          }
        }
      }
    }

    const fields = [...fieldStats.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((f) => {
        if (f.status === 'legacy-noto') totalLegacy++;
        if (f.status === 'sconosciuto') totalUnknown++;
        return {
          key: f.key,
          count: f.count,
          types: [...f.types].sort(),
          status: f.status,
          sample: f.sample ?? '',
        };
      });

    const extraSpecialita =
      colName === 'scouts'
        ? [...specialitaKeys.entries()]
            .filter(([k]) => !CANONICAL_SPECIALITA_KEYS.has(k))
            .map(([key, count]) => ({ key, count }))
        : [];

    totalDocs += snap.size;
    resultCollections.push({
      name: colName,
      docCount: snap.size,
      readonly: READONLY_COLLECTIONS.has(colName),
      fields,
      extraSpecialita,
    });
  }

  const fileName = `firestore-audit-${timestampSlug()}.json`;
  const filePath = path.join(OUT_DIR, fileName);
  fs.writeFileSync(
    filePath,
    JSON.stringify({ createdAt: new Date().toISOString(), projectId: session.projectId, collections: resultCollections }, null, 2),
    'utf8'
  );

  return {
    fileName,
    filePath,
    summary: {
      collectionsWithDocs: resultCollections.filter((c) => c.docCount > 0).length,
      totalDocs,
      totalLegacy,
      totalUnknown,
    },
    collections: resultCollections,
  };
}

async function buildCombinedPlan({ onlyCollection, includeGaraSquadriglia, customDeletes }) {
  ensureConnected();
  const collections = await listTargetCollections(session.db, onlyCollection || null);
  const basePlans = await buildCleanupPlan(session.db, collections, Boolean(includeGaraSquadriglia));

  // Unisci eventuali campi extra selezionati manualmente dall'utente nell'Audit
  const planMap = new Map();
  for (const p of basePlans) {
    planMap.set(`${p.collection}/${p.id}`, { ...p, deleteKeys: [...p.deleteKeys], reasons: [...p.reasons] });
  }

  const extraEntries = Array.isArray(customDeletes) ? customDeletes : [];
  if (extraEntries.length > 0) {
    const byCol = new Map();
    for (const item of extraEntries) {
      if (!item?.collection || !item?.key) continue;
      if (READONLY_COLLECTIONS.has(item.collection)) continue;
      if (onlyCollection && item.collection !== onlyCollection) continue;
      if (!byCol.has(item.collection)) byCol.set(item.collection, new Set());
      byCol.get(item.collection).add(item.key);
    }

    for (const [colName, keySet] of byCol.entries()) {
      const snap = await session.db.collection(colName).get();
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        const found = [...keySet].filter((k) => k in data);
        if (found.length === 0) continue;
        const mapKey = `${colName}/${docSnap.id}`;
        if (!planMap.has(mapKey)) {
          planMap.set(mapKey, {
            collection: colName,
            id: docSnap.id,
            label: `${data.cognome || ''} ${data.nome || ''}`.trim() || docSnap.id,
            setUpdates: {},
            deleteKeys: [],
            reasons: [],
          });
        }
        const entry = planMap.get(mapKey);
        for (const fk of found) {
          if (!entry.deleteKeys.includes(fk) && !(fk in entry.setUpdates)) {
            entry.deleteKeys.push(fk);
            entry.reasons.push(`Rimozione manuale campo "${fk}"`);
          }
        }
      }
    }
  }

  return [...planMap.values()].filter(
    (p) => Object.keys(p.setUpdates).length > 0 || p.deleteKeys.length > 0
  );
}

async function doApply({ onlyCollection, includeGaraSquadriglia, customDeletes, selectedDocKeys, runBackupFirst }) {
  ensureConnected();
  let backup = null;
  if (runBackupFirst !== false) {
    backup = await doBackup(null);
  }

  const allPlans = await buildCombinedPlan({ onlyCollection, includeGaraSquadriglia, customDeletes });
  const selectedSet = Array.isArray(selectedDocKeys) && selectedDocKeys.length > 0 ? new Set(selectedDocKeys) : null;
  const plans = selectedSet ? allPlans.filter((p) => selectedSet.has(`${p.collection}/${p.id}`)) : allPlans;

  const BATCH_LIMIT = 400;
  let updatedDocs = 0;
  let deletedFields = 0;
  let migratedFields = 0;

  for (let i = 0; i < plans.length; i += BATCH_LIMIT) {
    const chunk = plans.slice(i, i + BATCH_LIMIT);
    const batch = session.db.batch();
    for (const p of chunk) {
      const ref = session.db.collection(p.collection).doc(p.id);
      const payload = { ...p.setUpdates };
      migratedFields += Object.keys(p.setUpdates).length;
      for (const dk of p.deleteKeys) {
        payload[dk] = session.FieldValue.delete();
        deletedFields++;
      }
      batch.update(ref, payload);
    }
    await batch.commit();
    updatedDocs += chunk.length;
  }

  ensureDir(OUT_DIR);
  const logFile = `firestore-apply-${timestampSlug()}.json`;
  const logPath = path.join(OUT_DIR, logFile);
  fs.writeFileSync(
    logPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        projectId: session.projectId,
        backupFile: backup?.fileName || null,
        updatedDocs,
        migratedFields,
        deletedFields,
        plans: plans.map((p) => ({ ...p, setUpdates: serializeValue(p.setUpdates) })),
      },
      null,
      2
    ),
    'utf8'
  );

  return { updatedDocs, migratedFields, deletedFields, backup, logFile, logPath };
}

// ============== HTTP Helpers ==============

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Payload troppo grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON non valido'));
      }
    });
    req.on('error', reject);
  });
}

// ============== HTML UI (self-contained, italiano) ==============

const HTML_PAGE = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MaoriApp2 — Pulizia Firestore</title>
<style>
  :root {
    --bg: #0f172a;
    --panel: #1e293b;
    --panel-2: #0b1220;
    --border: #334155;
    --text: #e2e8f0;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --accent-2: #0ea5e9;
    --ok: #22c55e;
    --warn: #f59e0b;
    --danger: #ef4444;
    --badge-bg: #1e293b;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.45;
  }
  .wrap { max-width: 1200px; margin: 0 auto; padding: 20px; }
  header {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 12px; padding-bottom: 16px; border-bottom: 1px solid var(--border); margin-bottom: 20px;
  }
  h1 { margin: 0; font-size: 1.35rem; letter-spacing: -0.01em; }
  .subtitle { color: var(--muted); font-size: 0.9rem; margin-top: 2px; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px;
    border-radius: 999px; font-size: 0.8rem; font-weight: 600;
    border: 1px solid var(--border); background: var(--panel);
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
  .dot.on { background: var(--ok); box-shadow: 0 0 8px var(--ok); }
  .card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    padding: 16px; margin-bottom: 16px;
  }
  .card h2 { margin: 0 0 10px 0; font-size: 1.02rem; display: flex; align-items: center; gap: 8px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .kpi {
    background: var(--panel-2); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px;
  }
  .kpi .lbl { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi .val { font-size: 1.55rem; font-weight: 700; margin-top: 2px; }
  .val.warn { color: var(--warn); }
  .val.danger { color: var(--danger); }
  .val.ok { color: var(--ok); }
  .val.accent { color: var(--accent); }
  button {
    appearance: none; border: 1px solid var(--border); background: #273549; color: var(--text);
    padding: 8px 14px; border-radius: 8px; font-weight: 600; font-size: 0.88rem;
    cursor: pointer; transition: 0.15s ease;
  }
  button:hover:not(:disabled) { border-color: var(--accent); background: #304157; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--accent-2); border-color: var(--accent); color: #062033; }
  button.primary:hover:not(:disabled) { background: var(--accent); }
  button.danger { background: #991b1b; border-color: #ef4444; color: #fff; }
  button.danger:hover:not(:disabled) { background: #b91c1c; }
  button.ghost { background: transparent; }
  button.tab { border-radius: 999px; padding: 5px 12px; font-size: 0.8rem; }
  button.tab.active { background: var(--accent); color: #062033; border-color: var(--accent); }
  input[type="text"], select {
    background: var(--panel-2); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; padding: 8px 10px; font-size: 0.88rem;
  }
  input[type="file"] { font-size: 0.82rem; color: var(--muted); }
  label.chk { display: inline-flex; align-items: center; gap: 6px; font-size: 0.85rem; color: var(--text); cursor: pointer; }
  .table-wrap { overflow-x: auto; max-height: 460px; border: 1px solid var(--border); border-radius: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
  thead th {
    position: sticky; top: 0; background: #162033; text-align: left;
    padding: 9px 10px; border-bottom: 1px solid var(--border); color: var(--muted); font-weight: 600;
  }
  tbody td { padding: 8px 10px; border-bottom: 1px solid #263449; vertical-align: top; }
  tbody tr:hover { background: rgba(56,189,248,0.06); }
  code { background: var(--panel-2); padding: 1px 5px; border-radius: 5px; font-size: 0.82em; color: #bae6fd; }
  .badge {
    display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 0.72rem; font-weight: 700;
    text-transform: uppercase;
  }
  .badge.legacy-noto { background: rgba(239,68,68,0.2); color: #fca5a5; border: 1px solid rgba(239,68,68,0.45); }
  .badge.sconosciuto { background: rgba(245,158,11,0.2); color: #fcd34d; border: 1px solid rgba(245,158,11,0.45); }
  .badge.canonico { background: rgba(34,197,94,0.16); color: #86efac; border: 1px solid rgba(34,197,94,0.35); }
  .badge.non-mappato { background: rgba(148,163,184,0.16); color: #cbd5e1; border: 1px solid rgba(148,163,184,0.3); }
  .toast {
    padding: 10px 14px; border-radius: 9px; font-size: 0.88rem; margin-bottom: 14px;
    border: 1px solid var(--border); background: var(--panel-2); display: none;
  }
  .toast.show { display: block; }
  .toast.ok { border-color: rgba(34,197,94,0.5); color: #bbf7d0; }
  .toast.err { border-color: rgba(239,68,68,0.6); color: #fecaca; }
  .toast.warn { border-color: rgba(245,158,11,0.55); color: #fde68a; }
  .muted { color: var(--muted); font-size: 0.82rem; }
  .hidden { display: none !important; }
  .step-num {
    display: inline-flex; align-items: center; justify-content: center;
    width: 22px; height: 22px; border-radius: 50%; background: var(--accent-2);
    color: #062033; font-weight: 800; font-size: 0.78rem;
  }
  .modal-bg {
    position: fixed; inset: 0; background: rgba(0,0,0,0.68);
    display: flex; align-items: center; justify-content: center; padding: 16px; z-index: 50;
  }
  .modal {
    background: var(--panel); border: 1px solid var(--border); border-radius: 14px;
    max-width: 520px; width: 100%; padding: 20px;
  }
  .modal h3 { margin: 0 0 8px 0; }
  .spinner {
    display: inline-block; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.25);
    border-top-color: #fff; border-radius: 50%; animation: spin 0.7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>MaoriApp2 — Pulizia Firestore</h1>
      <div class="subtitle">Strumento locale (solo 127.0.0.1) per backup, audit campi legacy, anteprima diff e rimozione sicura</div>
    </div>
    <div class="pill">
      <span id="connDot" class="dot"></span>
      <span id="connText">Non connesso</span>
    </div>
  </header>

  <div id="statusBar" class="toast"></div>

  <!-- STEP 0: Connessione -->
  <section class="card">
    <h2><span class="step-num">0</span> Collega chiave Service Account</h2>
    <div class="row" style="margin-bottom:8px;">
      <input type="file" id="keyFileInput" accept=".json,application/json" />
      <span class="muted">oppure percorso locale:</span>
      <input type="text" id="keyPathInput" placeholder="es. .\serviceAccountKey.json" style="min-width:260px;flex:1;" />
      <button id="btnConnectPath" class="primary">Connetti</button>
    </div>
    <div id="localKeysHint" class="muted"></div>
  </section>

  <!-- Azioni principali -->
  <section class="card">
    <h2><span class="step-num">1</span> Azioni rapide</h2>
    <div class="row" style="margin-bottom:12px;">
      <label class="muted">Collezione:
        <select id="colFilter">
          <option value="">Tutte le collezioni</option>
        </select>
      </label>
      <label class="chk">
        <input type="checkbox" id="chkGara" />
        Includi <code>gara_punti.squadriglia → pattuglia</code>
      </label>
      <label class="chk">
        <input type="checkbox" id="chkAutoBackup" checked />
        Backup automatico prima di Applica
      </label>
    </div>
    <div class="row">
      <button id="btnBackup" disabled>1. Backup JSON</button>
      <button id="btnAudit" class="primary" disabled>2. Esegui Audit DB</button>
      <button id="btnDryRun" disabled>3. Anteprima Pulizia (Dry-Run)</button>
      <button id="btnApplyOpen" class="danger" disabled>4. Applica Pulizia…</button>
      <span id="busyIndicator" class="hidden row muted"><span class="spinner"></span> Operazione in corso…</span>
    </div>
    <div id="customDeletesInfo" class="muted" style="margin-top:10px;"></div>
  </section>

  <!-- KPI -->
  <div id="kpiRow" class="grid-4 hidden">
    <div class="kpi"><div class="lbl">Collezioni non vuote</div><div id="kpiCols" class="val accent">0</div></div>
    <div class="kpi"><div class="lbl">Documenti totali</div><div id="kpiDocs" class="val">0</div></div>
    <div class="kpi"><div class="lbl">Campi legacy noti</div><div id="kpiLegacy" class="val danger">0</div></div>
    <div class="kpi"><div class="lbl">Campi sconosciuti</div><div id="kpiUnknown" class="val warn">0</div></div>
  </div>

  <!-- RISULTATI AUDIT -->
  <section id="auditSection" class="card hidden">
    <div class="row" style="justify-content:space-between;margin-bottom:10px;">
      <h2 style="margin:0;"><span class="step-num">2</span> Risultati Audit</h2>
      <div class="row">
        <button class="tab active" data-filter="issues">Solo problemi</button>
        <button class="tab" data-filter="legacy-noto">Legacy noti</button>
        <button class="tab" data-filter="sconosciuto">Sconosciuti</button>
        <button class="tab" data-filter="canonico">Canonici</button>
        <button class="tab" data-filter="all">Tutti</button>
        <input type="text" id="auditSearch" placeholder="Cerca campo o collezione…" />
      </div>
    </div>
    <p class="muted" style="margin-top:0;">
      Puoi spuntare eventuali campi <b>sconosciuti</b> nella prima colonna per includerli nella rimozione in <i>Anteprima Pulizia</i> (le collezioni read-only come <code>auditLogs</code> sono protette).
    </p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th style="width:40px;">Del</th>
            <th>Collezione</th>
            <th>Campo</th>
            <th>Stato</th>
            <th style="width:80px;">Doc</th>
            <th>Tipi</th>
            <th>Esempio valore</th>
          </tr>
        </thead>
        <tbody id="auditBody"></tbody>
      </table>
    </div>
  </section>

  <!-- RISULTATI DRY-RUN -->
  <section id="dryRunSection" class="card hidden">
    <div class="row" style="justify-content:space-between;margin-bottom:10px;">
      <h2 style="margin:0;"><span class="step-num">3</span> Anteprima Pulizia (Dry-Run)</h2>
      <div class="row">
        <span id="drySummary" class="muted"></span>
        <button id="btnSelectAllPlans" class="ghost">Seleziona tutti</button>
        <button id="btnSelectNonePlans" class="ghost">Deseleziona tutti</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th style="width:40px;">✓</th>
            <th>Documento</th>
            <th>Migrazioni (nuovi valori)</th>
            <th>Campi da eliminare</th>
          </tr>
        </thead>
        <tbody id="dryBody"></tbody>
      </table>
    </div>
  </section>
</div>

<!-- Modal conferma Apply -->
<div id="confirmModal" class="modal-bg hidden">
  <div class="modal">
    <h3>Conferma applicazione su Firestore</h3>
    <p id="confirmText" class="muted" style="font-size:0.92rem;color:var(--text);"></p>
    <div class="row" style="justify-content:flex-end;margin-top:16px;">
      <button id="btnConfirmCancel">Annulla</button>
      <button id="btnConfirmGo" class="danger">Sì, applica ora</button>
    </div>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);

const state = {
  connected: false,
  auditData: null,
  auditFilter: 'issues',
  customDeletes: new Map(), // key: "col::field" -> { collection, key }
  dryPlans: [],
  selectedPlanKeys: new Set(),
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function showToast(msg, kind = 'ok') {
  const el = $('statusBar');
  el.className = 'toast show ' + kind;
  el.innerHTML = msg;
}

function setBusy(busy) {
  $('busyIndicator').classList.toggle('hidden', !busy);
  ['btnBackup','btnAudit','btnDryRun','btnApplyOpen','btnConnectPath'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    if (busy) el.disabled = true;
    else el.disabled = !state.connected && id !== 'btnConnectPath';
  });
  if (!busy && state.connected) {
    $('btnApplyOpen').disabled = state.dryPlans.length === 0;
  }
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Errore richiesta HTTP ' + res.status);
  return data;
}

function updateConnUI(info) {
  state.connected = Boolean(info?.connected);
  $('connDot').classList.toggle('on', state.connected);
  $('connText').textContent = state.connected ? 'Connesso: ' + info.projectId : 'Non connesso';
  ['btnBackup','btnAudit','btnDryRun'].forEach((id) => $(id).disabled = !state.connected);
  $('btnApplyOpen').disabled = !state.connected || state.dryPlans.length === 0;

  if (info?.localKeys?.length) {
    $('localKeysHint').innerHTML = 'Chiavi trovate nella cartella progetto: ' +
      info.localKeys.map((k) => '<code>' + esc(k) + '</code>').join(', ');
    if (!$('keyPathInput').value) $('keyPathInput').value = info.localKeys[0];
  }
}

function updateCustomDeletesInfo() {
  const n = state.customDeletes.size;
  if (n === 0) {
    $('customDeletesInfo').textContent = '';
    return;
  }
  const list = [...state.customDeletes.values()].map((x) => '<code>' + esc(x.collection + '.' + x.key) + '</code>').join(', ');
  $('customDeletesInfo').innerHTML = 'Campi extra selezionati per rimozione (' + n + '): ' + list +
    ' — <button class="ghost" style="padding:2px 8px;font-size:0.76rem;" onclick="clearCustomDeletes()">Azzera</button>';
}

window.clearCustomDeletes = () => {
  state.customDeletes.clear();
  updateCustomDeletesInfo();
  renderAuditTable();
};

function renderAuditTable() {
  if (!state.auditData) return;
  const q = $('auditSearch').value.trim().toLowerCase();
  const colSel = $('colFilter').value;
  const filter = state.auditFilter;
  const rows = [];

  for (const col of state.auditData.collections) {
    if (colSel && col.name !== colSel) continue;
    for (const f of col.fields) {
      if (filter === 'issues' && f.status !== 'legacy-noto' && f.status !== 'sconosciuto') continue;
      if (filter !== 'all' && filter !== 'issues' && f.status !== filter) continue;
      if (q && !f.key.toLowerCase().includes(q) && !col.name.toLowerCase().includes(q)) continue;

      const cKey = col.name + '::' + f.key;
      const canSelect = !col.readonly && f.status !== 'legacy-noto';
      const checked = state.customDeletes.has(cKey) ? 'checked' : '';
      rows.push(
        '<tr>' +
          '<td>' + (canSelect
            ? '<input type="checkbox" class="audit-del-chk" data-col="' + esc(col.name) + '" data-key="' + esc(f.key) + '" ' + checked + ' />'
            : (f.status === 'legacy-noto' ? '<span class="muted" title="Già gestito in automatico">auto</span>' : '—')) +
          '</td>' +
          '<td><code>' + esc(col.name) + '</code></td>' +
          '<td><code>' + esc(f.key) + '</code></td>' +
          '<td><span class="badge ' + esc(f.status) + '">' + esc(f.status) + '</span></td>' +
          '<td>' + f.count + '/' + col.docCount + '</td>' +
          '<td class="muted">' + esc(f.types.join(', ')) + '</td>' +
          '<td class="muted" style="max-width:300px;word-break:break-word;">' + esc(f.sample) + '</td>' +
        '</tr>'
      );
    }
  }

  $('auditBody').innerHTML = rows.length
    ? rows.join('')
    : '<tr><td colspan="7" class="muted" style="text-align:center;padding:18px;">Nessun campo trovato con questo filtro.</td></tr>';

  document.querySelectorAll('.audit-del-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      const col = chk.dataset.col;
      const key = chk.dataset.key;
      const mapKey = col + '::' + key;
      if (chk.checked) state.customDeletes.set(mapKey, { collection: col, key });
      else state.customDeletes.delete(mapKey);
      updateCustomDeletesInfo();
    });
  });
}

function renderDryRunTable() {
  const plans = state.dryPlans;
  const delTotal = plans.reduce((s, p) => s + p.deleteKeys.length, 0);
  const migTotal = plans.reduce((s, p) => s + Object.keys(p.setUpdates).length, 0);
  $('drySummary').textContent = plans.length + ' documenti • ' + migTotal + ' migrazioni • ' + delTotal + ' campi da eliminare';
  $('dryRunSection').classList.remove('hidden');

  if (plans.length === 0) {
    $('dryBody').innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center;padding:18px;">Nessun campo legacy da rimuovere con le opzioni selezionate.</td></tr>';
    $('btnApplyOpen').disabled = true;
    return;
  }

  $('btnApplyOpen').disabled = false;
  $('dryBody').innerHTML = plans.map((p) => {
    const pk = p.collection + '/' + p.id;
    const checked = state.selectedPlanKeys.has(pk) ? 'checked' : '';
    const migs = Object.entries(p.setUpdates).map(([k, v]) => '<div><code>' + esc(k) + '</code> = ' + esc(typeof v === 'string' ? v : JSON.stringify(v)) + '</div>').join('');
    const dels = p.deleteKeys.map((k) => '<code>' + esc(k) + '</code>').join(' ');
    return '<tr>' +
      '<td><input type="checkbox" class="plan-chk" data-pk="' + esc(pk) + '" ' + checked + ' /></td>' +
      '<td><code>' + esc(pk) + '</code><div class="muted">' + esc(p.label) + '</div></td>' +
      '<td>' + (migs || '<span class="muted">—</span>') + '</td>' +
      '<td style="max-width:420px;">' + (dels || '<span class="muted">—</span>') + '</td>' +
    '</tr>';
  }).join('');

  document.querySelectorAll('.plan-chk').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) state.selectedPlanKeys.add(chk.dataset.pk);
      else state.selectedPlanKeys.delete(chk.dataset.pk);
    });
  });
}

// Eventi UI
$('btnConnectPath').addEventListener('click', async () => {
  const keyPath = $('keyPathInput').value.trim();
  if (!keyPath) return showToast('Inserisci il percorso della chiave JSON oppure scegli il file.', 'warn');
  setBusy(true);
  try {
    const res = await api('/api/connect', { method: 'POST', body: JSON.stringify({ keyPath }) });
    updateConnUI({ connected: true, projectId: res.projectId });
    showToast('Connesso al progetto <b>' + esc(res.projectId) + '</b>.', 'ok');
  } catch (e) {
    showToast('Errore connessione: ' + esc(e.message), 'err');
  } finally {
    setBusy(false);
  }
});

$('keyFileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  setBusy(true);
  try {
    const text = await file.text();
    const serviceAccount = JSON.parse(text);
    const res = await api('/api/connect', { method: 'POST', body: JSON.stringify({ serviceAccount, sourceLabel: file.name }) });
    updateConnUI({ connected: true, projectId: res.projectId });
    showToast('Connesso in memoria al progetto <b>' + esc(res.projectId) + '</b> (file non salvato su disco).', 'ok');
  } catch (err) {
    showToast('Errore caricamento file JSON: ' + esc(err.message), 'err');
  } finally {
    setBusy(false);
  }
});

$('btnBackup').addEventListener('click', async () => {
  setBusy(true);
  try {
    const res = await api('/api/backup', { method: 'POST', body: JSON.stringify({ collection: $('colFilter').value || null }) });
    showToast('Backup completato: <b>' + res.totalDocs + '</b> documenti da ' + res.collectionsCount + ' collezioni salvati in <code>' + esc(res.filePath) + '</code>', 'ok');
  } catch (e) {
    showToast('Errore backup: ' + esc(e.message), 'err');
  } finally {
    setBusy(false);
  }
});

$('btnAudit').addEventListener('click', async () => {
  setBusy(true);
  try {
    const res = await api('/api/audit', { method: 'POST', body: JSON.stringify({ collection: $('colFilter').value || null }) });
    state.auditData = res;
    $('kpiRow').classList.remove('hidden');
    $('auditSection').classList.remove('hidden');
    $('kpiCols').textContent = res.summary.collectionsWithDocs;
    $('kpiDocs').textContent = res.summary.totalDocs;
    $('kpiLegacy').textContent = res.summary.totalLegacy;
    $('kpiUnknown').textContent = res.summary.totalUnknown;

    const currentVal = $('colFilter').value;
    $('colFilter').innerHTML = '<option value="">Tutte le collezioni</option>' +
      res.collections.map((c) => '<option value="' + esc(c.name) + '">' + esc(c.name) + ' (' + c.docCount + ')</option>').join('');
    $('colFilter').value = currentVal;

    renderAuditTable();
    showToast('Audit completato: trovati <b>' + res.summary.totalLegacy + '</b> campi legacy noti e <b>' + res.summary.totalUnknown + '</b> sconosciuti. Report in <code>' + esc(res.fileName) + '</code>.', 'ok');
  } catch (e) {
    showToast('Errore audit: ' + esc(e.message), 'err');
  } finally {
    setBusy(false);
  }
});

$('btnDryRun').addEventListener('click', async () => {
  setBusy(true);
  try {
    const payload = {
      collection: $('colFilter').value || null,
      includeGaraSquadriglia: $('chkGara').checked,
      customDeletes: [...state.customDeletes.values()],
    };
    const res = await api('/api/dry-run', { method: 'POST', body: JSON.stringify(payload) });
    state.dryPlans = res.plans;
    state.selectedPlanKeys = new Set(res.plans.map((p) => p.collection + '/' + p.id));
    renderDryRunTable();
    showToast('Anteprima pronta: <b>' + res.plans.length + '</b> documenti da aggiornare (nessuna scrittura effettuata).', 'ok');
  } catch (e) {
    showToast('Errore anteprima: ' + esc(e.message), 'err');
  } finally {
    setBusy(false);
  }
});

$('btnSelectAllPlans').addEventListener('click', () => {
  state.selectedPlanKeys = new Set(state.dryPlans.map((p) => p.collection + '/' + p.id));
  renderDryRunTable();
});
$('btnSelectNonePlans').addEventListener('click', () => {
  state.selectedPlanKeys.clear();
  renderDryRunTable();
});

$('btnApplyOpen').addEventListener('click', () => {
  const n = state.selectedPlanKeys.size;
  if (n === 0) return showToast('Seleziona almeno un documento da aggiornare.', 'warn');
  const autoBkp = $('chkAutoBackup').checked;
  $('confirmText').innerHTML =
    'Stai per modificare <b>' + n + ' documenti</b> su Firestore (' + esc($('connText').textContent) + ').<br/><br/>' +
    (autoBkp ? 'Verrà creato prima un <b>backup JSON completo</b> in <code>backups/</code>.' : '<b>Attenzione:</b> backup automatico disattivato!');
  $('confirmModal').classList.remove('hidden');
});

$('btnConfirmCancel').addEventListener('click', () => $('confirmModal').classList.add('hidden'));

$('btnConfirmGo').addEventListener('click', async () => {
  $('confirmModal').classList.add('hidden');
  setBusy(true);
  try {
    const payload = {
      collection: $('colFilter').value || null,
      includeGaraSquadriglia: $('chkGara').checked,
      customDeletes: [...state.customDeletes.values()],
      selectedDocKeys: [...state.selectedPlanKeys],
      runBackupFirst: $('chkAutoBackup').checked,
    };
    const res = await api('/api/apply', { method: 'POST', body: JSON.stringify(payload) });
    state.dryPlans = [];
    state.selectedPlanKeys.clear();
    renderDryRunTable();
    showToast(
      'Pulizia completata! <b>' + res.updatedDocs + '</b> doc aggiornati • <b>' + res.migratedFields + '</b> migrazioni • <b>' + res.deletedFields + '</b> campi eliminati.' +
      (res.backup ? '<br/>Backup salvato: <code>' + esc(res.backup.fileName) + '</code>' : ''),
      'ok'
    );
  } catch (e) {
    showToast('Errore durante applicazione: ' + esc(e.message), 'err');
  } finally {
    setBusy(false);
  }
});

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.auditFilter = btn.dataset.filter;
    renderAuditTable();
  });
});
$('auditSearch').addEventListener('input', renderAuditTable);
$('colFilter').addEventListener('change', renderAuditTable);

// Stato iniziale
(async () => {
  try {
    const info = await api('/api/status');
    updateConnUI(info);
  } catch {}
})();
</script>
</body>
</html>`;

// ============== Avvio server locale ==============

function openBrowser(url) {
  if (process.platform === 'win32') exec(`start "" "${url}"`);
  else if (process.platform === 'darwin') exec(`open "${url}"`);
  else exec(`xdg-open "${url}"`);
}

async function start() {
  const opts = parseCliArgs(process.argv.slice(2));

  if (opts.key) {
    const resolved = path.resolve(process.cwd(), opts.key);
    const sa = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    await connectWithServiceAccount(sa, opts.key);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${opts.port}`);

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(HTML_PAGE);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/status') {
        sendJson(res, 200, {
          connected: Boolean(session.db),
          projectId: session.projectId,
          keySource: session.keySource,
          localKeys: findLocalKeyCandidates(),
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/connect') {
        const body = await readJsonBody(req);
        if (body.serviceAccount) {
          const info = await connectWithServiceAccount(body.serviceAccount, body.sourceLabel || 'upload-memoria');
          sendJson(res, 200, info);
          return;
        }
        if (body.keyPath) {
          const resolved = path.resolve(process.cwd(), body.keyPath);
          if (!fs.existsSync(resolved)) {
            sendJson(res, 400, { error: `File non trovato: ${resolved}` });
            return;
          }
          const sa = JSON.parse(fs.readFileSync(resolved, 'utf8'));
          const info = await connectWithServiceAccount(sa, body.keyPath);
          sendJson(res, 200, info);
          return;
        }
        sendJson(res, 400, { error: 'Specifica un file JSON o un percorso valido.' });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/backup') {
        const body = await readJsonBody(req);
        const result = await doBackup(body.collection || null);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/audit') {
        const body = await readJsonBody(req);
        const result = await doAudit(body.collection || null);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/dry-run') {
        const body = await readJsonBody(req);
        const plans = await buildCombinedPlan({
          onlyCollection: body.collection || null,
          includeGaraSquadriglia: body.includeGaraSquadriglia,
          customDeletes: body.customDeletes,
        });
        sendJson(res, 200, {
          plans: plans.map((p) => ({ ...p, setUpdates: serializeValue(p.setUpdates) })),
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/apply') {
        const body = await readJsonBody(req);
        const result = await doApply({
          onlyCollection: body.collection || null,
          includeGaraSquadriglia: body.includeGaraSquadriglia,
          customDeletes: body.customDeletes,
          selectedDocKeys: body.selectedDocKeys,
          runBackupFirst: body.runBackupFirst,
        });
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { error: 'Endpoint non trovato' });
    } catch (err) {
      sendJson(res, 500, { error: err?.message || String(err) });
    }
  });

  server.listen(opts.port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${opts.port}`;
    console.log(`\n[MaoriApp2] Interfaccia pulizia Firestore avviata su ${url}`);
    console.log('Premi Ctrl+C per chiudere.\n');
    if (opts.open) openBrowser(url);
  });
}

start().catch((err) => {
  console.error('\n[ERRORE FATALE]', err?.message || err);
  process.exit(1);
});
