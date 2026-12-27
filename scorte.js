// scorte.js - Logica per la gestione scorte, inventario e preventivo di riordino con liste separate
import { DATA } from './js/data/data-facade.js';
import { UI } from './js/ui/ui.js';
import { escapeHtml, resolveDistintivoBadge, OFFICIAL_DISTINTIVI_CATALOG } from './js/utils/utils.js';

if (typeof window !== 'undefined') {
  window.DATA = DATA;
  window.UI = UI;
}

UI.renderCurrentPage = function () {
  this.initScorte();
};

UI._scorteState = {
  items: [],
  lists: ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'],
  activeList: (typeof localStorage !== 'undefined' && localStorage.getItem('scorte-active-list')) || 'all',
  search: '',
  category: '',
  status: 'all', // 'all', 'reorder', 'ok'
  sort: 'categoria_nome',
  parsedImportItems: [],
  bound: false
};

UI.initScorte = async function () {
  try {
    this.showLoadingOverlay ? this.showLoadingOverlay('Caricamento scorte e liste...') : null;
    const [items, lists] = await Promise.all([
      DATA.getScorte(),
      DATA.getListeScorte()
    ]);
    this._scorteState.items = items || [];
    this._scorteState.lists = lists && lists.length > 0 ? lists : ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'];
  } catch (err) {
    console.error('Errore caricamento scorte:', err);
    this._scorteState.items = [];
    this._scorteState.lists = ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'];
  } finally {
    this.hideLoadingOverlay ? this.hideLoadingOverlay() : null;
  }

  this.setupScorteControls();
  this.renderListeTabs();
  this.renderScorte();
};

UI.setupScorteControls = function () {
  const searchInput = document.getElementById('scorteSearchInput');
  const catFilter = document.getElementById('scorteCategoryFilter');
  const statusFilter = document.getElementById('scorteStatusFilter');
  const sortSelect = document.getElementById('scorteSortSelect');
  const resetBtn = document.getElementById('resetScorteFiltersBtn');
  const addBtn = document.getElementById('addMaterialBtn');
  const importBtn = document.getElementById('importMaterialsBtn');
  const openPreventivoBtn = document.getElementById('openPreventivoRiordinoBtn');
  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const printBtn = document.getElementById('printBtn');
  const sottoScortaCard = document.getElementById('kpiSottoScortaCard');

  // Popola categorie
  this.populateCategoryFilter();

  if (this._scorteState.bound) return;
  this._scorteState.bound = true;

  if (searchInput) {
    let t;
    searchInput.addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        this._scorteState.search = e.target.value.trim().toLowerCase();
        this.renderScorte();
      }, 150);
    });
  }

  if (catFilter) {
    catFilter.addEventListener('change', (e) => {
      this._scorteState.category = e.target.value;
      this.renderScorte();
    });
  }

  if (statusFilter) {
    statusFilter.addEventListener('change', (e) => {
      this._scorteState.status = e.target.value;
      this.renderScorte();
    });
  }

  if (sortSelect) {
    sortSelect.addEventListener('change', (e) => {
      this._scorteState.sort = e.target.value;
      this.renderScorte();
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      this._scorteState.search = '';
      this._scorteState.category = '';
      this._scorteState.status = 'all';
      this._scorteState.sort = 'categoria_nome';

      if (searchInput) searchInput.value = '';
      if (catFilter) catFilter.value = '';
      if (statusFilter) statusFilter.value = 'all';
      if (sortSelect) sortSelect.value = 'categoria_nome';

      this.renderScorte();
      this.showToast('Filtri azzerati', { type: 'info' });
    });
  }

  if (sottoScortaCard) {
    sottoScortaCard.addEventListener('click', () => {
      this._scorteState.status = 'reorder';
      if (statusFilter) statusFilter.value = 'reorder';
      this.renderScorte();
    });
  }

  if (addBtn) {
    addBtn.addEventListener('click', () => {
      this.openMaterialModal();
    });
  }

  if (importBtn) {
    importBtn.addEventListener('click', () => {
      this.openImportModal();
    });
  }

  if (openPreventivoBtn) {
    openPreventivoBtn.addEventListener('click', () => {
      this.openPreventivoRiordinoModal();
    });
  }

  if (exportCsvBtn) {
    exportCsvBtn.addEventListener('click', () => {
      this.exportScorteCsv();
    });
  }

  if (printBtn) {
    printBtn.addEventListener('click', () => {
      this.printListaSpesa();
    });
  }

  this.setupListManagementEvents();
  this.setupMaterialModalEvents();
  this.setupImportModalEvents();
  this.setupPreventivoModalEvents();
};

// ==================== Gestione Liste Separate ====================
UI.renderListeTabs = function () {
  const container = document.getElementById('listeTabsContainer');
  if (!container) return;

  const items = this._scorteState.items || [];
  const lists = this._scorteState.lists || [];
  const activeList = this._scorteState.activeList;

  // Calcola statistiche per ogni lista
  const listStats = {};
  lists.forEach(l => {
    listStats[l] = { total: 0, reorder: 0 };
  });

  let allTotal = 0;
  let allReorder = 0;

  items.forEach(i => {
    const listName = (i.lista || 'Generale').trim();
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    const isReorder = min > q;

    allTotal++;
    if (isReorder) allReorder++;

    if (!listStats[listName]) {
      listStats[listName] = { total: 0, reorder: 0 };
    }
    listStats[listName].total++;
    if (isReorder) listStats[listName].reorder++;
  });

  // Include any extra lists found in items
  const allKnownLists = Array.from(new Set([...lists, ...Object.keys(listStats)])).filter(Boolean);

  let html = '';

  // Tab: Tutte le Liste
  const isAllActive = activeList === 'all';
  html += `
    <button type="button" data-list="all" class="list-tab-btn px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
      isAllActive
        ? 'bg-green-700 text-white shadow-sm ring-2 ring-green-600'
        : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600'
    }">
      <span>Tutte le Liste</span>
      <span class="px-1.5 py-0.2 rounded-full text-[10px] ${
        isAllActive ? 'bg-white/20 text-white' : 'bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-300'
      }">${allTotal}</span>
      ${allReorder > 0 ? `<span class="text-[10px]" title="${allReorder} articoli sotto scorta">⚠️</span>` : ''}
    </button>
  `;

  // Tab per ogni lista specifica (es. Campo Estivo, Uniformi, Distintivi, ecc.)
  allKnownLists.forEach(l => {
    const isActive = activeList === l;
    const stats = listStats[l] || { total: 0, reorder: 0 };
    html += `
      <button type="button" data-list="${l}" class="list-tab-btn px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
        isActive
          ? 'bg-green-700 text-white shadow-sm ring-2 ring-green-600'
          : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600'
      }">
        <span>${l}</span>
        <span class="px-1.5 py-0.2 rounded-full text-[10px] ${
          isActive ? 'bg-white/20 text-white' : 'bg-gray-200 dark:bg-gray-600 text-gray-700 dark:text-gray-300'
        }">${stats.total}</span>
        ${stats.reorder > 0 ? `<span class="text-[10px] ${isActive ? 'text-amber-200' : 'text-amber-600'}" title="${stats.reorder} da riordinare">⚠️ ${stats.reorder}</span>` : ''}
      </button>
    `;
  });

  container.innerHTML = html;

  // Click listeners sui tab
  container.querySelectorAll('.list-tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const targetList = btn.getAttribute('data-list');
      this.switchActiveList(targetList);
    });
  });

  // Aggiorna visibilità azioni lista attiva
  const actionsEl = document.getElementById('activeListActions');
  const initDistintiviBtn = document.getElementById('initOfficialDistintiviBtn');
  if (actionsEl) {
    if (activeList !== 'all' && activeList !== 'Generale') {
      actionsEl.classList.remove('hidden');
    } else {
      actionsEl.classList.add('hidden');
    }
  }
  if (initDistintiviBtn) {
    if (activeList === 'Distintivi') {
      initDistintiviBtn.classList.remove('hidden');
    } else {
      initDistintiviBtn.classList.add('hidden');
    }
  }
};

UI.switchActiveList = function (listName) {
  this._scorteState.activeList = listName;
  try {
    localStorage.setItem('scorte-active-list', listName);
  } catch {}

  this.renderListeTabs();
  this.populateCategoryFilter();
  this.renderScorte();
};

UI.setupListManagementEvents = function () {
  const addBtn = document.getElementById('addListaBtn');
  const renameBtn = document.getElementById('renameActiveListBtn');
  const deleteBtn = document.getElementById('deleteActiveListBtn');

  const modal = document.getElementById('listModal');
  const closeBtn = document.getElementById('closeListModalBtn');
  const cancelBtn = document.getElementById('cancelListBtn');
  const form = document.getElementById('listForm');

  if (addBtn) {
    addBtn.addEventListener('click', () => {
      this.openListModal();
    });
  }

  if (renameBtn) {
    renameBtn.addEventListener('click', () => {
      const active = this._scorteState.activeList;
      if (active && active !== 'all') {
        this.openListModal(active);
      }
    });
  }

  if (deleteBtn) {
    deleteBtn.addEventListener('click', () => {
      const active = this._scorteState.activeList;
      if (active && active !== 'all') {
        this.deleteActiveList(active);
      }
    });
  }

  const initDistintiviBtn = document.getElementById('initOfficialDistintiviBtn');
  if (initDistintiviBtn) {
    initDistintiviBtn.addEventListener('click', () => {
      this.initOfficialDistintiviCatalog();
    });
  }

  if (closeBtn) closeBtn.onclick = () => modal?.classList.add('hidden');
  if (cancelBtn) cancelBtn.onclick = () => modal?.classList.add('hidden');

  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      await this.saveListForm();
    };
  }
};

UI.initOfficialDistintiviCatalog = async function () {
  const currentItems = this._scorteState.items || [];
  const existingNames = new Set(
    currentItems
      .filter(i => (i.lista || 'Generale') === 'Distintivi')
      .map(i => (i.nome || '').trim().toLowerCase())
  );

  const missingBadges = OFFICIAL_DISTINTIVI_CATALOG.filter(
    b => !existingNames.has(b.nome.toLowerCase())
  );

  if (missingBadges.length === 0) {
    this.showToast('Tutti i distintivi ufficiali PO e PV sono già presenti nella lista Distintivi!', { type: 'info' });
    return;
  }

  const proceed = async () => {
    try {
      this.showLoadingOverlay ? this.showLoadingOverlay('Caricamento catalogo distintivi...') : null;
      const todayStr = new Date().toISOString().split('T')[0];
      const newScorte = missingBadges.map(b => ({
        nome: b.nome,
        categoria: b.categoria,
        lista: 'Distintivi',
        quantita: 0,
        quantitaMinima: 5,
        unitaMisura: 'pz',
        prezzoUnitario: b.prezzoDefault,
        dataControllo: todayStr,
        note: `Distintivo ufficiale ${b.tipo}`
      }));

      await DATA.importScorteBatch(newScorte, false, this.currentUser);
      this.showToast(`${missingBadges.length} distintivi ufficiali aggiunti al catalogo Distintivi!`);

      this._scorteState.items = await DATA.getScorte();
      this._scorteState.lists = await DATA.getListeScorte();
      this.renderListeTabs();
      this.populateCategoryFilter();
      this.renderScorte();
    } catch (err) {
      console.error('Errore importazione distintivi ufficiali:', err);
      this.showToast('Errore durante il caricamento dei distintivi', { type: 'error' });
    } finally {
      this.hideLoadingOverlay ? this.hideLoadingOverlay() : null;
    }
  };

  if (typeof this.showConfirmModal === 'function') {
    this.showConfirmModal({
      title: 'Carica Distintivi Ufficiali (PO e PV)',
      message: `Verranno inseriti ${missingBadges.length} distintivi ufficiali CNGEI (Passi PV e Specialità PO) nella lista "Distintivi" con immagini sincronizzate. Vuoi procedere?`,
      confirmText: 'Carica Distintivi',
      cancelText: 'Annulla',
      onConfirm: proceed
    });
  } else {
    if (confirm(`Verranno inseriti ${missingBadges.length} distintivi ufficiali CNGEI nella lista Distintivi. Procedere?`)) {
      await proceed();
    }
  }
};

UI.openListModal = function (oldName = '') {
  const modal = document.getElementById('listModal');
  const title = document.getElementById('listModalTitle');
  const input = document.getElementById('listNameInput');
  const oldInput = document.getElementById('listOldName');

  if (!modal) return;

  if (oldName) {
    if (title) title.textContent = `Rinomina Lista "${oldName}"`;
    if (input) input.value = oldName;
    if (oldInput) oldInput.value = oldName;
  } else {
    if (title) title.textContent = 'Nuova Lista Materiali';
    if (input) input.value = '';
    if (oldInput) oldInput.value = '';
  }

  modal.classList.remove('hidden');
  input?.focus();
};

UI.saveListForm = async function () {
  const modal = document.getElementById('listModal');
  const input = document.getElementById('listNameInput');
  const oldInput = document.getElementById('listOldName');
  const newName = input?.value.trim();
  const oldName = oldInput?.value.trim();

  if (!newName) {
    this.showToast('Inserisci il nome della lista', { type: 'error' });
    return;
  }

  try {
    if (oldName) {
      // Rinomina
      await DATA.renameListaScorta(oldName, newName, this.currentUser);
      this.showToast(`Lista rinominata in "${newName}"`);
    } else {
      // Nuova
      await DATA.addListaScorta(newName, this.currentUser);
      this.showToast(`Nuova lista "${newName}" creata con successo!`);
    }

    modal?.classList.add('hidden');
    this._scorteState.lists = await DATA.getListeScorte();
    this._scorteState.items = await DATA.getScorte();
    this._scorteState.activeList = newName;
    try {
      localStorage.setItem('scorte-active-list', newName);
    } catch {}

    this.renderListeTabs();
    this.populateCategoryFilter();
    this.renderScorte();
  } catch (err) {
    console.error('Errore salvataggio lista:', err);
    this.showToast('Errore durante il salvataggio della lista', { type: 'error' });
  }
};

UI.deleteActiveList = function (listName) {
  if (!listName || listName === 'all' || listName === 'Generale') return;

  const count = (this._scorteState.items || []).filter(i => (i.lista || 'Generale') === listName).length;
  const message = count > 0
    ? `Sei sicuro di voler eliminare la lista "${listName}"? I suoi ${count} articoli NON verranno cancellati ma spostati nella lista "Generale".`
    : `Sei sicuro di voler eliminare la lista "${listName}"?`;

  this.showConfirmModal({
    title: `Elimina Lista "${listName}"`,
    message,
    confirmText: 'Elimina Lista',
    cancelText: 'Annulla',
    onConfirm: async () => {
      try {
        await DATA.deleteListaScorta(listName, this.currentUser);
        this.showToast(`Lista "${listName}" eliminata`);

        this._scorteState.lists = await DATA.getListeScorte();
        this._scorteState.items = await DATA.getScorte();
        this._scorteState.activeList = 'all';
        try {
          localStorage.setItem('scorte-active-list', 'all');
        } catch {}

        this.renderListeTabs();
        this.populateCategoryFilter();
        this.renderScorte();
      } catch (err) {
        console.error('Errore eliminazione lista:', err);
        this.showToast('Errore durante l\'eliminazione della lista', { type: 'error' });
      }
    }
  });
};

UI.populateCategoryFilter = function () {
  const catFilter = document.getElementById('scorteCategoryFilter');
  if (!catFilter) return;

  const activeList = this._scorteState.activeList;
  let items = this._scorteState.items || [];
  if (activeList !== 'all') {
    items = items.filter(i => (i.lista || 'Generale') === activeList);
  }

  const currentVal = this._scorteState.category;
  const categories = Array.from(new Set(
    items.map(i => (i.categoria || 'Generale').trim()).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b));

  catFilter.innerHTML = '<option value="">Tutte le categorie</option>' +
    categories.map(c => `<option value="${c}">${c}</option>`).join('');
  catFilter.value = currentVal;
};

UI.renderScorte = function () {
  const allItems = this._scorteState.items || [];
  const activeList = this._scorteState.activeList;
  const lists = this._scorteState.lists || [];
  const allKnownLists = Array.from(new Set([...lists, ...allItems.map(i => (i.lista || 'Generale').trim())])).filter(Boolean);
  if (!allKnownLists.includes('Generale')) allKnownLists.push('Generale');

  // Filtra per lista attiva
  const listItems = activeList === 'all'
    ? allItems
    : allItems.filter(i => (i.lista || 'Generale') === activeList);

  // Calcola metriche per le KPI cards
  const totalItems = listItems.length;
  const categories = new Set(listItems.map(i => (i.categoria || 'Generale').trim()));
  
  let toRestockCount = 0;
  let toRestockUnitsCount = 0;
  let totalRestockCost = 0;
  let latestDate = null;

  listItems.forEach(item => {
    const q = Number(item.quantita) || 0;
    const min = Number(item.quantitaMinima) || 0;
    const price = Number(item.prezzoUnitario) || 0;
    const diff = Math.max(0, min - q);

    if (diff > 0) {
      toRestockCount++;
      toRestockUnitsCount += diff;
      totalRestockCost += (diff * price);
    }

    if (item.dataControllo) {
      const d = new Date(item.dataControllo);
      if (!isNaN(d) && (!latestDate || d > latestDate)) {
        latestDate = d;
      }
    }
  });

  // Aggiorna KPI Cards
  const kpiTotal = document.getElementById('kpiTotalItems');
  const kpiTotalLabel = document.getElementById('kpiTotalItemsLabel');
  const kpiCategories = document.getElementById('kpiCategoriesCount');
  const kpiToRestock = document.getElementById('kpiToRestockItems');
  const kpiUnits = document.getElementById('kpiToRestockUnits');
  const kpiCost = document.getElementById('kpiRestockTotalCost');
  const kpiCostLabel = document.getElementById('kpiRestockCostLabel');
  const kpiCostSub = document.getElementById('kpiRestockCostSub');
  const kpiDate = document.getElementById('kpiInventoryDate');

  if (kpiTotalLabel) {
    kpiTotalLabel.textContent = activeList === 'all' 
      ? 'Totale Articoli a Catalogo' 
      : `Articoli in "${activeList}"`;
  }
  if (kpiTotal) kpiTotal.textContent = String(totalItems);
  if (kpiCategories) kpiCategories.textContent = `${categories.size} categorie in questa lista`;
  if (kpiToRestock) kpiToRestock.textContent = String(toRestockCount);
  if (kpiUnits) kpiUnits.textContent = `${toRestockUnitsCount} unità mancanti per l'obiettivo`;
  
  if (kpiCostLabel) {
    kpiCostLabel.textContent = activeList === 'all'
      ? 'Preventivo Spesa Totale'
      : `Preventivo "${activeList}"`;
  }
  if (kpiCost) {
    kpiCost.textContent = `€ ${totalRestockCost.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (kpiCostSub) {
    kpiCostSub.textContent = activeList === 'all'
      ? 'Spesa stimata totale di riordino'
      : `Spesa stimata per ordine ${activeList}`;
  }

  if (kpiDate) {
    kpiDate.textContent = latestDate 
      ? latestDate.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : new Date().toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  // Filtra
  let filtered = [...listItems];

  if (this._scorteState.search) {
    const q = this._scorteState.search;
    filtered = filtered.filter(i => 
      (i.nome || '').toLowerCase().includes(q) ||
      (i.note || '').toLowerCase().includes(q) ||
      (i.categoria || '').toLowerCase().includes(q) ||
      (i.lista || '').toLowerCase().includes(q)
    );
  }

  if (this._scorteState.category) {
    filtered = filtered.filter(i => (i.categoria || 'Generale').trim() === this._scorteState.category);
  }

  if (this._scorteState.status === 'reorder') {
    filtered = filtered.filter(i => (Number(i.quantitaMinima) || 0) > (Number(i.quantita) || 0));
  } else if (this._scorteState.status === 'ok') {
    filtered = filtered.filter(i => (Number(i.quantitaMinima) || 0) <= (Number(i.quantita) || 0));
  }

  // Ordina
  const sort = this._scorteState.sort;
  filtered.sort((a, b) => {
    const nomeA = (a.nome || '').trim();
    const nomeB = (b.nome || '').trim();
    const catA = (a.categoria || 'Generale').trim();
    const catB = (b.categoria || 'Generale').trim();
    const qA = Number(a.quantita) || 0;
    const qB = Number(b.quantita) || 0;
    const diffA = Math.max(0, (Number(a.quantitaMinima) || 0) - qA);
    const diffB = Math.max(0, (Number(b.quantitaMinima) || 0) - qB);
    const costA = diffA * (Number(a.prezzoUnitario) || 0);
    const costB = diffB * (Number(b.prezzoUnitario) || 0);

    if (sort === 'categoria_nome') {
      const cmpCat = catA.localeCompare(catB, 'it');
      return cmpCat !== 0 ? cmpCat : nomeA.localeCompare(nomeB, 'it');
    }
    if (sort === 'nome_asc') return nomeA.localeCompare(nomeB, 'it');
    if (sort === 'nome_desc') return nomeB.localeCompare(nomeA, 'it');
    if (sort === 'quantita_asc') return qA - qB || nomeA.localeCompare(nomeB, 'it');
    if (sort === 'quantita_desc') return qB - qA || nomeA.localeCompare(nomeB, 'it');
    if (sort === 'da_riordinare_desc') return diffB - diffA || costB - costA;
    if (sort === 'costo_riordino_desc') return costB - costA || diffB - diffA;
    return 0;
  });

  // Aggiorna riepilogo
  const summaryEl = document.getElementById('scorteFilterSummary');
  if (summaryEl) {
    const listInfo = activeList === 'all' ? 'Tutte le liste' : `Lista: "${activeList}"`;
    summaryEl.textContent = `[${listInfo}] Visualizzati: ${filtered.length} di ${totalItems} articoli (${toRestockCount} sotto scorta)`;
  }

  // Renderizza tabella
  const tbody = document.getElementById('scorteTableBody');
  const tfoot = document.getElementById('scorteTableFoot');
  if (!tbody) return;

  if (filtered.length === 0) {
    const emptyMsg = totalItems === 0 && activeList === 'Distintivi'
      ? `
        <div class="py-4 text-center">
          <div class="text-3xl mb-2">⚜️</div>
          <p class="text-base font-bold text-gray-800 dark:text-gray-100 mb-1">Nessun distintivo presente nel catalogo</p>
          <p class="text-xs text-gray-500 dark:text-gray-400 mb-4 max-w-md mx-auto">
            La lista Distintivi è vuota. Puoi inserire i singoli distintivi oppure caricare subito l'intero catalogo ufficiale dei distintivi PO (Specialità) e PV (Passi) con le rispettive immagini sincronizzate.
          </p>
          <button type="button" id="emptyInitDistintiviBtn" class="btn-primary text-xs px-4 py-2 inline-flex items-center gap-2 shadow-sm cursor-pointer">
            <span>⚜️</span><span>Carica Catalogo Distintivi Ufficiali (PO e PV)</span>
          </button>
        </div>
      `
      : (totalItems === 0 && activeList !== 'all'
        ? `Nessun articolo presente nella lista "${activeList}". Clicca su "+ Nuovo Articolo" o "Importa Lista" per aggiungerne.`
        : 'Nessun articolo trovato con i filtri selezionati.');

    tbody.innerHTML = `
      <tr>
        <td colspan="10" class="p-8 text-center text-gray-500 dark:text-gray-400 font-medium">
          ${emptyMsg}
        </td>
      </tr>
    `;
    const emptyBtn = document.getElementById('emptyInitDistintiviBtn');
    if (emptyBtn) {
      emptyBtn.addEventListener('click', () => {
        this.initOfficialDistintiviCatalog();
      });
    }
    if (tfoot) tfoot.innerHTML = '';
    return;
  }

  let tableTotalDaRiordinare = 0;
  let tableTotalPreventivo = 0;

  tbody.innerHTML = filtered.map(item => {
    const q = Number(item.quantita) || 0;
    const min = Number(item.quantitaMinima) || 0;
    const price = Number(item.prezzoUnitario) || 0;
    const unita = item.unitaMisura || 'pz';
    const diff = Math.max(0, min - q);
    const costoRiordino = diff * price;
    const itemLista = (item.lista || 'Generale').trim();

    tableTotalDaRiordinare += diff;
    tableTotalPreventivo += costoRiordino;

    const isDistintiviList = itemLista === 'Distintivi' || activeList === 'Distintivi';
    const customImg = (item.img || '').trim();
    const badgeInfo = resolveDistintivoBadge(item.nome, item.lista, item.categoria);

    // Priorità immagine: 1. Immagine personalizzata dell'utente, 2. Distintivo ufficiale
    let displayImgSrc = '';
    let displayImgLabel = item.nome;
    let displayImgType = '';
    let isCustom = false;

    if (customImg) {
      displayImgSrc = customImg;
      isCustom = true;
      displayImgLabel = item.nome;
      displayImgType = badgeInfo ? badgeInfo.type : 'FOTO';
    } else if (badgeInfo) {
      displayImgSrc = badgeInfo.src;
      displayImgLabel = badgeInfo.label || item.nome;
      displayImgType = badgeInfo.type;
    }

    let badgeImgHtml = '';
    if (displayImgSrc) {
      const isPV = displayImgType === 'PV';
      const isPO = displayImgType === 'PO';
      const isDist = displayImgType === 'Distintivo' || displayImgType === 'DIST';

      let badgeTypeClass = 'bg-teal-600 text-white';
      let badgeTypePill = displayImgType;

      if (isPV) {
        badgeTypeClass = 'bg-blue-600 text-white';
        badgeTypePill = 'PV';
      } else if (isPO) {
        badgeTypeClass = 'bg-emerald-600 text-white';
        badgeTypePill = 'PO';
      } else if (isDist) {
        badgeTypeClass = 'bg-purple-600 text-white';
        badgeTypePill = 'DIST';
      } else if (isCustom && !badgeInfo) {
        badgeTypeClass = 'bg-teal-600 text-white';
        badgeTypePill = '📷';
      }

      badgeImgHtml = `
        <div class="relative group shrink-0" title="${escapeHtml(displayImgLabel)} (${escapeHtml(badgeTypePill)})">
          <img src="${escapeHtml(displayImgSrc)}" 
               alt="${escapeHtml(item.nome)}" 
               class="w-9 h-9 object-cover rounded-full shadow-sm bg-white dark:bg-gray-800 p-0.5 border border-gray-200 dark:border-gray-700 hover:scale-110 transition-transform cursor-pointer scorte-thumbnail-zoom" 
               data-img-src="${escapeHtml(displayImgSrc)}"
               data-img-title="${escapeHtml(item.nome)}"
               onerror="this.style.display='none';" />
          <span class="absolute -bottom-1 -right-1 text-[9px] font-black px-1 py-0.2 rounded ${badgeTypeClass} leading-none shadow-xs">
            ${badgeTypePill}
          </span>
        </div>
      `;
    } else if (isDistintiviList) {
      badgeImgHtml = `
        <div class="w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-sm shrink-0 shadow-xs" title="Distintivo">
          ⚜️
        </div>
      `;
    }

    const isSottoScorta = diff > 0;
    const statusBadge = isSottoScorta
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
           ⚠️ +${diff} ${unita}
         </span>`
      : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300">
           ✓ In scorta
         </span>`;

    const rowBg = isSottoScorta ? 'bg-amber-50/30 dark:bg-amber-950/10' : '';

    return `
      <tr class="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors ${rowBg}" data-id="${escapeHtml(item.id)}">
        <!-- Nome & Note -->
        <td class="p-2.5 min-w-[200px]">
          <div class="flex items-center gap-2.5">
            ${badgeImgHtml}
            <div class="min-w-0 flex-1">
              <span class="sr-only">${escapeHtml(item.nome)}</span>
              <input type="text"
                     class="inline-edit inline-nome font-bold text-gray-900 dark:text-white bg-transparent hover:bg-white dark:hover:bg-gray-700 focus:bg-white dark:focus:bg-gray-700 border border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-green-500 rounded px-1.5 py-0.5 w-full text-sm focus:outline-none transition-colors"
                     value="${escapeHtml(item.nome)}"
                     data-id="${escapeHtml(item.id)}"
                     data-field="nome"
                     title="Nome articolo (modifica al volo)" />
              <div class="flex items-center gap-1 mt-0.5">
                <span class="text-[11px] text-gray-400">📝</span>
                <input type="text"
                       placeholder="Note / ubicazione..."
                       class="inline-edit inline-note text-xs text-gray-500 dark:text-gray-400 placeholder-gray-400 bg-transparent hover:bg-white dark:hover:bg-gray-700 focus:bg-white dark:focus:bg-gray-700 border border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-green-500 rounded px-1.5 py-0.5 w-full focus:outline-none transition-colors"
                       value="${escapeHtml(item.note || '')}"
                       data-id="${escapeHtml(item.id)}"
                       data-field="note"
                       title="${escapeHtml(item.note || 'Aggiungi note o ubicazione')}" />
              </div>
            </div>
          </div>
        </td>

        <!-- Lista -->
        <td class="p-2.5 whitespace-nowrap">
          <span class="sr-only">${escapeHtml(itemLista)}</span>
          <select class="inline-edit inline-lista text-xs font-semibold bg-blue-50 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200 border border-blue-200 dark:border-blue-700 rounded-lg px-2 py-1 focus:ring-2 focus:ring-blue-500 focus:outline-none cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                  data-id="${escapeHtml(item.id)}"
                  data-field="lista"
                  title="Cambia lista di appartenenza">
            ${allKnownLists.map(l => `<option value="${escapeHtml(l)}" ${l === itemLista ? 'selected' : ''}>📑 ${escapeHtml(l)}</option>`).join('')}
          </select>
        </td>

        <!-- Categoria -->
        <td class="p-2.5 whitespace-nowrap">
          <span class="sr-only">${escapeHtml(item.categoria || 'Generale')}</span>
          <input type="text"
                 list="categoriesList"
                 class="inline-edit inline-categoria text-xs font-medium bg-gray-50 dark:bg-gray-700/60 hover:bg-white dark:hover:bg-gray-700 focus:bg-white dark:focus:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:border-green-500 text-gray-700 dark:text-gray-200 rounded-lg px-2 py-1 w-28 focus:outline-none transition-colors"
                 value="${escapeHtml(item.categoria || 'Generale')}"
                 data-id="${escapeHtml(item.id)}"
                 data-field="categoria"
                 title="Categoria (seleziona o digita)" />
        </td>

        <!-- Quantità Attuale con pulsanti rapidi + e - e unità -->
        <td class="p-2.5 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1 bg-gray-50 dark:bg-gray-700 px-1.5 py-1 rounded-lg border border-gray-200 dark:border-gray-600">
            <button type="button" class="btn-qty-minus text-gray-500 hover:text-red-600 font-bold px-1.5 py-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600" data-id="${escapeHtml(item.id)}" title="Diminuisci scorta">-</button>
            <input type="number"
                   min="0"
                   step="any"
                   class="inline-edit inline-quantita w-14 text-center font-bold text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded px-1 py-0.5 focus:ring-2 focus:ring-green-500 focus:outline-none"
                   value="${q}"
                   data-id="${escapeHtml(item.id)}"
                   data-field="quantita"
                   title="Quantità attuale in magazzino" />
            <button type="button" class="btn-qty-plus text-gray-500 hover:text-green-600 font-bold px-1.5 py-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600" data-id="${escapeHtml(item.id)}" title="Aumenta scorta">+</button>
            <select class="inline-edit inline-unita text-xs text-gray-500 dark:text-gray-400 bg-transparent border-0 cursor-pointer focus:outline-none ml-0.5"
                    data-id="${escapeHtml(item.id)}"
                    data-field="unitaMisura"
                    title="Unità di misura">
              <option value="pz" ${unita === 'pz' ? 'selected' : ''}>pz</option>
              <option value="m" ${unita === 'm' ? 'selected' : ''}>m</option>
              <option value="rotoli" ${unita === 'rotoli' ? 'selected' : ''}>rotoli</option>
              <option value="confezioni" ${unita === 'confezioni' ? 'selected' : ''}>conf.</option>
              <option value="kg" ${unita === 'kg' ? 'selected' : ''}>kg</option>
              <option value="litri" ${unita === 'litri' ? 'selected' : ''}>litri</option>
              <option value="scatole" ${unita === 'scatole' ? 'selected' : ''}>scatole</option>
            </select>
          </div>
        </td>

        <!-- Scorta Minima -->
        <td class="p-2.5 text-center whitespace-nowrap">
          <div class="inline-flex items-center justify-center gap-1">
            <input type="number"
                   min="0"
                   step="any"
                   class="inline-edit inline-min w-14 text-center font-semibold text-xs bg-gray-50 dark:bg-gray-700/60 hover:bg-white dark:hover:bg-gray-700 focus:bg-white dark:focus:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:border-green-500 rounded px-1.5 py-1 text-gray-800 dark:text-gray-200 focus:outline-none transition-colors"
                   value="${min}"
                   data-id="${escapeHtml(item.id)}"
                   data-field="quantitaMinima"
                   title="Soglia minima per riordino" />
            <span class="row-unita-label text-xs text-gray-400">${escapeHtml(unita)}</span>
          </div>
        </td>

        <!-- Da Riordinare -->
        <td class="p-2.5 text-center whitespace-nowrap">
          <div class="row-status-container">${statusBadge}</div>
        </td>

        <!-- Prezzo Unitario -->
        <td class="p-2.5 text-right whitespace-nowrap">
          <div class="inline-flex items-center justify-end gap-1 font-mono">
            <span class="text-xs text-gray-400">€</span>
            <input type="number"
                   min="0"
                   step="0.01"
                   class="inline-edit inline-prezzo w-16 text-right font-mono text-xs bg-gray-50 dark:bg-gray-700/60 hover:bg-white dark:hover:bg-gray-700 focus:bg-white dark:focus:bg-gray-700 border border-gray-200 dark:border-gray-600 focus:border-green-500 rounded px-1.5 py-1 text-gray-800 dark:text-gray-200 focus:outline-none transition-colors"
                   value="${price.toFixed(2)}"
                   data-id="${escapeHtml(item.id)}"
                   data-field="prezzoUnitario"
                   title="Prezzo unitario stimato (€)" />
          </div>
        </td>

        <!-- Preventivo Riordino -->
        <td class="p-2.5 text-right whitespace-nowrap">
          <span class="row-costo-badge font-mono font-bold ${isSottoScorta ? 'text-amber-700 dark:text-amber-400' : 'text-gray-400'}">
            € ${costoRiordino.toFixed(2)}
          </span>
        </td>

        <!-- Data Controllo -->
        <td class="p-2.5 text-center whitespace-nowrap text-xs">
          <input type="date"
                 class="inline-edit inline-data text-xs text-gray-600 dark:text-gray-300 bg-transparent hover:bg-white dark:hover:bg-gray-700 focus:bg-white dark:focus:bg-gray-700 border border-transparent hover:border-gray-300 dark:hover:border-gray-600 focus:border-green-500 rounded px-1 py-0.5 focus:outline-none cursor-pointer transition-colors"
                 value="${item.dataControllo || ''}"
                 data-id="${escapeHtml(item.id)}"
                 data-field="dataControllo"
                 title="Data ultimo controllo inventario" />
        </td>

        <!-- Azioni -->
        <td class="p-2.5 text-center whitespace-nowrap">
          <div class="inline-flex items-center gap-1">
            <button type="button" class="btn-edit-item p-1 text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-200 hover:bg-blue-50 dark:hover:bg-gray-700 rounded transition-colors" data-id="${escapeHtml(item.id)}" title="Modifica completa e foto articolo" aria-label="Modifica articolo">
              ✏️
            </button>
            <button type="button" class="btn-delete-item p-1 text-red-700 hover:text-red-900 dark:text-red-300 dark:hover:text-red-200 hover:bg-red-50 dark:hover:bg-gray-700 rounded transition-colors" data-id="${escapeHtml(item.id)}" title="Elimina articolo" aria-label="Elimina articolo">
              🗑️
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Riga Totali Tabella
  if (tfoot) {
    const listLabel = activeList === 'all' ? 'Tutte le liste' : `Lista "${activeList}"`;
    tfoot.innerHTML = `
      <tr>
        <td colspan="5" class="p-3 text-right text-gray-600 dark:text-gray-300 uppercase text-xs tracking-wider">
          Totale Preventivo Riordino (${listLabel}):
        </td>
        <td class="p-3 text-center text-amber-700 dark:text-amber-300 font-extrabold" id="scorteFootTotalUnits">
          ${tableTotalDaRiordinare > 0 ? `+${tableTotalDaRiordinare} unità` : '0'}
        </td>
        <td></td>
        <td class="p-3 text-right font-mono font-extrabold text-green-700 dark:text-green-300 text-base" id="scorteFootTotalCost">
          € ${tableTotalPreventivo.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </td>
        <td colspan="2"></td>
      </tr>
    `;
  }

  // Collega eventi inline (+, -, modifica, elimina)
  tbody.querySelectorAll('.btn-qty-plus').forEach(b => {
    b.addEventListener('click', () => {
      this.adjustItemQuantity(b.getAttribute('data-id'), 1);
    });
  });

  tbody.querySelectorAll('.btn-qty-minus').forEach(b => {
    b.addEventListener('click', () => {
      this.adjustItemQuantity(b.getAttribute('data-id'), -1);
    });
  });

  tbody.querySelectorAll('.btn-edit-item').forEach(b => {
    b.addEventListener('click', () => {
      this.openMaterialModal(b.getAttribute('data-id'));
    });
  });

  tbody.querySelectorAll('.btn-delete-item').forEach(b => {
    b.addEventListener('click', () => {
      this.deleteMaterial(b.getAttribute('data-id'));
    });
  });

  tbody.querySelectorAll('.scorte-thumbnail-zoom').forEach(img => {
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      const src = img.getAttribute('data-img-src');
      const title = img.getAttribute('data-img-title');
      if (src) this.openImageLightbox(src, title);
    });
  });

  // Collega inline editing su tutti gli input e select della tabella
  tbody.querySelectorAll('.inline-edit').forEach(el => {
    el.addEventListener('change', () => {
      this.handleInlineEdit(el);
    });

    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        el.blur();
      }
    });

    if (el.classList.contains('inline-quantita') || el.classList.contains('inline-min') || el.classList.contains('inline-prezzo') || el.classList.contains('inline-unita')) {
      el.addEventListener('input', () => {
        const row = el.closest('tr');
        const id = el.dataset.id;
        const item = (this._scorteState.items || []).find(i => i.id === id);
        if (row && item) {
          this.updateRowCalculations(row, item);
          this.updateKpiAndTotals();
        }
      });
    }
  });
};

UI.openImageLightbox = function (src, title) {
  const modal = document.getElementById('imageLightboxModal');
  const modalImg = document.getElementById('lightboxModalImg');
  const modalTitle = document.getElementById('lightboxModalTitle');
  const closeBtn = document.getElementById('closeLightboxBtn');

  if (!modal || !modalImg) return;
  modalImg.src = src;
  if (modalTitle) modalTitle.textContent = title || 'Foto Articolo';
  modal.classList.remove('hidden');

  const close = () => {
    modal.classList.add('hidden');
    modalImg.src = '';
  };

  if (closeBtn) closeBtn.onclick = close;
  modal.onclick = (e) => {
    if (e.target === modal) close();
  };
};

UI.compressImageFile = function (file, maxWidth = 400, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      return reject(new Error('Il file selezionato non è un\'immagine valida'));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Errore durante la lettura del file'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Impossibile caricare l\'immagine selezionata'));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxWidth) {
              height = Math.round((height * maxWidth) / width);
              width = maxWidth;
            }
          } else {
            if (height > maxWidth) {
              width = Math.round((width * maxWidth) / height);
              height = maxWidth;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(dataUrl);
        } catch (err) {
          reject(err);
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
};

UI.updateRowCalculations = function (row, item) {
  if (!row || !item) return;

  const qInp = row.querySelector('.inline-quantita');
  const minInp = row.querySelector('.inline-min');
  const pInp = row.querySelector('.inline-prezzo');
  const unitaSel = row.querySelector('.inline-unita');

  const q = qInp ? (parseFloat(qInp.value) || 0) : (Number(item.quantita) || 0);
  const min = minInp ? (parseFloat(minInp.value) || 0) : (Number(item.quantitaMinima) || 0);
  const price = pInp ? (parseFloat(pInp.value) || 0) : (Number(item.prezzoUnitario) || 0);
  const unita = unitaSel ? unitaSel.value : (item.unitaMisura || 'pz');

  const diff = Math.max(0, min - q);
  const cost = diff * price;
  const isSotto = diff > 0;

  // Aggiorna badge stato
  const statusContainer = row.querySelector('.row-status-container');
  if (statusContainer) {
    statusContainer.innerHTML = isSotto
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
           ⚠️ +${diff} <span class="row-unita-label">${escapeHtml(unita)}</span>
         </span>`
      : `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300">
           ✓ In scorta
         </span>`;
  }

  // Aggiorna costo preventivo
  const costoBadge = row.querySelector('.row-costo-badge');
  if (costoBadge) {
    costoBadge.textContent = `€ ${cost.toFixed(2)}`;
    costoBadge.className = `row-costo-badge font-mono font-bold ${isSotto ? 'text-amber-700 dark:text-amber-400' : 'text-gray-400'}`;
  }

  // Aggiorna etichette unità di misura nella riga
  row.querySelectorAll('.row-unita-label').forEach(el => {
    el.textContent = unita;
  });

  // Aggiorna sfondo riga
  if (isSotto) {
    row.classList.add('bg-amber-50/30', 'dark:bg-amber-950/10');
  } else {
    row.classList.remove('bg-amber-50/30', 'dark:bg-amber-950/10');
  }

  // Aggiorna badge distintivo se il nome è cambiato e non c'è foto personalizzata
  const customImg = (item.img || '').trim();
  if (!customImg) {
    const badgeInfo = resolveDistintivoBadge(item.nome, item.lista, item.categoria);
    const imgThumb = row.querySelector('.scorte-thumbnail-zoom');
    if (badgeInfo && imgThumb) {
      imgThumb.src = badgeInfo.src;
      imgThumb.alt = item.nome;
      imgThumb.setAttribute('data-img-src', badgeInfo.src);
      imgThumb.setAttribute('data-img-title', item.nome);
    }
  }
};

UI.updateKpiAndTotals = function () {
  const allItems = this._scorteState.items || [];
  const activeList = this._scorteState.activeList;

  const listItems = activeList === 'all'
    ? allItems
    : allItems.filter(i => (i.lista || 'Generale') === activeList);

  let toRestockCount = 0;
  let toRestockUnitsCount = 0;
  let totalRestockCost = 0;

  listItems.forEach(item => {
    const row = document.querySelector(`tr[data-id="${item.id}"]`);
    let q = Number(item.quantita) || 0;
    let min = Number(item.quantitaMinima) || 0;
    let price = Number(item.prezzoUnitario) || 0;

    if (row) {
      const qInp = row.querySelector('.inline-quantita');
      const minInp = row.querySelector('.inline-min');
      const pInp = row.querySelector('.inline-prezzo');
      if (qInp) q = parseFloat(qInp.value) || 0;
      if (minInp) min = parseFloat(minInp.value) || 0;
      if (pInp) price = parseFloat(pInp.value) || 0;
    }

    const diff = Math.max(0, min - q);
    if (diff > 0) {
      toRestockCount++;
      toRestockUnitsCount += diff;
      totalRestockCost += (diff * price);
    }
  });

  const kpiToRestock = document.getElementById('kpiToRestockItems');
  const kpiUnits = document.getElementById('kpiToRestockUnits');
  const kpiCost = document.getElementById('kpiRestockTotalCost');

  if (kpiToRestock) kpiToRestock.textContent = String(toRestockCount);
  if (kpiUnits) kpiUnits.textContent = `${toRestockUnitsCount} unità mancanti per l'obiettivo`;
  if (kpiCost) {
    kpiCost.textContent = `€ ${totalRestockCost.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  // Footer tabella
  const tfootTotalUnits = document.getElementById('scorteFootTotalUnits');
  const tfootTotalCost = document.getElementById('scorteFootTotalCost');
  if (tfootTotalUnits) {
    tfootTotalUnits.textContent = toRestockUnitsCount > 0 ? `+${toRestockUnitsCount} unità` : '0';
  }
  if (tfootTotalCost) {
    tfootTotalCost.textContent = `€ ${totalRestockCost.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  // Riepilogo filtri in alto
  const summaryEl = document.getElementById('scorteFilterSummary');
  if (summaryEl) {
    const listInfo = activeList === 'all' ? 'Tutte le liste' : `Lista: "${activeList}"`;
    const visibleCount = document.querySelectorAll('#scorteTableBody tr[data-id]').length;
    summaryEl.textContent = `[${listInfo}] Visualizzati: ${visibleCount} di ${listItems.length} articoli (${toRestockCount} sotto scorta)`;
  }
};

UI.handleInlineEdit = async function (el) {
  const id = el.dataset.id;
  const field = el.dataset.field;
  if (!id || !field) return;

  const item = (this._scorteState.items || []).find(i => i.id === id);
  if (!item) return;

  let rawVal = el.value;
  let parsedVal = rawVal;

  if (field === 'quantita' || field === 'quantitaMinima') {
    parsedVal = Math.max(0, parseFloat(rawVal) || 0);
    el.value = parsedVal;
  } else if (field === 'prezzoUnitario') {
    parsedVal = Math.max(0, parseFloat(rawVal) || 0);
    el.value = parsedVal.toFixed(2);
  } else if (field === 'nome' || field === 'categoria' || field === 'lista' || field === 'note') {
    parsedVal = rawVal.trim();
    if (field === 'nome' && !parsedVal) {
      this.showToast('Il nome dell\'articolo non può essere vuoto', { type: 'warning' });
      el.value = item.nome;
      return;
    }
  }

  // Se il valore non è cambiato, esci
  if (item[field] === parsedVal) return;

  const todayStr = new Date().toISOString().split('T')[0];
  const updates = { [field]: parsedVal };

  // Se si modifica la quantità o la scorta minima, aggiorniamo anche la data di controllo a oggi
  if (field === 'quantita' || field === 'quantitaMinima') {
    updates.dataControllo = todayStr;
    item.dataControllo = todayStr;
    const row = el.closest('tr');
    const dataInp = row?.querySelector('.inline-data');
    if (dataInp) dataInp.value = todayStr;
  }

  try {
    const authUser = this.currentUser || DATA.adapter?.auth?.currentUser;
    await DATA.updateScorta(id, updates, authUser);
    item[field] = parsedVal;

    // Feedback visivo immediato sulla riga
    const row = el.closest('tr');
    if (row) {
      row.classList.add('bg-green-50/70', 'dark:bg-green-950/40');
      setTimeout(() => {
        row.classList.remove('bg-green-50/70', 'dark:bg-green-950/40');
      }, 700);

      // Aggiorna anche testo sr-only per screen reader e test
      const srOnlySpan = row.querySelector('.sr-only');
      if (srOnlySpan && field === 'nome') srOnlySpan.textContent = parsedVal;
    }

    if (field === 'lista') {
      this.renderListeTabs();
      this.populateCategoryFilter();
      if (this._scorteState.activeList !== 'all' && parsedVal !== this._scorteState.activeList) {
        this.renderScorte();
      } else {
        this.updateRowCalculations(row, item);
        this.updateKpiAndTotals();
      }
      this.showToast(`Lista aggiornata: "${parsedVal}"`);
      return;
    }

    if (field === 'categoria') {
      this.populateCategoryFilter();
      this.showToast(`Categoria aggiornata: "${parsedVal}"`);
    }

    this.updateRowCalculations(row, item);
    this.updateKpiAndTotals();
    this.renderListeTabs();
  } catch (err) {
    console.error('Errore salvataggio inline:', err);
    this.showToast('Errore durante il salvataggio: ' + (err?.message || 'riprova'), { type: 'error' });
    el.value = item[field] ?? '';
  }
};

UI.adjustItemQuantity = async function (id, delta) {
  const item = (this._scorteState.items || []).find(i => i.id === id);
  if (!item) return;

  const currentQ = Number(item.quantita) || 0;
  const newQ = Math.max(0, currentQ + delta);
  if (newQ === currentQ) return;

  const todayStr = new Date().toISOString().split('T')[0];

  try {
    const authUser = this.currentUser || DATA.adapter?.auth?.currentUser;
    await DATA.updateScorta(id, {
      quantita: newQ,
      dataControllo: todayStr
    }, authUser);

    item.quantita = newQ;
    item.dataControllo = todayStr;

    // Aggiorna l'input e i calcoli nella riga senza ricaricare tutta la tabella
    const row = document.querySelector(`tr[data-id="${id}"]`);
    if (row) {
      const qInput = row.querySelector('.inline-quantita');
      if (qInput) qInput.value = newQ;
      const dataInput = row.querySelector('.inline-data');
      if (dataInput) dataInput.value = todayStr;
      this.updateRowCalculations(row, item);
      this.updateKpiAndTotals();
      this.renderListeTabs();
    } else {
      this.renderListeTabs();
      this.renderScorte();
    }
  } catch (err) {
    console.error('Errore aggiornamento rapido quantità:', err);
    this.showToast('Errore durante l\'aggiornamento', { type: 'error' });
  }
};

// ==================== Modal Articolo (Aggiungi / Modifica) ====================
UI.setupMaterialModalEvents = function () {
  const modal = document.getElementById('materialModal');
  const closeBtn = document.getElementById('closeMaterialModalBtn');
  const cancelBtn = document.getElementById('cancelMaterialBtn');
  const form = document.getElementById('materialForm');
  const nomeInput = document.getElementById('materialNome');
  const listaInput = document.getElementById('materialLista');

  const triggerUploadBtn = document.getElementById('triggerImageUploadBtn');
  const fileInput = document.getElementById('materialImageFile');
  const imgDataInput = document.getElementById('materialImgData');
  const imgUrlInput = document.getElementById('materialImgUrl');
  const removeImgBtn = document.getElementById('removeCustomImageBtn');
  const previewImg = document.getElementById('materialImagePreviewImg');

  if (closeBtn) closeBtn.onclick = () => modal?.classList.add('hidden');
  if (cancelBtn) cancelBtn.onclick = () => modal?.classList.add('hidden');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
  }

  // Upload file o fotocamera
  if (triggerUploadBtn && fileInput) {
    triggerUploadBtn.addEventListener('click', () => {
      fileInput.click();
    });
  }

  if (fileInput) {
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const compressedBase64 = await this.compressImageFile(file, 400, 0.82);
        if (imgDataInput) imgDataInput.value = compressedBase64;
        if (imgUrlInput) imgUrlInput.value = '';
        this.updateCustomImagePreview();
        this.showToast('Foto caricata e ottimizzata con successo!', { type: 'success' });
      } catch (err) {
        console.error('Errore compressione immagine:', err);
        this.showToast(err.message || 'Errore durante il caricamento dell\'immagine', { type: 'error' });
      } finally {
        fileInput.value = '';
      }
    });
  }

  // Input URL Web
  if (imgUrlInput) {
    imgUrlInput.addEventListener('input', () => {
      const v = imgUrlInput.value.trim();
      if (v && imgDataInput) {
        imgDataInput.value = '';
      }
      this.updateCustomImagePreview();
    });
  }

  // Rimozione Immagine Personalizzata
  if (removeImgBtn) {
    removeImgBtn.addEventListener('click', () => {
      if (imgDataInput) imgDataInput.value = '';
      if (imgUrlInput) imgUrlInput.value = '';
      if (fileInput) fileInput.value = '';
      this.updateCustomImagePreview();
      this.showToast('Immagine personalizzata rimossa');
    });
  }

  // Click su preview per ingrandire con lightbox
  if (previewImg) {
    previewImg.addEventListener('click', () => {
      const src = previewImg.src;
      const title = document.getElementById('materialNome')?.value || 'Foto Articolo';
      if (src) this.openImageLightbox(src, title);
    });
  }

  if (nomeInput) {
    nomeInput.addEventListener('input', () => {
      this.updateMaterialBadgePreview();
    });
    nomeInput.addEventListener('change', () => {
      const v = (nomeInput.value || '').trim();
      const match = OFFICIAL_DISTINTIVI_CATALOG.find(b => b.nome.toLowerCase() === v.toLowerCase());
      if (match) {
        const catInput = document.getElementById('materialCategoria');
        const listaInputEl = document.getElementById('materialLista');
        const prezzoInput = document.getElementById('materialPrezzo');
        if (catInput && (!catInput.value || catInput.value === 'Campeggio' || catInput.value === 'Generale')) {
          catInput.value = match.categoria;
        }
        if (listaInputEl && (!listaInputEl.value || listaInputEl.value === 'Generale')) {
          listaInputEl.value = 'Distintivi';
        }
        if (prezzoInput && (!prezzoInput.value || Number(prezzoInput.value) === 0)) {
          prezzoInput.value = match.prezzoDefault.toFixed(2);
        }
      }
      this.updateMaterialBadgePreview();
    });
  }

  if (listaInput) {
    listaInput.addEventListener('change', () => {
      this.updateMaterialBadgePreview();
    });
  }

  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      await this.saveMaterialForm();
    };
  }
};

UI.updateCustomImagePreview = function () {
  const dataInput = document.getElementById('materialImgData');
  const urlInput = document.getElementById('materialImgUrl');
  const previewContainer = document.getElementById('materialImagePreviewContainer');
  const previewImg = document.getElementById('materialImagePreviewImg');
  const previewName = document.getElementById('materialImagePreviewName');
  const previewSize = document.getElementById('materialImagePreviewSize');
  const removeBtn = document.getElementById('removeCustomImageBtn');
  const badge = document.getElementById('customImageStatusBadge');

  const dataVal = (dataInput?.value || '').trim();
  const urlVal = (urlInput?.value || '').trim();
  const effectiveSrc = dataVal || urlVal;

  if (effectiveSrc) {
    if (previewImg) previewImg.src = effectiveSrc;
    if (previewContainer) {
      previewContainer.classList.remove('hidden');
      previewContainer.classList.add('flex');
    }
    if (removeBtn) {
      removeBtn.classList.remove('hidden');
      removeBtn.classList.add('inline-flex');
    }
    if (badge) badge.classList.remove('hidden');

    if (previewName) {
      if (dataVal.startsWith('data:')) {
        previewName.textContent = 'Foto caricata da dispositivo';
        const kbSize = Math.max(1, Math.round((dataVal.length * 3 / 4) / 1024));
        if (previewSize) previewSize.textContent = `Immagine ottimizzata (~${kbSize} KB)`;
      } else {
        previewName.textContent = 'Immagine da URL web';
        if (previewSize) previewSize.textContent = urlVal.length > 40 ? urlVal.substring(0, 37) + '...' : urlVal;
      }
    }
  } else {
    if (previewImg) previewImg.src = '';
    if (previewContainer) {
      previewContainer.classList.add('hidden');
      previewContainer.classList.remove('flex');
    }
    if (removeBtn) {
      removeBtn.classList.add('hidden');
      removeBtn.classList.remove('inline-flex');
    }
    if (badge) badge.classList.add('hidden');
  }
};

UI.updateMaterialBadgePreview = function () {
  const nome = document.getElementById('materialNome')?.value || '';
  const lista = document.getElementById('materialLista')?.value || '';
  const cat = document.getElementById('materialCategoria')?.value || '';
  const container = document.getElementById('materialBadgePreviewContainer');
  const img = document.getElementById('materialBadgePreviewImg');
  const label = document.getElementById('materialBadgePreviewLabel');
  const type = document.getElementById('materialBadgePreviewType');

  if (!container || !img || !label || !type) return;

  const badgeInfo = resolveDistintivoBadge(nome, lista, cat);
  if (badgeInfo) {
    img.src = badgeInfo.src;
    label.textContent = badgeInfo.label || nome;
    const isPV = badgeInfo.type === 'PV';
    const isPO = badgeInfo.type === 'PO';
    type.textContent = isPV ? 'Progressione Verticale (PV)' : (isPO ? 'Specialità (PO)' : 'Distintivo Associativo / Reparto');
    type.className = `text-[10px] font-black px-1.5 py-0.2 rounded shrink-0 shadow-xs ${
      isPV ? 'bg-blue-600 text-white' : (isPO ? 'bg-emerald-600 text-white' : 'bg-purple-600 text-white')
    }`;
    container.classList.remove('hidden');
    container.classList.add('flex');
  } else {
    container.classList.add('hidden');
    container.classList.remove('flex');
  }
};

UI.openMaterialModal = function (id = null) {
  const modal = document.getElementById('materialModal');
  const title = document.getElementById('materialModalTitle');
  const idInput = document.getElementById('materialId');
  const nomeInput = document.getElementById('materialNome');
  const listaInput = document.getElementById('materialLista');
  const listeDataList = document.getElementById('listeScorteDataList');
  const distintiviDataList = document.getElementById('distintiviSuggestions');
  const catInput = document.getElementById('materialCategoria');
  const unitaSelect = document.getElementById('materialUnita');
  const qInput = document.getElementById('materialQuantita');
  const qMinInput = document.getElementById('materialQuantitaMinima');
  const prezzoInput = document.getElementById('materialPrezzo');
  const dataInput = document.getElementById('materialDataControllo');
  const noteInput = document.getElementById('materialNote');

  const imgDataInput = document.getElementById('materialImgData');
  const imgUrlInput = document.getElementById('materialImgUrl');

  if (!modal) return;

  const todayStr = new Date().toISOString().split('T')[0];

  // Popola datalist con tutte le liste note
  if (listeDataList) {
    const lists = this._scorteState.lists || ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'];
    listeDataList.innerHTML = lists.map(l => `<option value="${l}"></option>`).join('');
  }

  // Popola datalist suggerimenti distintivi PO e PV
  if (distintiviDataList) {
    distintiviDataList.innerHTML = OFFICIAL_DISTINTIVI_CATALOG.map(
      b => `<option value="${escapeHtml(b.nome)}">${escapeHtml(b.tipo)}: ${escapeHtml(b.categoria)}</option>`
    ).join('');
  }

  const defaultList = this._scorteState.activeList !== 'all'
    ? this._scorteState.activeList
    : 'Generale';

  if (id) {
    const item = (this._scorteState.items || []).find(i => i.id === id);
    if (!item) return;
    if (title) title.textContent = 'Modifica Articolo Scorte';
    if (idInput) idInput.value = item.id;
    if (nomeInput) nomeInput.value = item.nome || '';
    if (listaInput) listaInput.value = item.lista || defaultList;
    if (catInput) catInput.value = item.categoria || 'Generale';
    if (unitaSelect) unitaSelect.value = item.unitaMisura || 'pz';
    if (qInput) qInput.value = item.quantita !== undefined ? item.quantita : 0;
    if (qMinInput) qMinInput.value = item.quantitaMinima !== undefined ? item.quantitaMinima : 0;
    if (prezzoInput) prezzoInput.value = item.prezzoUnitario !== undefined ? item.prezzoUnitario : 0;
    if (dataInput) dataInput.value = item.dataControllo || todayStr;
    if (noteInput) noteInput.value = item.note || '';

    const customImg = (item.img || '').trim();
    if (customImg.startsWith('data:')) {
      if (imgDataInput) imgDataInput.value = customImg;
      if (imgUrlInput) imgUrlInput.value = '';
    } else {
      if (imgDataInput) imgDataInput.value = '';
      if (imgUrlInput) imgUrlInput.value = customImg;
    }
  } else {
    const isDistintivi = defaultList === 'Distintivi';
    if (title) title.textContent = isDistintivi ? 'Nuovo Distintivo in Inventario' : 'Nuovo Articolo Scorte';
    if (idInput) idInput.value = '';
    if (nomeInput) nomeInput.value = '';
    if (listaInput) listaInput.value = defaultList;
    if (catInput) catInput.value = isDistintivi ? 'Distintivi' : (this._scorteState.category || 'Campeggio');
    if (unitaSelect) unitaSelect.value = 'pz';
    if (qInput) qInput.value = '0';
    if (qMinInput) qMinInput.value = isDistintivi ? '5' : '10';
    if (prezzoInput) prezzoInput.value = isDistintivi ? '2.50' : '0.00';
    if (dataInput) dataInput.value = todayStr;
    if (noteInput) noteInput.value = '';

    if (imgDataInput) imgDataInput.value = '';
    if (imgUrlInput) imgUrlInput.value = '';
  }

  this.updateMaterialBadgePreview();
  this.updateCustomImagePreview();
  modal.classList.remove('hidden');
  nomeInput?.focus();
};

UI.saveMaterialForm = async function () {
  const modal = document.getElementById('materialModal');
  const id = document.getElementById('materialId')?.value;
  const nome = document.getElementById('materialNome')?.value.trim();
  const lista = document.getElementById('materialLista')?.value.trim() || 'Generale';
  const categoria = document.getElementById('materialCategoria')?.value.trim() || 'Generale';
  const unitaMisura = document.getElementById('materialUnita')?.value || 'pz';
  const quantita = Number(document.getElementById('materialQuantita')?.value) || 0;
  const quantitaMinima = Number(document.getElementById('materialQuantitaMinima')?.value) || 0;
  const prezzoUnitario = Number(document.getElementById('materialPrezzo')?.value) || 0;
  const dataControllo = document.getElementById('materialDataControllo')?.value || new Date().toISOString().split('T')[0];
  const note = document.getElementById('materialNote')?.value.trim();

  const imgData = document.getElementById('materialImgData')?.value?.trim() || '';
  const imgUrl = document.getElementById('materialImgUrl')?.value?.trim() || '';
  const img = imgData || imgUrl || '';

  if (!nome) {
    this.showToast('Il nome dell\'articolo è obbligatorio', { type: 'error' });
    return;
  }

  const payload = {
    nome,
    lista,
    categoria,
    unitaMisura,
    quantita,
    quantitaMinima,
    prezzoUnitario,
    dataControllo,
    note,
    img
  };

  const authUser = this.currentUser || DATA.adapter?.auth?.currentUser;
  try {
    // Se la lista è nuova, aggiungila alla lista delle liste conosciute
    if (lista && !this._scorteState.lists.includes(lista)) {
      await DATA.addListaScorta(lista, authUser);
      this._scorteState.lists.push(lista);
    }

    if (id) {
      await DATA.updateScorta(id, payload, authUser);
      this.showToast(`Articolo "${nome}" aggiornato con successo`);
    } else {
      await DATA.addScorta(payload, authUser);
      this.showToast(`Articolo "${nome}" aggiunto alla lista "${lista}"`);
    }

    modal?.classList.add('hidden');
    this._scorteState.items = await DATA.getScorte();
    this._scorteState.lists = await DATA.getListeScorte();

    this.renderListeTabs();
    this.populateCategoryFilter();
    this.renderScorte();
  } catch (err) {
    console.error('Errore salvataggio scorta:', err);
    this.showToast('Errore durante il salvataggio', { type: 'error' });
  }
};

UI.deleteMaterial = function (id) {
  const item = (this._scorteState.items || []).find(i => i.id === id);
  if (!item) return;

  const message = `Sei sicuro di voler eliminare l'articolo "${item.nome}" (${item.categoria || 'Generale'} - Lista: ${item.lista || 'Generale'}) dall'inventario scorte?`;

  this.showConfirmModal({
    title: 'Conferma Eliminazione Articolo',
    message,
    confirmText: 'Elimina Articolo',
    cancelText: 'Annulla',
    onConfirm: async () => {
      try {
        await DATA.deleteScorta(id, this.currentUser);
        this.showToast(`Articolo "${item.nome}" eliminato`);
        this._scorteState.items = await DATA.getScorte();
        this.renderListeTabs();
        this.populateCategoryFilter();
        this.renderScorte();
      } catch (err) {
        console.error('Errore cancellazione scorta:', err);
        this.showToast('Errore durante l\'eliminazione', { type: 'error' });
      }
    }
  });
};

// ==================== Modal Importazione CSV / Testo ====================
UI.setupImportModalEvents = function () {
  const modal = document.getElementById('importModal');
  const closeBtn = document.getElementById('closeImportModalBtn');
  const cancelBtn = document.getElementById('cancelImportBtn');
  const fileInput = document.getElementById('importFileInput');
  const parseBtn = document.getElementById('parseImportBtn');
  const confirmBtn = document.getElementById('confirmImportBtn');

  if (closeBtn) closeBtn.onclick = () => modal?.classList.add('hidden');
  if (cancelBtn) cancelBtn.onclick = () => modal?.classList.add('hidden');

  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target?.result;
        const textarea = document.getElementById('importTextarea');
        if (textarea && typeof text === 'string') {
          textarea.value = text;
          UI.processImportText(text);
        }
      };
      reader.readAsText(file);
    });
  }

  if (parseBtn) {
    parseBtn.onclick = () => {
      const textarea = document.getElementById('importTextarea');
      const text = textarea?.value || '';
      UI.processImportText(text);
    };
  }

  if (confirmBtn) {
    confirmBtn.onclick = () => {
      UI.confirmImport();
    };
  }
};

UI.openImportModal = function () {
  const modal = document.getElementById('importModal');
  const preview = document.getElementById('importPreviewContainer');
  const confirmBtn = document.getElementById('confirmImportBtn');
  const textarea = document.getElementById('importTextarea');
  const fileInput = document.getElementById('importFileInput');
  const targetListSelect = document.getElementById('importTargetList');

  if (!modal) return;

  if (textarea) textarea.value = '';
  if (fileInput) fileInput.value = '';
  if (preview) preview.classList.add('hidden');
  if (confirmBtn) confirmBtn.disabled = true;
  this._scorteState.parsedImportItems = [];

  // Popola selettore lista destinazione
  if (targetListSelect) {
    const lists = this._scorteState.lists || ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'];
    const active = this._scorteState.activeList;
    let options = '<option value="auto">Usa colonna Lista dal file (o lista attiva)</option>';
    lists.forEach(l => {
      const sel = active === l ? 'selected' : '';
      options += `<option value="${l}" ${sel}>${l}</option>`;
    });
    targetListSelect.innerHTML = options;
  }

  modal.classList.remove('hidden');
};

UI.processImportText = function (rawText) {
  if (!rawText || !rawText.trim()) {
    this.showToast('Inserisci o seleziona dei dati da importare', { type: 'warning' });
    return;
  }

  const targetListSelect = document.getElementById('importTargetList');
  const forcedList = targetListSelect && targetListSelect.value !== 'auto' ? targetListSelect.value : null;
  const activeDefaultList = this._scorteState.activeList !== 'all' ? this._scorteState.activeList : 'Generale';

  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const parsedItems = [];
  const todayStr = new Date().toISOString().split('T')[0];

  lines.forEach((line, idx) => {
    // Riconosce intestazioni
    const lower = line.toLowerCase();
    if (idx === 0 && (lower.includes('nome') || lower.includes('categoria') || lower.includes('quantit'))) {
      return;
    }

    let item = null;

    if (line.includes(',') || line.includes(';')) {
      // CSV standard
      const delim = line.includes(';') ? ';' : ',';
      const parts = line.split(delim).map(p => p.trim().replace(/^["']|["']$/g, ''));
      if (parts.length >= 1 && parts[0]) {
        item = {
          nome: parts[0],
          categoria: parts[1] || 'Generale',
          quantita: Number(parts[2]) || 0,
          quantitaMinima: Number(parts[3]) || 0,
          prezzoUnitario: Number(parts[4]) || 0,
          unitaMisura: parts[5] || 'pz',
          note: parts[6] || '',
          lista: forcedList || parts[7] || activeDefaultList,
          img: parts[8] || '',
          dataControllo: todayStr
        };
      }
    } else if (line.includes('-')) {
      // Formato testuale con trattini: Nome - Categoria - Quantità
      const parts = line.split('-').map(p => p.trim());
      if (parts.length >= 1 && parts[0]) {
        item = {
          nome: parts[0],
          categoria: parts[1] || 'Generale',
          quantita: Number(parts[2]) || 0,
          quantitaMinima: Number(parts[3]) || 10,
          prezzoUnitario: 0,
          unitaMisura: 'pz',
          note: '',
          lista: forcedList || activeDefaultList,
          img: '',
          dataControllo: todayStr
        };
      }
    } else {
      // Singolo nome
      item = {
        nome: line,
        categoria: 'Generale',
        quantita: 0,
        quantitaMinima: 10,
        prezzoUnitario: 0,
        unitaMisura: 'pz',
        note: '',
        lista: forcedList || activeDefaultList,
        img: '',
        dataControllo: todayStr
      };
    }

    if (item && item.nome) {
      parsedItems.push(item);
    }
  });

  this._scorteState.parsedImportItems = parsedItems;

  const previewContainer = document.getElementById('importPreviewContainer');
  const countEl = document.getElementById('importParsedCount');
  const tbody = document.getElementById('importPreviewTableBody');
  const confirmBtn = document.getElementById('confirmImportBtn');

  if (parsedItems.length === 0) {
    this.showToast('Nessun dato valido riconosciuto', { type: 'warning' });
    if (confirmBtn) confirmBtn.disabled = true;
    if (previewContainer) previewContainer.classList.add('hidden');
    return;
  }

  if (previewContainer) previewContainer.classList.remove('hidden');
  if (countEl) countEl.textContent = String(parsedItems.length);
  if (confirmBtn) confirmBtn.disabled = false;

  if (tbody) {
    tbody.innerHTML = parsedItems.slice(0, 50).map(i => {
      const customImg = (i.img || '').trim();
      const badge = resolveDistintivoBadge(i.nome, i.lista, i.categoria);
      const displaySrc = customImg || (badge ? badge.src : '');
      const badgeImg = displaySrc ? `<img src="${escapeHtml(displaySrc)}" alt="${escapeHtml(i.nome)}" class="w-5 h-5 object-cover rounded-full shadow-xs bg-white p-0.5 border border-gray-200 shrink-0" onerror="this.style.display='none';" />` : '';
      return `
      <tr class="hover:bg-gray-50 dark:hover:bg-gray-700/50">
        <td class="p-2 font-medium">
          <div class="flex items-center gap-2">
            ${badgeImg}
            <span>${escapeHtml(i.nome)}</span>
          </div>
        </td>
        <td class="p-2"><span class="px-1.5 py-0.5 rounded text-[10px] bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200">${escapeHtml(i.lista)}</span></td>
        <td class="p-2">${escapeHtml(i.categoria)}</td>
        <td class="p-2 text-center">${Number(i.quantita) || 0} ${escapeHtml(i.unitaMisura)}</td>
        <td class="p-2 text-center">${Number(i.quantitaMinima) || 0}</td>
        <td class="p-2 text-right">€ ${Number(i.prezzoUnitario).toFixed(2)}</td>
      </tr>
    `;
    }).join('');
  }

  this.showToast(`${parsedItems.length} articoli riconosciuti. Verifica e conferma l'importazione.`);
};

UI.confirmImport = async function () {
  const parsedItems = this._scorteState.parsedImportItems || [];
  if (parsedItems.length === 0) return;

  const modeRadio = document.querySelector('input[name="importMode"]:checked');
  const replaceExisting = modeRadio?.value === 'replace';

  const authUser = this.currentUser || DATA.adapter?.auth?.currentUser;
  const isFirestore = DATA.adapter?.constructor?.name === 'FirestoreAdapter' || !!DATA.adapter?.db;
  if (isFirestore && !authUser) {
    this.showToast('Accesso richiesto: effettua il login con un account staff per salvare su Firestore, oppure usa la modalità Demo Locale.', { type: 'warning' });
    this.showModal && this.showModal('loginModal');
    return;
  }

  try {
    await DATA.importScorteBatch(parsedItems, replaceExisting, authUser);
    this.showToast(`Importazione completata con successo (${parsedItems.length} articoli)`, { type: 'success' });
    document.getElementById('importModal')?.classList.add('hidden');

    this._scorteState.items = await DATA.getScorte();
    this._scorteState.lists = await DATA.getListeScorte();

    this.renderListeTabs();
    this.populateCategoryFilter();
    this.renderScorte();
  } catch (err) {
    console.error('Errore importazione scorte:', err);
    const isPermission = err?.code === 'permission-denied' || String(err?.message || '').toLowerCase().includes('permission');
    if (isPermission) {
      this.showToast('Errore permessi Firestore: le regole di sicurezza per la collezione "scorte" non sono ancora attive sul database Firebase in Cloud.', { type: 'error' });
    } else {
      this.showToast('Errore durante l\'importazione: ' + (err?.message || 'controlla i dati'), { type: 'error' });
    }
  }
};

// ==================== Modal Preventivo Riordino Dettagliato ====================
UI.setupPreventivoModalEvents = function () {
  const modal = document.getElementById('preventivoRiordinoModal');
  const closeBtn = document.getElementById('closePreventivoModalBtn');
  const closeFooterBtn = document.getElementById('closePreventivoModalFooterBtn');
  const exportBtn = document.getElementById('exportRiordinoCsvBtn');
  const printBtn = document.getElementById('printRiordinoBtn');

  if (closeBtn) closeBtn.onclick = () => modal?.classList.add('hidden');
  if (closeFooterBtn) closeFooterBtn.onclick = () => modal?.classList.add('hidden');

  if (exportBtn) {
    exportBtn.onclick = () => {
      UI.exportRiordinoCsv();
    };
  }

  if (printBtn) {
    printBtn.onclick = () => {
      this.printListaSpesa();
    };
  }
};

UI.openPreventivoRiordinoModal = function () {
  const modal = document.getElementById('preventivoRiordinoModal');
  const allItems = this._scorteState.items || [];
  const activeList = this._scorteState.activeList;

  // Filtra per lista attiva (se non "all")
  const candidateItems = activeList === 'all'
    ? allItems
    : allItems.filter(i => (i.lista || 'Generale') === activeList);

  // Filtra solo gli articoli che richiedono riordino
  const toReorder = candidateItems.filter(i => {
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    return min > q;
  });

  const titleEl = document.getElementById('modalPreventivoTitle');
  const badgeEl = document.getElementById('modalPreventivoListBadge');
  const subtitleEl = document.getElementById('modalPreventivoSubtitle');
  const totalAmountEl = document.getElementById('modalPreventivoTotalAmount');
  const statsEl = document.getElementById('modalPreventivoStats');
  const categoriesEl = document.getElementById('modalPreventivoCategories');
  const tbody = document.getElementById('modalPreventivoTableBody');

  if (titleEl) {
    titleEl.textContent = activeList === 'all'
      ? 'Preventivo e Lista di Riordino Completo'
      : `Preventivo e Riordino: ${activeList}`;
  }

  if (badgeEl) {
    if (activeList !== 'all') {
      badgeEl.textContent = `Lista: ${activeList}`;
      badgeEl.classList.remove('hidden');
    } else {
      badgeEl.textContent = 'Tutte le Liste';
      badgeEl.classList.remove('hidden');
    }
  }

  if (subtitleEl) {
    subtitleEl.textContent = activeList === 'all'
      ? 'Elenco di tutti gli articoli con scorte inferiori alla soglia minima prefissata'
      : `Elenco specifico degli articoli da ordinare per "${activeList}" (esclusi gli altri materiali)`;
  }

  let totalCost = 0;
  let totalUnits = 0;
  const categoryTotals = {};

  toReorder.forEach(i => {
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    const price = Number(i.prezzoUnitario) || 0;
    const diff = min - q;
    const cost = diff * price;

    totalCost += cost;
    totalUnits += diff;

    const cat = (i.categoria || 'Generale').trim();
    if (!categoryTotals[cat]) categoryTotals[cat] = { cost: 0, units: 0, items: 0 };
    categoryTotals[cat].cost += cost;
    categoryTotals[cat].units += diff;
    categoryTotals[cat].items += 1;
  });

  if (totalAmountEl) {
    totalAmountEl.textContent = `€ ${totalCost.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  if (statsEl) {
    const listScope = activeList === 'all' ? 'in totale' : `per ${activeList}`;
    statsEl.textContent = `${toReorder.length} articoli da riordinare (${totalUnits} unità totali) ${listScope}`;
  }

  // Ripartizione categorie
  if (categoriesEl) {
    const catList = Object.entries(categoryTotals);
    if (catList.length === 0) {
      categoriesEl.innerHTML = '<p class="text-green-700 dark:text-green-400 font-medium">Tutti gli articoli di questa lista sono in scorta sufficiente! Nessun riordino necessario.</p>';
    } else {
      categoriesEl.innerHTML = catList.map(([cat, data]) => `
        <div class="bg-white dark:bg-gray-700 p-3 rounded-xl border border-amber-200 dark:border-amber-800 shadow-sm">
          <div class="font-bold text-gray-800 dark:text-gray-100 truncate">${cat}</div>
          <div class="text-amber-800 dark:text-amber-300 font-extrabold text-sm mt-0.5">€ ${data.cost.toFixed(2)}</div>
          <div class="text-[11px] text-gray-500 dark:text-gray-400">${data.items} articoli (${data.units} unità)</div>
        </div>
      `).join('');
    }
  }

  // Tabella
  if (tbody) {
    if (toReorder.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="p-8 text-center text-green-700 dark:text-green-400 font-medium">
            🎉 Nessun articolo da riordinare per ${activeList === 'all' ? 'l\'intero inventario' : `la lista "${activeList}"`}! Le scorte sono tutte al di sopra della soglia minima.
          </td>
        </tr>
      `;
    } else {
      tbody.innerHTML = toReorder.map(i => {
        const q = Number(i.quantita) || 0;
        const min = Number(i.quantitaMinima) || 0;
        const price = Number(i.prezzoUnitario) || 0;
        const diff = min - q;
        const cost = diff * price;
        const unita = i.unitaMisura || 'pz';
        const itemLista = (i.lista || 'Generale').trim();

        const customImg = (i.img || '').trim();
        const badgeInfo = resolveDistintivoBadge(i.nome, i.lista, i.categoria);
        const displaySrc = customImg || (badgeInfo ? badgeInfo.src : '');
        const displayLabel = badgeInfo ? (badgeInfo.label || i.nome) : i.nome;
        const badgeImg = displaySrc ? `
          <img src="${escapeHtml(displaySrc)}" 
               alt="${escapeHtml(displayLabel)}" 
               class="w-6 h-6 object-cover rounded-full shadow-xs bg-white dark:bg-gray-800 p-0.5 border border-gray-200 dark:border-gray-700 shrink-0 cursor-pointer hover:scale-110 transition-transform scorte-thumbnail-zoom" 
               data-img-src="${escapeHtml(displaySrc)}"
               data-img-title="${escapeHtml(i.nome)}"
               onerror="this.style.display='none';" />
        ` : '';

        return `
          <tr class="hover:bg-amber-50/50 dark:hover:bg-amber-950/20">
            <td class="p-2.5 font-bold text-gray-800 dark:text-gray-100">
              <div class="flex items-center gap-2">
                ${badgeImg}
                <span>${escapeHtml(i.nome)}</span>
              </div>
            </td>
            <td class="p-2.5 whitespace-nowrap"><span class="px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300">${itemLista}</span></td>
            <td class="p-2.5">${i.categoria || 'Generale'}</td>
            <td class="p-2.5 text-center">${q} ${unita}</td>
            <td class="p-2.5 text-center">${min} ${unita}</td>
            <td class="p-2.5 text-center font-bold text-amber-800 dark:text-amber-300 bg-amber-100/50 dark:bg-amber-900/30 rounded">
              +${diff} ${unita}
            </td>
            <td class="p-2.5 text-right font-mono">€ ${price.toFixed(2)}</td>
            <td class="p-2.5 text-right font-mono font-bold text-amber-900 dark:text-amber-200">€ ${cost.toFixed(2)}</td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.scorte-thumbnail-zoom').forEach(img => {
        img.addEventListener('click', (e) => {
          e.stopPropagation();
          const src = img.getAttribute('data-img-src');
          const title = img.getAttribute('data-img-title');
          if (src) this.openImageLightbox(src, title);
        });
      });
    }
  }

  modal?.classList.remove('hidden');
};

// ==================== Stampa Lista Spesa / Riordino Materiali ====================
UI.printListaSpesa = function (targetList = null) {
  const activeList = targetList || this._scorteState.activeList;
  const allItems = this._scorteState.items || [];

  // Filtra per lista attiva (se non "all")
  const candidateItems = activeList === 'all'
    ? allItems
    : allItems.filter(i => (i.lista || 'Generale') === activeList);

  // Filtra solo gli articoli che richiedono riordino (sotto scorta)
  const toReorder = candidateItems.filter(i => {
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    return min > q;
  });

  if (toReorder.length === 0) {
    this.showToast('Nessun articolo sotto scorta da acquistare per questa lista.', { type: 'info' });
    return;
  }

  // Ordina per Categoria poi per Nome
  toReorder.sort((a, b) => {
    const catA = (a.categoria || 'Generale').toLowerCase();
    const catB = (b.categoria || 'Generale').toLowerCase();
    if (catA !== catB) return catA.localeCompare(catB);
    return (a.nome || '').localeCompare(b.nome || '');
  });

  const listTitle = activeList === 'all'
    ? 'Tutte le Liste'
    : activeList;

  const today = new Date().toLocaleDateString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });

  let totalPreventivo = 0;
  toReorder.forEach(i => {
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    const price = Number(i.prezzoUnitario) || 0;
    const diff = min - q;
    totalPreventivo += (diff * price);
  });

  const printArea = document.getElementById('printArea');
  if (!printArea) return;

  printArea.innerHTML = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #000; padding: 0; margin: 0;">
      <!-- Intestazione Lista Spesa -->
      <div style="border-bottom: 2px solid #16a34a; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end;">
        <div>
          <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #15803d; letter-spacing: 0.05em; margin-bottom: 2px;">
            ⚜️ Reparto Scout Maori
          </div>
          <h1 style="font-size: 20px; font-weight: 900; margin: 0; line-height: 1.2; color: #111;">
            LISTA DELLA SPESA / RIORDINO
          </h1>
          <div style="font-size: 13px; font-weight: 700; color: #374151; margin-top: 4px;">
            Lista: <span style="color: #15803d;">${escapeHtml(listTitle)}</span>
          </div>
        </div>
        <div style="text-align: right; font-size: 11px; color: #4b5563; line-height: 1.5;">
          <div>Data stampa: <strong>${today}</strong></div>
          <div>Articoli da acquistare: <strong>${toReorder.length}</strong></div>
        </div>
      </div>

      <!-- Tabella Formato Spesa -->
      <table class="print-shopping-table" style="width: 100%; border-collapse: collapse; font-size: 11px;">
        <thead>
          <tr>
            <th style="width: 27%; text-align: left; background: #f3f4f6; border: 1.5px solid #374151; padding: 8px 6px; font-weight: 700; text-transform: uppercase;">Materiale</th>
            <th style="width: 13%; text-align: center; background: #f3f4f6; border: 1.5px solid #374151; padding: 8px 6px; font-weight: 700; text-transform: uppercase;">Acquistare</th>
            <th style="width: 16%; text-align: right; background: #f3f4f6; border: 1.5px solid #374151; padding: 8px 6px; font-weight: 700; text-transform: uppercase;">Preventivo Spesa</th>
            <th style="width: 14%; text-align: center; background: #f3f4f6; border: 1.5px solid #374151; padding: 8px 6px; font-weight: 700; text-transform: uppercase;">Prezzo Reale</th>
            <th style="width: 15%; text-align: center; background: #f3f4f6; border: 1.5px solid #374151; padding: 8px 6px; font-weight: 700; text-transform: uppercase;">Totale Materiale</th>
            <th style="width: 15%; text-align: left; background: #f3f4f6; border: 1.5px solid #374151; padding: 8px 6px; font-weight: 700; text-transform: uppercase;">Note</th>
          </tr>
        </thead>
        <tbody>
          ${toReorder.map(i => {
            const q = Number(i.quantita) || 0;
            const min = Number(i.quantitaMinima) || 0;
            const price = Number(i.prezzoUnitario) || 0;
            const diff = min - q;
            const cost = diff * price;
            const unita = i.unitaMisura || 'pz';
            const cat = (i.categoria || 'Generale').trim();
            const noteText = (i.note || '').trim();

            const customImg = (i.img || '').trim();
            const badgeInfo = resolveDistintivoBadge(i.nome, i.lista, i.categoria);
            const displayPrintSrc = customImg || (badgeInfo ? badgeInfo.src : '');
            const badgePrintImg = displayPrintSrc ? `
              <img src="${escapeHtml(displayPrintSrc)}" alt="${escapeHtml(i.nome)}" style="width: 22px; height: 22px; object-fit: cover; border-radius: 9999px; flex-shrink: 0; vertical-align: middle; border: 1px solid #d1d5db;" onerror="this.style.display='none';" />
            ` : '';

            return `
              <tr style="page-break-inside: avoid;">
                <td style="border: 1px solid #4b5563; padding: 7px 6px; vertical-align: middle;">
                  <div style="font-weight: 700; font-size: 12px; color: #111; display: flex; align-items: center; gap: 6px;">
                    ${badgePrintImg}
                    <span>${escapeHtml(i.nome)}</span>
                  </div>
                  <div style="font-size: 9.5px; color: #555; margin-top: 1px;">
                    ${escapeHtml(cat)}${activeList === 'all' && i.lista ? ` &bull; ${escapeHtml(i.lista)}` : ''}
                  </div>
                </td>
                <td style="border: 1px solid #4b5563; padding: 7px 6px; text-align: center; vertical-align: middle;">
                  <span style="font-weight: 800; font-size: 12.5px; color: #111;">${diff} ${escapeHtml(unita)}</span>
                </td>
                <td style="border: 1px solid #4b5563; padding: 7px 6px; text-align: right; vertical-align: middle; white-space: nowrap;">
                  <div style="font-weight: 700; font-size: 12px; color: #111;">€ ${cost.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                  ${price > 0 ? `<div style="font-size: 9px; color: #666;">(${price.toFixed(2)} €/${escapeHtml(unita)})</div>` : ''}
                </td>
                <td style="border: 1px solid #4b5563; padding: 7px 6px; text-align: center; vertical-align: middle;">
                  <div class="write-box" style="border: 1.5px solid #374151; border-radius: 4px; height: 28px; width: 68px; margin: 0 auto; display: flex; align-items: center; padding-left: 5px; font-size: 11px; color: #4b5563; background: #fff;">
                    €&nbsp;
                  </div>
                </td>
                <td style="border: 1px solid #4b5563; padding: 7px 6px; text-align: center; vertical-align: middle;">
                  <div class="write-box" style="border: 1.5px solid #374151; border-radius: 4px; height: 28px; width: 75px; margin: 0 auto; display: flex; align-items: center; padding-left: 5px; font-size: 11px; color: #4b5563; background: #fff;">
                    €&nbsp;
                  </div>
                </td>
                <td style="border: 1px solid #4b5563; padding: 7px 6px; vertical-align: middle;">
                  ${noteText ? `<div style="font-size: 9.5px; color: #222; margin-bottom: 2px;">${escapeHtml(noteText)}</div>` : ''}
                  <div style="border-bottom: 1px dashed #9ca3af; height: 12px;"></div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
        <tfoot>
          <tr style="border-top: 2px solid #000; background: #f3f4f6; page-break-inside: avoid;">
            <td colspan="2" style="border: 1.5px solid #374151; padding: 10px 8px; text-align: right; font-weight: 800; font-size: 12px; text-transform: uppercase;">
              TOTALE PREVENTIVO ATTESO:
            </td>
            <td style="border: 1.5px solid #374151; padding: 10px 8px; text-align: right; font-weight: 900; font-size: 13.5px; white-space: nowrap; color: #000;">
              € ${totalPreventivo.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td colspan="3" style="border: 1.5px solid #374151; background: #f3f4f6;"></td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;

  window.print();
};

// ==================== Esportazione CSV ====================
UI.exportScorteCsv = function () {
  const activeList = this._scorteState.activeList;
  let items = this._scorteState.items || [];
  if (activeList !== 'all') {
    items = items.filter(i => (i.lista || 'Generale') === activeList);
  }

  if (items.length === 0) {
    this.showToast('Nessun articolo da esportare', { type: 'warning' });
    return;
  }

  const header = ['Nome', 'Lista', 'Categoria', 'Quantita', 'ScortaMinima', 'Unita', 'PrezzoUnitario', 'DaRiordinare', 'PreventivoRiordino', 'DataControllo', 'Note'];
  const rows = [header.join(',')];

  items.forEach(i => {
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    const price = Number(i.prezzoUnitario) || 0;
    const diff = Math.max(0, min - q);
    const cost = diff * price;

    const row = [
      `"${(i.nome || '').replace(/"/g, '""')}"`,
      `"${(i.lista || 'Generale').replace(/"/g, '""')}"`,
      `"${(i.categoria || 'Generale').replace(/"/g, '""')}"`,
      q,
      min,
      `"${i.unitaMisura || 'pz'}"`,
      price.toFixed(2),
      diff,
      cost.toFixed(2),
      `"${i.dataControllo || ''}"`,
      `"${(i.note || '').replace(/"/g, '""')}"`
    ];
    rows.push(row.join(','));
  });

  const csvContent = '\uFEFF' + rows.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  const fileSuffix = activeList !== 'all' ? activeList.replace(/\s+/g, '_') : 'Tutte';
  link.setAttribute('download', `Inventario_${fileSuffix}_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  this.showToast(`Inventario (${fileSuffix}) esportato in formato CSV`);
};

UI.exportRiordinoCsv = function () {
  const activeList = this._scorteState.activeList;
  let items = this._scorteState.items || [];
  if (activeList !== 'all') {
    items = items.filter(i => (i.lista || 'Generale') === activeList);
  }

  const toReorder = items.filter(i => (Number(i.quantitaMinima) || 0) > (Number(i.quantita) || 0));

  if (toReorder.length === 0) {
    this.showToast('Nessun articolo da riordinare in questa lista', { type: 'info' });
    return;
  }

  const header = ['Articolo', 'Lista', 'Categoria', 'QuantitaAttuale', 'ScortaObiettivo', 'QuantitaDaOrdinare', 'Unita', 'PrezzoUnitario', 'CostoTotale', 'Note'];
  const rows = [header.join(',')];

  let totalCost = 0;
  toReorder.forEach(i => {
    const q = Number(i.quantita) || 0;
    const min = Number(i.quantitaMinima) || 0;
    const price = Number(i.prezzoUnitario) || 0;
    const diff = min - q;
    const cost = diff * price;
    totalCost += cost;

    const row = [
      `"${(i.nome || '').replace(/"/g, '""')}"`,
      `"${(i.lista || 'Generale').replace(/"/g, '""')}"`,
      `"${(i.categoria || 'Generale').replace(/"/g, '""')}"`,
      q,
      min,
      diff,
      `"${i.unitaMisura || 'pz'}"`,
      price.toFixed(2),
      cost.toFixed(2),
      `"${(i.note || '').replace(/"/g, '""')}"`
    ];
    rows.push(row.join(','));
  });

  const listScope = activeList !== 'all' ? `TOTALE PREVENTIVO (${activeList})` : 'TOTALE PREVENTIVO';
  rows.push([`"${listScope}"`, '""', '""', '""', '""', '""', '""', '""', totalCost.toFixed(2), '""'].join(','));

  const csvContent = '\uFEFF' + rows.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  const fileSuffix = activeList !== 'all' ? activeList.replace(/\s+/g, '_') : 'Tutte';
  link.setAttribute('download', `Ordine_Riordino_${fileSuffix}_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  this.showToast(`Lista riordino (${fileSuffix}) esportata in formato CSV`);
};

export { UI, DATA };

