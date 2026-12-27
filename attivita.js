// attivita.js - pagina dettaglio attività
import { cngeiService } from './js/services/cngei-service.js';
import { syncActivityToCngei } from './js/services/cngei-meeting-sync.js';

UI.renderCurrentPage = function() {
  this.renderActivityPage();
};

UI.renderActivityPage = async function() {
  const params = new URLSearchParams(location.search);
  const activityId = params.get('id');
  if (!activityId) {
    const t = this.qs('#activityTitle');
    if (t) t.textContent = 'Attività — ID mancante';
    return;
  }

  if (!this.state.activities || this.state.activities.length === 0) {
    this.state = await DATA.loadAll();
    this.rebuildPresenceIndex();
  }

  const activity = (this.state.activities || []).find(a => a.id === activityId);
  if (!activity) {
    const t = this.qs('#activityTitle');
    if (t) t.textContent = 'Attività — non trovata';
    return;
  }

  // Header
  const d = this.toJsDate(activity.data);
  const ds = isNaN(d) ? '' : d.toLocaleDateString('it-IT', { day:'2-digit', month:'2-digit', year:'numeric' });
  const titleEl = this.qs('#activityTitle');
  const metaEl = this.qs('#activityMeta');
  if (titleEl) titleEl.textContent = `${activity.tipo || 'Attività'}${activity.descrizione ? ' — ' + activity.descrizione : ''}`;
  if (metaEl) metaEl.textContent = `${ds}${activity.costo ? ` — Costo: €${activity.costo}` : ''}`;

  // Badge e testo bottone CNGEI
  const cngeiBadge = this.qs('#activityCngeiBadge');
  const syncBtnText = this.qs('#syncCngeiMeetingBtnText');
  if (activity.idMeetingCngei) {
    if (cngeiBadge) {
      cngeiBadge.classList.remove('hidden');
      cngeiBadge.innerHTML = `⚜️ Sincronizzato con Portale CNGEI`;
    }
    if (syncBtnText) syncBtnText.textContent = 'Aggiorna Presenze su CNGEI';
  } else {
    if (cngeiBadge) cngeiBadge.classList.add('hidden');
    if (syncBtnText) syncBtnText.textContent = 'Invia a Portale CNGEI';
  }

  // Prepara indici
  const presenze = this.getDedupedPresences().filter(p => p.attivitaId === activityId);

  // Utility: format DOB
  const fmtDob = (s) => {
    const raw = s?.anag_dob;
    if (!raw) return '';
    const date = this.toJsDate(raw);
    if (isNaN(date)) return '';
    return date.toLocaleDateString('it-IT');
  };

  // Separa presenti/assenti
  const presenti = [];
  const assenti = [];
  const pagamenti = [];

  (this.state.scouts || []).forEach(s => {
    const p = presenze.find(x => x.esploratoreId === s.id);
    const nome = `${s.nome || ''} ${s.cognome || ''}`.trim();
    const dob = fmtDob(s);
    if (p && p.stato === 'Presente') {
      presenti.push({ nome, dob });
    } else if (p && p.stato === 'Assente') {
      assenti.push({ nome, dob });
    }
    if (p && p.pagato) {
      pagamenti.push({ nome, metodo: p.tipoPagamento || 'Pagato' });
    }
  });

  // Render liste e contatori
  const esc = (v) => (this.escapeHtml ? this.escapeHtml(v) : String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const mkLi = (t) => `<li>${esc(t)}</li>`;
  const presentiList = this.qs('#presentiList');
  const assentiList = this.qs('#assentiList');
  const pagamentiList = this.qs('#pagamentiList');
  const presentiCount = this.qs('#presentiCount');
  const assentiCount = this.qs('#assentiCount');
  const pagamentiCount = this.qs('#pagamentiCount');

  if (presentiList) presentiList.innerHTML = presenti
    .sort((a,b)=>a.nome.localeCompare(b.nome))
    .map(x => mkLi(`${x.nome}${x.dob ? ' — ' + x.dob : ''}`)).join('');
  if (presentiCount) presentiCount.textContent = `${presenti.length} elementi`;

  if (assentiList) assentiList.innerHTML = assenti
    .sort((a,b)=>a.nome.localeCompare(b.nome))
    .map(x => mkLi(`${x.nome}${x.dob ? ' — ' + x.dob : ''}`)).join('');
  if (assentiCount) assentiCount.textContent = `${assenti.length} elementi`;

  if (pagamentiList) pagamentiList.innerHTML = pagamenti
    .sort((a,b)=>a.nome.localeCompare(b.nome))
    .map(x => mkLi(`${x.nome} — ${x.metodo}`)).join('');
  if (pagamentiCount) pagamentiCount.textContent = `${pagamenti.length} pagamenti`;

  // Commenti attività
  try {
    await this.setupCommentsForTarget('activity', activityId, {
      listSelector: '#activityCommentsList',
      formSelector: '#activityCommentForm',
      textareaSelector: '#activityCommentText',
      charCountSelector: '#activityCommentCharCount'
    });
  } catch (error) {
    console.error('Errore setup commenti attività:', error);
  }

  // Bottoni copia
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      UI.showToast('Copiato negli appunti', { duration: 1500 });
    } catch (e) {
      console.error('Clipboard error:', e);
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      UI.showToast('Copiato negli appunti', { duration: 1500 });
    }
  };

  const copyPresentiBtn = this.qs('#copyPresentiBtn');
  const copyAssentiBtn = this.qs('#copyAssentiBtn');
  const copyPagamentiBtn = this.qs('#copyPagamentiBtn');

  const joinLines = (arr, mapFn) => arr
    .sort((a,b)=>a.nome.localeCompare(b.nome))
    .map(mapFn)
    .join('\n');

  if (copyPresentiBtn && !copyPresentiBtn._bound) {
    copyPresentiBtn._bound = true;
    copyPresentiBtn.addEventListener('click', () => {
      const txt = joinLines(presenti, x => `${x.nome}${x.dob ? ' — ' + x.dob : ''}`);
      copy(txt);
    });
  }
  if (copyAssentiBtn && !copyAssentiBtn._bound) {
    copyAssentiBtn._bound = true;
    copyAssentiBtn.addEventListener('click', () => {
      const txt = joinLines(assenti, x => `${x.nome}${x.dob ? ' — ' + x.dob : ''}`);
      copy(txt);
    });
  }
  if (copyPagamentiBtn && !copyPagamentiBtn._bound) {
    copyPagamentiBtn._bound = true;
    copyPagamentiBtn.addEventListener('click', () => {
      const txt = joinLines(pagamenti, x => `${x.nome} — ${x.metodo}`);
      copy(txt);
    });
  }

  // Bottone sincronizzazione meeting e presenze CNGEI
  const syncCngeiBtn = this.qs('#syncCngeiMeetingBtn');
  if (syncCngeiBtn && !syncCngeiBtn._bound) {
    syncCngeiBtn._bound = true;
    syncCngeiBtn.addEventListener('click', async () => {
      if (!this.currentUser) {
        this.showToast('Devi essere autenticato per inviare i dati a portale.', { type: 'error' });
        return;
      }

      const origHtml = syncCngeiBtn.innerHTML;
      this.setButtonLoading(syncCngeiBtn, true, 'Sincronizzazione...');

      try {
        const conn = await cngeiService.checkConnection();
        if (!conn.connected || !conn.idUnita) {
          throw new Error('Connessione al portale CNGEI non attiva o identificativo unità Reparto non trovato.');
        }

        const res = await syncActivityToCngei(
          activity,
          this.state.presences,
          this.state.scouts,
          conn.idUnita,
          cngeiService
        );

        // Salva idMeetingCngei e data sync
        await DATA.updateActivity({
          id: activity.id,
          idMeetingCngei: res.meetingId,
          cngei_sync_date: new Date().toISOString()
        }, this.currentUser);

        activity.idMeetingCngei = res.meetingId;
        activity.cngei_sync_date = new Date().toISOString();

        if (cngeiBadge) {
          cngeiBadge.classList.remove('hidden');
          cngeiBadge.innerHTML = `⚜️ Sincronizzato con Portale CNGEI`;
        }
        if (syncBtnText) syncBtnText.textContent = 'Aggiorna Presenze su CNGEI';

        let msg = `Attività e presenze inviate a CNGEI! (${res.presentCount} presenti, ${res.absentCount} assenti)`;
        if (res.unlinkedCount > 0) {
          msg += ` • ${res.unlinkedCount} esploratori non censiti su CNGEI saltati.`;
        }
        this.showToast(msg, { type: 'success', duration: 4000 });
      } catch (err) {
        console.error('Errore sincronizzazione meeting CNGEI:', err);
        this.showToast('Errore durante l\'invio a CNGEI: ' + (err.message || 'Errore sconosciuto'), { type: 'error', duration: 4500 });
      } finally {
        this.setButtonLoading(syncCngeiBtn, false, '');
        syncCngeiBtn.innerHTML = origHtml;
        const labelAfter = this.qs('#syncCngeiMeetingBtnText');
        if (labelAfter) {
          labelAfter.textContent = activity.idMeetingCngei ? 'Aggiorna Presenze su CNGEI' : 'Invia a Portale CNGEI';
        }
      }
    });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  console.log('Pagina Attività caricata');
});
