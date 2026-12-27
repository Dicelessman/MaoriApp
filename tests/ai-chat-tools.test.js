import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createAiDataTools } from '../js/services/ai-data-tools.js';

function makeMockData() {
  const state = {
    scouts: [
      { id: 's1', nome: 'Andrea', cognome: 'Rossi', pattuglia: 'Aironi', certMedicoStato: 'valido' },
      { id: 's2', nome: 'Luca', cognome: 'Bianchi', pattuglia: 'Marmotte', certMedicoStato: 'scaduto' },
      { id: 's3', nome: 'Andrea', cognome: 'Verdi', pattuglia: 'Marmotte', certMedicoStato: 'valido' },
    ],
    staff: [{ id: 'st1', nome: 'Davide', cognome: 'Rossi', ruolo: 'CR' }],
    activities: [
      { id: 'a1', tipo: 'Riunione', data: new Date('2026-11-12T15:00:00Z'), descrizione: 'Riunione tecnica nodi', costo: 0 },
      { id: 'a2', tipo: 'Uscita', data: new Date('2026-11-22T08:00:00Z'), descrizione: 'Uscita autunnale', costo: 15 },
    ],
    presences: [
      { esploratoreId: 's1', attivitaId: 'a1', stato: 'NR', pagato: false },
      { esploratoreId: 's2', attivitaId: 'a1', stato: 'Assente', pagato: false },
      { esploratoreId: 's2', attivitaId: 'a2', stato: 'Presente', pagato: false },
    ],
  };

  const garaCategories = [
    { id: 'cat_stile', nome: 'Stile', annoScout: '2026/2027' },
    { id: 'cat_giochi', nome: 'Giochi', annoScout: '2026/2027' },
  ];
  const garaPunti = [
    { id: 'gp1', pattuglia: 'Aironi', categoriaNome: 'Giochi', punti: 5, annoScout: '2026/2027' },
  ];
  const scorte = [
    { id: 'sc1', nome: 'Corda 10m', lista: 'Materiale', quantita: 2, quantitaMinima: 3, unita: 'pz' },
  ];

  return {
    state,
    garaPunti,
    scorte,
    DATA: {
      loadAll: vi.fn(async () => state),
      updatePresence: vi.fn(async ({ field, value, scoutId, activityId }) => {
        const p = state.presences.find((x) => x.esploratoreId === scoutId && x.attivitaId === activityId);
        if (p) p[field] = value;
      }),
      getPatrols: vi.fn(async () => ['Aironi', 'Marmotte']),
      getGaraCategories: vi.fn(async () => garaCategories),
      getGaraPunti: vi.fn(async () => garaPunti),
      addGaraPunti: vi.fn(async (entries) => {
        const ids = [];
        entries.forEach((e, i) => {
          const id = `gp_new_${i}`;
          garaPunti.push({ id, ...e });
          ids.push(id);
        });
        return ids;
      }),
      deleteGaraPunti: vi.fn(async (id) => {
        const idx = garaPunti.findIndex((x) => x.id === id);
        if (idx >= 0) garaPunti.splice(idx, 1);
      }),
      getCustomDeadlines: vi.fn(async () => []),
      addCustomDeadline: vi.fn(async () => 'dl_1'),
      deleteCustomDeadline: vi.fn(async () => {}),
      getScorte: vi.fn(async () => scorte),
      updateScorta: vi.fn(async (id, updates) => {
        const item = scorte.find((s) => s.id === id);
        if (item && updates.quantita !== undefined) item.quantita = updates.quantita;
      }),
      getBudgetByActivity: vi.fn(async () => null),
    },
  };
}

describe('Maori AI Data Tools', () => {
  let ctx;
  let tools;

  beforeEach(() => {
    ctx = makeMockData();
    tools = createAiDataTools({
      DATA: ctx.DATA,
      UI: { renderCurrentPage: vi.fn() },
      getCurrentUser: () => ({ email: 'cr@maori.it', uid: 'u1' }),
    });
  });

  it('disambigua automaticamente quando ci sono due esploratori "Andrea"', async () => {
    const res = await tools.runToolCall('execute_presence_update', {
      scoutQuery: 'Andrea',
      stato: 'Presente',
      activityDateOrQuery: '12/11',
    });
    expect(res.status).toBe('ambiguous');
    expect(res.options).toHaveLength(2);
    expect(ctx.DATA.updatePresence).not.toHaveBeenCalled();

    // Dopo la scelta dell'utente esegue subito
    const resolved = await tools.runToolCall('execute_presence_update', {
      scoutQuery: 'Andrea',
      stato: 'Presente',
      activityDateOrQuery: '12/11',
      ...res.options[0].argsPatch,
    });
    expect(resolved.status).toBe('executed');
    expect(ctx.DATA.updatePresence).toHaveBeenCalledWith(
      { field: 'stato', value: 'Presente', scoutId: 's1', activityId: 'a1' },
      expect.objectContaining({ email: 'cr@maori.it' })
    );
  });

  it('assegna direttamente 3 punti in Stile agli Aironi (anche con typo "Airono") per il 12/11 e supporta undo', async () => {
    const res = await tools.runToolCall('execute_gara_punti', {
      pattuglia: 'Airono',
      categoria: 'Stile',
      punti: 3,
      activityDateOrQuery: '12/11',
    });
    expect(res.status).toBe('executed');
    expect(res.summary).toContain('Aironi');
    expect(res.summary).toContain('Stile');
    expect(ctx.garaPunti).toHaveLength(2);
    expect(ctx.garaPunti[1].punti).toBe(3);

    const undone = await tools.undoAction(res.undoSpec);
    expect(undone).toBe(true);
    expect(ctx.garaPunti).toHaveLength(1);
  });

  it('aggrega classifica gara, presenze e pagamenti', async () => {
    const gara = await tools.runToolCall('query_gara_standings', { annoScout: '2026/2027' });
    expect(gara.classifica[0]).toEqual({ pattuglia: 'Aironi', totale: 5 });

    const stats = await tools.runToolCall('aggregate_presences_stats', { annoScout: '2026/2027', maxPct: 60 });
    expect(stats.esploratori.some((e) => e.nomeCompleto === 'Luca Bianchi')).toBe(true);

    const pay = await tools.runToolCall('query_payments', { annoScout: '2026/2027', onlyUnpaid: true });
    expect(pay.daIncassare).toBe(15);
    expect(pay.voci).toHaveLength(1);
  });

  it('legge i campi reali di Firestore (pv_pattuglia, pv_vcp_cp, Passi, sfide, specialità, contatti, sanitarie)', async () => {
    ctx.state.scouts.push({
      id: 's_real',
      nome: 'Elena',
      cognome: 'Neri',
      pv_pattuglia: 'Volpi',
      pv_vcp_cp: 'CP',
      anag_dob: '2012-04-15',
      ct_g1_email: 'genitore@example.com',
      ct_g1_tel: '3331234567',
      san_allergie: 'Polline',
      pv_promessa: '2025-10-12',
      pv_traccia1: { done: true, data: '2026-01-20', brevetto: true, distintivo: true },
      pv_traccia2: { done: true, data: '2026-06-10', brevetto: false, distintivo: false },
      pv_sfida_al_2: '2-AL-1',
      pv_sfida_al_2_data: '2026-05-03',
      specialita: [{ nome: 'Cucina', ottenuta: true, data: '2026-04-01' }],
    });

    const filtered = await tools.runToolCall('query_scouts', { pattuglia: 'Volpi', passo: '2' });
    expect(filtered.total).toBe(1);
    expect(filtered.scouts[0]).toMatchObject({
      nome: 'Elena',
      pattuglia: 'Volpi',
      ruoloPattuglia: 'CP',
      passoRaggiunto: 2,
      passoLabel: '2° Passo',
    });

    const detail = await tools.runToolCall('get_scout_detail', { scoutQuery: 'Elena Neri' });
    expect(detail.found).toBe(true);
    expect(detail.scout.pattuglia).toBe('Volpi');
    expect(detail.scout.ruoloPattuglia).toBe('CP');
    expect(detail.scout.dataNascita).toBe('2012-04-15');
    expect(detail.scout.emailGenitori).toBe('genitore@example.com');
    expect(detail.scout.telefonoGenitori).toBe('3331234567');
    expect(detail.scout.noteSanitarie).toContain('Polline');
    expect(detail.scout.progressione.passoRaggiunto).toBe(2);
    expect(detail.scout.progressione.sfide['2_AL']).toEqual({ codice: '2-AL-1', data: '03/05/2026' });
    expect(detail.scout.progressione.specialita[0]).toMatchObject({ nome: 'Cucina', ottenuta: true });
  });
});
