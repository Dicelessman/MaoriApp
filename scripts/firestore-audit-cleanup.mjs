#!/usr/bin/env node
/**
 * Script monouso di audit, backup e pulizia dei campi legacy su Firestore (MaoriApp2).
 *
 * Prerequisiti (una tantum, senza sporcare package.json):
 *   npm install --no-save firebase-admin
 *
 * Autenticazione:
 *   PowerShell:
 *     $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\percorso\serviceAccountKey.json"
 *   oppure flag:
 *     --key C:\percorso\serviceAccountKey.json
 *
 * Modalità d'uso:
 *   node scripts/firestore-audit-cleanup.mjs --audit
 *   node scripts/firestore-audit-cleanup.mjs --backup
 *   node scripts/firestore-audit-cleanup.mjs --dry-run
 *   node scripts/firestore-audit-cleanup.mjs --apply --confirm
 *
 * Opzioni utili:
 *   --collection <nome>          Limita audit/dry-run/apply a una sola collezione (es. scouts)
 *   --include-gara-squadriglia   Include la migrazione/rimozione di `squadriglia` in `gara_punti`
 *   --skip-backup                Salta il backup automatico prima di --apply (sconsigliato)
 *   --out <dir>                  Directory di output per backup e report (default: ./backups)
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

// ============== Configurazione schema conosciuto (da firestore.rules / scout2.js) ==============

const KNOWN_COLLECTIONS = [
  'scouts',
  'staff',
  'activities',
  'presences',
  'auditLogs',
  'comments',
  'activity-templates',
  'budgets',
  'configuration',
  'user-preferences',
  'fcm-tokens',
  'in-app-notifications',
  'scadenze',
  'scorte',
  'liste_scorte',
  'gara_categories',
  'gara_punti',
  'access_requests',
  'ricette',
  'menu',
  'alimenti',
];

const READONLY_COLLECTIONS = new Set(['auditLogs']);

const CANONICAL_FIELDS = {
  scouts: new Set([
    'id', 'uid', 'nome', 'cognome',
    'anag_dob', 'anag_sesso', 'anag_cf', 'anag_indirizzo', 'anag_citta', 'anag_email', 'anag_telefono',
    'ct_g1_nome', 'ct_g1_tel', 'ct_g1_email', 'ct_g2_nome', 'ct_g2_tel', 'ct_g2_email',
    'san_gruppo', 'san_allergie', 'san_intolleranze', 'san_patologie', 'san_disabilita',
    'san_disabilita_note', 'san_farmaci', 'san_vaccinazioni', 'ct_med_nome', 'ct_med_tel',
    'san_cert', 'san_cert_scadenza', 'san_altro',
    'pv_promessa', 'pv_vcp_cp', 'pv_giglio_data', 'pv_giglio_note', 'pv_pattuglia', 'pv_note',
    'pv_traccia1', 'pv_traccia2', 'pv_traccia3',
    'pv_traccia1_note', 'pv_traccia2_note', 'pv_traccia3_note',
    'pv_sfida_bianca_1', 'pv_sfida_bianca_2', 'pv_sfida_bianca_3',
    'pv_sfida_io_1', 'pv_sfida_io_1_data', 'pv_sfida_io_2', 'pv_sfida_io_2_data', 'pv_sfida_io_3', 'pv_sfida_io_3_data',
    'pv_sfida_al_1', 'pv_sfida_al_1_data', 'pv_sfida_al_2', 'pv_sfida_al_2_data', 'pv_sfida_al_3', 'pv_sfida_al_3_data',
    'pv_sfida_mt_1', 'pv_sfida_mt_1_data', 'pv_sfida_mt_2', 'pv_sfida_mt_2_data', 'pv_sfida_mt_3', 'pv_sfida_mt_3_data',
    'specialita',
    'ev_ce1', 'ev_ce2', 'ev_ce3', 'ev_ce4', 'ev_ccp',
    'ev_tc1', 'ev_tc2', 'ev_tc3', 'ev_tc4', 'ev_jam', 'ev_note',
    'doc_quota1', 'doc_quota2', 'doc_quota3', 'doc_quota4',
    'doc_iscr', 'doc_priv', 'doc_san', 'doc_liberatoria', 'doc_note',
    'idCngei', 'tesseraCngei', 'cngei_traccia1_id', 'cngei_traccia2_id', 'cngei_traccia3_id',
    'approvedBy', 'approvedAt', 'createdAt', 'updatedAt',
  ]),
  gara_punti: new Set([
    'id', 'pattuglia', 'attivitaId', 'attivitaNome', 'categoriaId', 'categoriaNome',
    'punti', 'motivazione', 'data', 'annoScout', 'assegnatoDa', 'createdAt', 'updatedAt',
  ]),
  staff: new Set(['id', 'uid', 'nome', 'cognome', 'email', 'ruolo', 'approvedBy', 'approvedAt', 'createdAt', 'updatedAt']),
  activities: new Set(['id', 'tipo', 'data', 'dataFine', 'descrizione', 'costo', 'oraInizio', 'oraFine', 'idMeetingCngei', 'cngei_sync_date', 'createdAt', 'updatedAt']),
  presences: new Set(['id', 'esploratoreId', 'attivitaId', 'stato', 'pagato', 'tipoPagamento', 'createdAt', 'updatedAt']),
};

const CANONICAL_SPECIALITA_KEYS = new Set(['nome', 'ottenuta', 'data', 'note', 'cngei_id', 'idCngei']);

// Regole per riconoscere chiavi legacy note
const LEGACY_SCOUT_INTERMEDIATE_RE = /^pv_sfida_(re|im)_[123](_data)?$/;
const LEGACY_SCOUT_CHECKBOX_RE = /^pv_(io|re|im)_[123][1234]$/;

const DIR_MAP = [
  { dir: 'io', oldDir: 'io', prefix: 'IO' },
  { dir: 'al', oldDir: 're', prefix: 'AL' },
  { dir: 'mt', oldDir: 'im', prefix: 'MT' },
];
const PASSI = ['1', '2', '3'];

// ============== Parsing argomenti CLI ==============

function parseArgs(argv) {
  const args = {
    mode: 'audit',
    confirm: false,
    skipBackup: false,
    includeGaraSquadriglia: false,
    collection: null,
    key: null,
    out: path.resolve(process.cwd(), 'backups'),
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--audit') args.mode = 'audit';
    else if (a === '--backup') args.mode = 'backup';
    else if (a === '--dry-run') args.mode = 'dry-run';
    else if (a === '--apply') args.mode = 'apply';
    else if (a === '--confirm') args.confirm = true;
    else if (a === '--skip-backup') args.skipBackup = true;
    else if (a === '--include-gara-squadriglia') args.includeGaraSquadriglia = true;
    else if (a === '--collection') args.collection = argv[++i];
    else if (a === '--key') args.key = argv[++i];
    else if (a === '--out') args.out = path.resolve(process.cwd(), argv[++i]);
    else if (a === '--help' || a === '-h') {
      console.log('Uso: node scripts/firestore-audit-cleanup.mjs [--audit|--backup|--dry-run|--apply --confirm] [--collection <nome>] [--key <serviceAccount.json>] [--include-gara-squadriglia] [--skip-backup] [--out <dir>]');
      process.exit(0);
    }
  }
  return args;
}

// ============== Serializzazione valori Firestore ==============

function serializeValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val !== 'object') return val;
  if (typeof val.toDate === 'function') {
    return { __type: 'Timestamp', iso: val.toDate().toISOString() };
  }
  if (val instanceof Date) {
    return { __type: 'Date', iso: val.toISOString() };
  }
  if (typeof val.latitude === 'number' && typeof val.longitude === 'number' && Object.keys(val).length === 2) {
    return { __type: 'GeoPoint', latitude: val.latitude, longitude: val.longitude };
  }
  if (Buffer.isBuffer(val)) {
    return { __type: 'Bytes', base64: val.toString('base64') };
  }
  if (typeof val.path === 'string' && typeof val.id === 'string' && typeof val.firestore === 'object') {
    return { __type: 'DocumentReference', path: val.path };
  }
  if (Array.isArray(val)) return val.map(serializeValue);
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = serializeValue(v);
  return out;
}

function valueType(val) {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (Array.isArray(val)) return 'array';
  if (typeof val === 'object' && typeof val.toDate === 'function') return 'Timestamp';
  if (val instanceof Date) return 'Date';
  return typeof val;
}

function timestampSlug() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isLegacyScoutField(key) {
  return LEGACY_SCOUT_INTERMEDIATE_RE.test(key) || LEGACY_SCOUT_CHECKBOX_RE.test(key);
}

function classifyField(collectionName, key) {
  if (collectionName === 'scouts' && isLegacyScoutField(key)) return 'legacy-noto';
  if (collectionName === 'gara_punti' && key === 'squadriglia') return 'legacy-noto';
  const schema = CANONICAL_FIELDS[collectionName];
  if (!schema) return 'non-mappato';
  return schema.has(key) ? 'canonico' : 'sconosciuto';
}

// ============== Logica di migrazione/pulizia ==============

function planScoutUpdate(docId, data) {
  const setUpdates = {};
  const deleteKeys = [];
  const reasons = [];

  for (const passo of PASSI) {
    for (const { dir, oldDir, prefix } of DIR_MAP) {
      const codeKey = `pv_sfida_${dir}_${passo}`;
      const dataKey = `pv_sfida_${dir}_${passo}_data`;
      const hasCanonicalCode = isNonEmptyString(data[codeKey]);
      const hasCanonicalData = data[dataKey] !== undefined && data[dataKey] !== null && data[dataKey] !== '';

      // 1) Formato intermedio: pv_sfida_re_1 / pv_sfida_im_1 (+ _data)
      if (oldDir !== dir) {
        const interCodeKey = `pv_sfida_${oldDir}_${passo}`;
        const interDataKey = `pv_sfida_${oldDir}_${passo}_data`;

        if (interCodeKey in data) {
          const raw = data[interCodeKey];
          if (!hasCanonicalCode && isNonEmptyString(raw)) {
            const migrated = raw.replace('-RE-', '-AL-').replace('-IM-', '-MT-');
            setUpdates[codeKey] = migrated;
            reasons.push(`${interCodeKey}="${raw}" -> ${codeKey}="${migrated}"`);
          }
          deleteKeys.push(interCodeKey);
        }

        if (interDataKey in data) {
          const rawDate = data[interDataKey];
          if (!hasCanonicalData && rawDate !== undefined && rawDate !== null && rawDate !== '' && !(dataKey in setUpdates)) {
            setUpdates[dataKey] = rawDate;
            reasons.push(`${interDataKey} -> ${dataKey}`);
          }
          deleteKeys.push(interDataKey);
        }
      }

      // 2) Formato più vecchio: oggetti checkbox pv_{io|re|im}_{passo}{1..4}
      let pickedFromCheckbox = false;
      for (let i = 1; i <= 4; i++) {
        const oldBoxKey = `pv_${oldDir}_${passo}${i}`;
        if (oldBoxKey in data) {
          const oldObj = data[oldBoxKey];
          if (!hasCanonicalCode && !(codeKey in setUpdates) && !pickedFromCheckbox && oldObj && oldObj.done) {
            const migrated = `${passo}-${prefix}-${i}`;
            setUpdates[codeKey] = migrated;
            reasons.push(`${oldBoxKey}.done -> ${codeKey}="${migrated}"`);
            if (!hasCanonicalData && !(dataKey in setUpdates) && oldObj.data) {
              setUpdates[dataKey] = oldObj.data;
              reasons.push(`${oldBoxKey}.data -> ${dataKey}`);
            }
            pickedFromCheckbox = true;
          }
          deleteKeys.push(oldBoxKey);
        }
      }
    }
  }

  // Eventuali altre chiavi che corrispondono ai pattern legacy
  for (const key of Object.keys(data)) {
    if (isLegacyScoutField(key) && !deleteKeys.includes(key)) {
      deleteKeys.push(key);
    }
  }

  const uniqueDeletes = [...new Set(deleteKeys)].filter((k) => !(k in setUpdates));
  if (Object.keys(setUpdates).length === 0 && uniqueDeletes.length === 0) return null;

  return {
    collection: 'scouts',
    id: docId,
    label: `${data.cognome || ''} ${data.nome || ''}`.trim() || docId,
    setUpdates,
    deleteKeys: uniqueDeletes,
    reasons,
  };
}

function planGaraPuntiUpdate(docId, data, includeGaraSquadriglia) {
  if (!includeGaraSquadriglia) return null;
  if (!('squadriglia' in data)) return null;

  const setUpdates = {};
  const reasons = [];
  if (!isNonEmptyString(data.pattuglia) && isNonEmptyString(data.squadriglia)) {
    setUpdates.pattuglia = data.squadriglia.trim();
    reasons.push(`squadriglia="${data.squadriglia}" -> pattuglia`);
  }

  return {
    collection: 'gara_punti',
    id: docId,
    label: docId,
    setUpdates,
    deleteKeys: ['squadriglia'],
    reasons,
  };
}

// ============== Inizializzazione Firebase Admin ==============

async function initAdmin(keyPath) {
  let appMod;
  let fsMod;
  try {
    appMod = await import('firebase-admin/app');
    fsMod = await import('firebase-admin/firestore');
  } catch {
    console.error('\n[ERRORE] Il pacchetto `firebase-admin` non è installato.');
    console.error('Esegui una sola volta (senza modificare package.json):');
    console.error('  npm install --no-save firebase-admin\n');
    process.exit(1);
  }

  const { initializeApp, cert, getApps, deleteApp } = appMod;
  const { getFirestore, FieldValue } = fsMod;
  const resolvedKey = keyPath ? path.resolve(process.cwd(), keyPath) : process.env.GOOGLE_APPLICATION_CREDENTIALS;

  if (resolvedKey) {
    if (!fs.existsSync(resolvedKey)) {
      console.error(`\n[ERRORE] File service account non trovato: ${resolvedKey}\n`);
      process.exit(1);
    }
    const serviceAccount = JSON.parse(fs.readFileSync(resolvedKey, 'utf8'));
    for (const existing of getApps()) {
      await deleteApp(existing);
    }
    const app = initializeApp({
      credential: cert(serviceAccount),
      projectId: serviceAccount.project_id,
    });
    return { app, db: getFirestore(app), FieldValue };
  } else {
    console.error('\n[ERRORE] Nessuna credenziale trovata.');
    console.error('Imposta GOOGLE_APPLICATION_CREDENTIALS oppure passa --key <percorso-serviceAccount.json>');
    console.error('(Puoi scaricarla da Firebase Console -> Impostazioni progetto -> Account di servizio -> Genera nuova chiave privata)\n');
    process.exit(1);
  }
}

async function listTargetCollections(db, onlyCollection) {
  if (onlyCollection) return [onlyCollection];
  const discovered = (await db.listCollections()).map((c) => c.id);
  return [...new Set([...KNOWN_COLLECTIONS, ...discovered])];
}

// ============== Operazioni ==============

async function runBackup(db, collections, outDir) {
  ensureDir(outDir);
  const backupData = {
    createdAt: new Date().toISOString(),
    collections: {},
  };

  let totalDocs = 0;
  for (const colName of collections) {
    const snap = await db.collection(colName).get();
    if (snap.empty) continue;
    backupData.collections[colName] = {};
    for (const docSnap of snap.docs) {
      backupData.collections[colName][docSnap.id] = serializeValue(docSnap.data());
      totalDocs++;
    }
  }

  const filePath = path.join(outDir, `firestore-backup-${timestampSlug()}.json`);
  fs.writeFileSync(filePath, JSON.stringify(backupData, null, 2), 'utf8');
  console.log(`\n[BACKUP] Salvati ${totalDocs} documenti da ${Object.keys(backupData.collections).length} collezioni in:\n  ${filePath}\n`);
  return filePath;
}

async function runAudit(db, collections, outDir) {
  ensureDir(outDir);
  const report = {
    createdAt: new Date().toISOString(),
    collections: {},
  };

  console.log('\n=== AUDIT READ-ONLY FIRESTORE ===\n');
  for (const colName of collections) {
    const snap = await db.collection(colName).get();
    const fieldStats = new Map();
    const specialitaKeys = new Map();

    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      for (const [k, v] of Object.entries(data)) {
        if (!fieldStats.has(k)) {
          fieldStats.set(k, { count: 0, types: new Set(), status: classifyField(colName, k) });
        }
        const entry = fieldStats.get(k);
        entry.count++;
        entry.types.add(valueType(v));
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

    if (snap.empty) {
      console.log(`- ${colName}: 0 documenti`);
      report.collections[colName] = { docCount: 0, fields: {} };
      continue;
    }

    const fieldsObj = {};
    const anomalies = [];
    for (const [k, info] of [...fieldStats.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const types = [...info.types].sort();
      fieldsObj[k] = { count: info.count, types, status: info.status };
      if (info.status === 'legacy-noto' || info.status === 'sconosciuto') {
        anomalies.push({ key: k, count: info.count, types: types.join('|'), status: info.status });
      }
    }

    console.log(`\n## ${colName} (${snap.size} documenti, ${fieldStats.size} campi)`);
    if (anomalies.length === 0) {
      console.log('   Nessun campo legacy o sconosciuto.');
    } else {
      for (const a of anomalies) {
        console.log(`   [${a.status.toUpperCase()}] ${a.key} -> ${a.count} doc (${a.types})`);
      }
    }

    if (colName === 'scouts' && specialitaKeys.size > 0) {
      const extraSpec = [...specialitaKeys.entries()].filter(([k]) => !CANONICAL_SPECIALITA_KEYS.has(k));
      if (extraSpec.length > 0) {
        console.log('   [SPECIALITA[] EXTRA] ' + extraSpec.map(([k, c]) => `${k} (${c})`).join(', '));
      }
    }

    report.collections[colName] = {
      docCount: snap.size,
      fields: fieldsObj,
      ...(colName === 'scouts' ? { specialitaKeys: Object.fromEntries(specialitaKeys) } : {}),
    };
  }

  const filePath = path.join(outDir, `firestore-audit-${timestampSlug()}.json`);
  fs.writeFileSync(filePath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n[AUDIT] Report completo salvato in:\n  ${filePath}\n`);
}

async function buildCleanupPlan(db, collections, includeGaraSquadriglia) {
  const plans = [];

  for (const colName of collections) {
    if (READONLY_COLLECTIONS.has(colName)) continue;
    if (colName !== 'scouts' && colName !== 'gara_punti') continue;

    const snap = await db.collection(colName).get();
    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      let plan = null;
      if (colName === 'scouts') {
        plan = planScoutUpdate(docSnap.id, data);
      } else if (colName === 'gara_punti') {
        plan = planGaraPuntiUpdate(docSnap.id, data, includeGaraSquadriglia);
      }
      if (plan) plans.push(plan);
    }
  }

  return plans;
}

async function runDryRunOrApply(db, FieldValue, collections, args) {
  const plans = await buildCleanupPlan(db, collections, args.includeGaraSquadriglia);

  const totalDeletes = plans.reduce((sum, p) => sum + p.deleteKeys.length, 0);
  const totalMigrations = plans.reduce((sum, p) => sum + Object.keys(p.setUpdates).length, 0);

  console.log(`\n=== ${args.mode === 'apply' ? 'APPLY' : 'DRY-RUN'} PULIZIA FIRESTORE ===`);
  console.log(`Documenti coinvolti: ${plans.length}`);
  console.log(`Campi da migrare/scrivere: ${totalMigrations}`);
  console.log(`Campi legacy da eliminare: ${totalDeletes}`);

  if (plans.length === 0) {
    console.log('\nNessun campo legacy da rimuovere con le regole attuali.\n');
    return;
  }

  for (const p of plans.slice(0, 25)) {
    console.log(`\n- ${p.collection}/${p.id} (${p.label})`);
    if (p.reasons.length > 0) console.log(`  Migrazioni: ${p.reasons.join('; ')}`);
    if (p.deleteKeys.length > 0) console.log(`  Delete:     ${p.deleteKeys.join(', ')}`);
  }
  if (plans.length > 25) {
    console.log(`\n... e altri ${plans.length - 25} documenti nel report JSON.`);
  }

  ensureDir(args.out);
  const serializedPlans = plans.map((p) => ({
    ...p,
    setUpdates: serializeValue(p.setUpdates),
  }));
  const reportPath = path.join(args.out, `firestore-${args.mode}-${timestampSlug()}.json`);
  fs.writeFileSync(reportPath, JSON.stringify({ createdAt: new Date().toISOString(), plans: serializedPlans }, null, 2), 'utf8');
  console.log(`\nReport salvato in:\n  ${reportPath}`);

  if (args.mode === 'dry-run') {
    console.log('\nNessuna scrittura eseguita. Per applicare: aggiungi `--apply --confirm`.\n');
    return;
  }

  if (!args.confirm) {
    console.log('\n[BLOCCATO] Per sicurezza `--apply` richiede anche `--confirm`.\n');
    return;
  }

  if (!args.skipBackup) {
    await runBackup(db, collections, args.out);
  }

  const BATCH_LIMIT = 400;
  let committed = 0;
  for (let i = 0; i < plans.length; i += BATCH_LIMIT) {
    const chunk = plans.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const p of chunk) {
      const ref = db.collection(p.collection).doc(p.id);
      const payload = { ...p.setUpdates };
      for (const dk of p.deleteKeys) {
        payload[dk] = FieldValue.delete();
      }
      batch.update(ref, payload);
    }
    await batch.commit();
    committed += chunk.length;
    console.log(`[APPLY] Commit batch: ${committed}/${plans.length} documenti aggiornati`);
  }

  console.log(`\n[COMPLETATO] Aggiornati ${committed} documenti.\n`);
}

// ============== Esportazioni per eventuale UI locale ==============

export {
  KNOWN_COLLECTIONS,
  READONLY_COLLECTIONS,
  CANONICAL_FIELDS,
  CANONICAL_SPECIALITA_KEYS,
  serializeValue,
  valueType,
  classifyField,
  planScoutUpdate,
  planGaraPuntiUpdate,
  initAdmin,
  listTargetCollections,
  runBackup,
  runAudit,
  buildCleanupPlan,
  timestampSlug,
  ensureDir,
};

// ============== Main (solo se eseguito da CLI) ==============

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { db, FieldValue } = await initAdmin(args.key);
  const collections = await listTargetCollections(db, args.collection);

  if (args.mode === 'backup') {
    await runBackup(db, collections, args.out);
  } else if (args.mode === 'audit') {
    await runAudit(db, collections, args.out);
  } else {
    await runDryRunOrApply(db, FieldValue, collections, args);
  }
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error('\n[ERRORE FATALE]', err?.message || err);
    process.exit(1);
  });
}
