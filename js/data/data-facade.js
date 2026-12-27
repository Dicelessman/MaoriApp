/**
 * Data Facade - Layer di astrazione per accesso ai dati
 * @module data/data-facade
 */
import { LocalAdapter } from './adapters/local-adapter.js';
import { FirestoreAdapter } from './adapters/firestore-adapter.js';
class CacheManager {
    cache;
    defaultTTL;
    constructor() {
        this.cache = new Map();
        this.defaultTTL = 5 * 60 * 1000; // 5 minuti
    }
    _storageKey(key) {
        return `maori_data_cache_${key}`;
    }
    _hydrateFromStorage(key) {
        if (typeof sessionStorage === 'undefined' || key !== 'loadAll')
            return null;
        try {
            const raw = sessionStorage.getItem(this._storageKey(key));
            if (!raw)
                return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || !parsed.value)
                return null;
            const entry = {
                value: parsed.value,
                expires: Number(parsed.expires) || 0,
                needsRefresh: Boolean(parsed.needsRefresh),
                timestamp: Number(parsed.timestamp) || Date.now()
            };
            this.cache.set(key, entry);
            return entry;
        }
        catch {
            return null;
        }
    }
    get(key, allowStale = false) {
        let entry = this.cache.get(key);
        if (!entry) {
            entry = this._hydrateFromStorage(key);
        }
        if (!entry)
            return null;
        const now = Date.now();
        const isExpired = now > entry.expires;
        if (!isExpired) {
            return entry.value;
        }
        if (allowStale) {
            entry.needsRefresh = true;
            return entry.value;
        }
        this.cache.delete(key);
        try {
            if (typeof sessionStorage !== 'undefined' && key === 'loadAll') {
                sessionStorage.removeItem(this._storageKey(key));
            }
        }
        catch { }
        return null;
    }
    set(key, value, ttl = null) {
        const entry = {
            value,
            expires: Date.now() + (ttl || this.defaultTTL),
            needsRefresh: false,
            timestamp: Date.now()
        };
        this.cache.set(key, entry);
        if (typeof sessionStorage !== 'undefined' && key === 'loadAll') {
            try {
                sessionStorage.setItem(this._storageKey(key), JSON.stringify(entry));
            }
            catch { }
        }
    }
    invalidate(key = null) {
        if (key === null) {
            this.cache.clear();
            try {
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.removeItem(this._storageKey('loadAll'));
                }
            }
            catch { }
        }
        else {
            this.cache.delete(key);
            try {
                if (typeof sessionStorage !== 'undefined' && key === 'loadAll') {
                    sessionStorage.removeItem(this._storageKey(key));
                }
            }
            catch { }
        }
    }
    needsRefresh(key) {
        const entry = this.cache.get(key) || this._hydrateFromStorage(key);
        return entry ? (entry.needsRefresh || Date.now() > entry.expires) : true;
    }
}
export const DATA = {
    adapter: new LocalAdapter(), // Force cast until adapters are typed
    cache: new CacheManager(),
    useFirestore() {
        this.adapter = new FirestoreAdapter();
        this.cache.invalidate();
    },
    useLocal() {
        this.adapter = new LocalAdapter();
        this.cache.invalidate();
    },
    _normalizeLoadedData(data) {
        if (data && Array.isArray(data.scouts)) {
            data.allScouts = [...data.scouts]; // Keep a copy of all scouts
            data.scouts = data.scouts.filter(s => !s.archived);
        }
        return data;
    },
    async loadAll(forceRefresh = false) {
        const cacheKey = 'loadAll';
        if (this.adapter instanceof LocalAdapter) {
            return await this.adapter.loadAll();
        }
        if (!forceRefresh) {
            const cached = this.cache.get(cacheKey, true);
            if (cached && !this.cache.needsRefresh(cacheKey)) {
                try {
                    console.info('[Cache] loadAll HIT (fresh)');
                }
                catch { }
                return cached;
            }
            if (cached && this.cache.needsRefresh(cacheKey)) {
                try {
                    console.info('[Cache] loadAll HIT (stale, revalidating...)');
                }
                catch { }
                this.adapter.loadAll().then(fresh => {
                    this.cache.set(cacheKey, this._normalizeLoadedData(fresh));
                    try {
                        console.info('[Cache] loadAll REVALIDATED');
                    }
                    catch { }
                }).catch(err => {
                    console.warn('[Cache] Background refresh failed:', err);
                });
                return cached;
            }
        }
        try {
            console.info('[Cache] loadAll MISS, fetching from Firestore...');
        }
        catch { }
        const data = this._normalizeLoadedData(await this.adapter.loadAll());

        this.cache.set(cacheKey, data);
        return data;
    },

    /**
     * Carica solo gli esploratori archiviati
     * @returns {Promise<Array>}
     */
    async loadArchived() {
        // Logica ottimizzata: riusa la cache di loadAll se disponibile
        const allData = await this.loadAll();
        if (allData.allScouts) {
            return allData.allScouts.filter(s => s.archived === true);
        }
        // Fallback (non dovrebbe accadere se loadAll popola allScouts)
        return [];
    },
    _invalidateCache() {
        this.cache.invalidate('loadAll');
        try {
            console.info('[Cache] Invalidated after write operation');
        }
        catch { }
    },
    async addActivity(p, currentUser) {
        const result = await this.adapter.addActivity(p, currentUser);
        this._invalidateCache();
        return result;
    },
    async updateActivity(p, currentUser) {
        const result = await this.adapter.updateActivity(p, currentUser);
        const cached = this.cache.get('loadAll', true);
        if (cached && Array.isArray(cached.activities)) {
            const idx = cached.activities.findIndex(a => a.id === p.id);
            if (idx >= 0) {
                cached.activities[idx] = { ...cached.activities[idx], ...p };
            }
        } else {
            this._invalidateCache();
        }
        return result;
    },
    async deleteActivity(id, currentUser) {
        const result = await this.adapter.deleteActivity(id, currentUser);
        this._invalidateCache();
        return result;
    },
    async addStaff(p, currentUser) {
        const result = await this.adapter.addStaff(p, currentUser);
        this._invalidateCache();
        return result;
    },
    async updateStaff(p, currentUser) {
        const result = await this.adapter.updateStaff(p, currentUser);
        const cached = this.cache.get('loadAll', true);
        if (cached && Array.isArray(cached.staff)) {
            const idx = cached.staff.findIndex(s => s.id === p.id);
            if (idx >= 0) {
                cached.staff[idx] = { ...cached.staff[idx], ...p };
            }
        } else {
            this._invalidateCache();
        }
        return result;
    },
    async deleteStaff(id, currentUser) {
        const result = await this.adapter.deleteStaff(id, currentUser);
        this._invalidateCache();
        return result;
    },
    async addScout(p, currentUser) {
        const result = await this.adapter.addScout(p, currentUser);
        this._invalidateCache();
        return result;
    },
    async updateScout(id, p, currentUser) {
        const result = await this.adapter.updateScout({ id, ...p }, currentUser);
        const cached = this.cache.get('loadAll', true);
        if (cached && Array.isArray(cached.scouts)) {
            const idx = cached.scouts.findIndex(s => s.id === id);
            if (idx >= 0) {
                cached.scouts[idx] = { ...cached.scouts[idx], ...p };
            }
            if (Array.isArray(cached.allScouts)) {
                const aIdx = cached.allScouts.findIndex(s => s.id === id);
                if (aIdx >= 0) {
                    cached.allScouts[aIdx] = { ...cached.allScouts[aIdx], ...p };
                }
            }
        } else {
            this._invalidateCache();
        }
        return result;
    },
    async deleteScout(id, currentUser) {
        const result = await this.adapter.deleteScout(id, currentUser);
        this._invalidateCache();
        return result;
    },
    async updatePresence(p, currentUser) {
        const result = await this.adapter.updatePresence(p, currentUser);
        const cached = this.cache.get('loadAll', true);
        if (cached && Array.isArray(cached.presences)) {
            const { field, value, scoutId, activityId } = p;
            const existing = cached.presences.find(item =>
                item.esploratoreId === scoutId && item.attivitaId === activityId
            );
            if (existing) {
                existing[field] = value;
                if (field === 'pagato' && !value) existing.tipoPagamento = null;
            } else {
                cached.presences.push({
                    esploratoreId: scoutId,
                    attivitaId: activityId,
                    [field]: value
                });
            }
        } else {
            this._invalidateCache();
        }
        return result;
    },
    async deletePresence(id, currentUser) {
        const result = await this.adapter.deletePresence(id, currentUser);
        this._invalidateCache();
        return result;
    },
    // Budgets
    async getBudgetByActivity(activityId) {
        return await this.adapter.getBudgetByActivity(activityId);
    },
    async saveBudget(budget, currentUser) {
        return await this.adapter.saveBudget(budget, currentUser);
    },
    // Configuration
    async getPatrols() {
        const cacheKey = 'patrols';
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getPatrols();
        this.cache.set(cacheKey, data);
        return data;
    },
    async savePatrols(list, currentUser) {
        const result = await this.adapter.savePatrols(list, currentUser);
        this.cache.invalidate('patrols');
        return result;
    },
    // Custom Deadlines / Scadenze
    async getCustomDeadlines() {
        const cacheKey = 'customDeadlines';
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getCustomDeadlines();
        this.cache.set(cacheKey, data, 2 * 60 * 1000);
        return data;
    },
    async addCustomDeadline(deadline, currentUser) {
        const result = await this.adapter.addCustomDeadline(deadline, currentUser);
        this.cache.invalidate('customDeadlines');
        return result;
    },
    async updateCustomDeadline(id, deadline, currentUser) {
        const result = await this.adapter.updateCustomDeadline(id, deadline, currentUser);
        this.cache.invalidate('customDeadlines');
        return result;
    },
    async deleteCustomDeadline(id, currentUser) {
        const result = await this.adapter.deleteCustomDeadline(id, currentUser);
        this.cache.invalidate('customDeadlines');
        return result;
    },
    // Inventory / Scorte & Liste
    async getListeScorte() {
        const cacheKey = 'liste_scorte';
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getListeScorte();
        this.cache.set(cacheKey, data, 5 * 60 * 1000);
        return data;
    },
    async addListaScorta(nome, currentUser) {
        const result = await this.adapter.addListaScorta(nome, currentUser);
        this.cache.invalidate('liste_scorte');
        return result;
    },
    async deleteListaScorta(nome, currentUser) {
        const result = await this.adapter.deleteListaScorta(nome, currentUser);
        this.cache.invalidate('liste_scorte');
        this.cache.invalidate('scorte');
        return result;
    },
    async renameListaScorta(oldName, newName, currentUser) {
        const result = await this.adapter.renameListaScorta(oldName, newName, currentUser);
        this.cache.invalidate('liste_scorte');
        this.cache.invalidate('scorte');
        return result;
    },
    async getScorte() {
        const cacheKey = 'scorte';
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getScorte();
        this.cache.set(cacheKey, data, 2 * 60 * 1000);
        return data;
    },
    async addScorta(item, currentUser) {
        const result = await this.adapter.addScorta(item, currentUser);
        this.cache.invalidate('scorte');
        return result;
    },
    async updateScorta(id, updates, currentUser) {
        const result = await this.adapter.updateScorta(id, updates, currentUser);
        this.cache.invalidate('scorte');
        return result;
    },
    async deleteScorta(id, currentUser) {
        const result = await this.adapter.deleteScorta(id, currentUser);
        this.cache.invalidate('scorte');
        return result;
    },
    async importScorteBatch(items, replaceExisting = false, currentUser) {
        const result = await this.adapter.importScorteBatch(items, replaceExisting, currentUser);
        this.cache.invalidate('scorte');
        return result;
    },
    // Gara di Reparto - Categorie
    async getGaraCategories(annoScout = null) {
        const cacheKey = `gara_categories_${annoScout || 'all'}`;
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getGaraCategories(annoScout);
        this.cache.set(cacheKey, data, 5 * 60 * 1000);
        return data;
    },
    async addGaraCategory(category, currentUser) {
        const result = await this.adapter.addGaraCategory(category, currentUser);
        this.cache.invalidate();
        return result;
    },
    async updateGaraCategory(id, updates, currentUser) {
        const result = await this.adapter.updateGaraCategory(id, updates, currentUser);
        this.cache.invalidate();
        return result;
    },
    async deleteGaraCategory(id, currentUser) {
        const result = await this.adapter.deleteGaraCategory(id, currentUser);
        this.cache.invalidate();
        return result;
    },
    // Gara di Reparto - Punti
    async getGaraPunti(annoScout = null) {
        const cacheKey = `gara_punti_${annoScout || 'all'}`;
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getGaraPunti(annoScout);
        this.cache.set(cacheKey, data, 2 * 60 * 1000);
        return data;
    },
    async addGaraPunti(entryOrArray, currentUser) {
        const result = await this.adapter.addGaraPunti(entryOrArray, currentUser);
        this.cache.invalidate();
        return result;
    },
    async updateGaraPunti(id, updates, currentUser) {
        const result = await this.adapter.updateGaraPunti(id, updates, currentUser);
        this.cache.invalidate();
        return result;
    },
    async deleteGaraPunti(id, currentUser) {
        const result = await this.adapter.deleteGaraPunti(id, currentUser);
        this.cache.invalidate();
        return result;
    },
    async getAuditLogs(limitCount = 100) {
        if (typeof this.adapter.getAuditLogs === 'function') {
            return await this.adapter.getAuditLogs(limitCount);
        }
        return [];
    },

    // ── Access Requests ──────────────────────────────────────────────────────
    async addAccessRequest(p) {
        if (typeof this.adapter.addAccessRequest === 'function') {
            const result = await this.adapter.addAccessRequest(p);
            this._invalidateCache();
            return result;
        }
        throw new Error('addAccessRequest non supportato dall\'adapter corrente');
    },
    async getAccessRequests() {
        if (typeof this.adapter.getAccessRequests === 'function') {
            return await this.adapter.getAccessRequests();
        }
        return [];
    },
    async approveAccessRequest(requestId, currentUser) {
        if (typeof this.adapter.approveAccessRequest === 'function') {
            const result = await this.adapter.approveAccessRequest(requestId, currentUser);
            this._invalidateCache();
            return result;
        }
        throw new Error('approveAccessRequest non supportato dall\'adapter corrente');
    },
    async rejectAccessRequest(requestId, reason, currentUser) {
        if (typeof this.adapter.rejectAccessRequest === 'function') {
            return await this.adapter.rejectAccessRequest(requestId, reason, currentUser);
        }
        throw new Error('rejectAccessRequest non supportato dall\'adapter corrente');
    },

    // ── Menù & Cambusa ────────────────────────────────────────────────────────
    async getRicette() {
        const cacheKey = 'ricette';
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getRicette();
        this.cache.set(cacheKey, data, 3 * 60 * 1000);
        return data;
    },
    async getRicetta(id) {
        if (typeof this.adapter.getRicetta === 'function') {
            return await this.adapter.getRicetta(id);
        }
        const all = await this.getRicette();
        return all.find(r => r.id === id) || null;
    },
    async addRicetta(recipe, currentUser) {
        const result = await this.adapter.addRicetta(recipe, currentUser);
        this.cache.invalidate('ricette');
        return result;
    },
    async updateRicetta(id, updates, currentUser) {
        const result = await this.adapter.updateRicetta(id, updates, currentUser);
        this.cache.invalidate('ricette');
        return result;
    },
    async deleteRicetta(id, currentUser) {
        const result = await this.adapter.deleteRicetta(id, currentUser);
        this.cache.invalidate('ricette');
        return result;
    },
    async importRicetteBatch(items, replaceExisting = false, currentUser) {
        const result = await this.adapter.importRicetteBatch(items, replaceExisting, currentUser);
        this.cache.invalidate('ricette');
        return result;
    },

    async getMenus(attivitaId = null) {
        const cacheKey = `menu_${attivitaId || 'all'}`;
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getMenus(attivitaId);
        this.cache.set(cacheKey, data, 2 * 60 * 1000);
        return data;
    },
    async getMenu(id) {
        if (typeof this.adapter.getMenu === 'function') {
            return await this.adapter.getMenu(id);
        }
        const all = await this.getMenus();
        return all.find(m => m.id === id) || null;
    },
    async saveMenu(menuData, currentUser) {
        const result = await this.adapter.saveMenu(menuData, currentUser);
        this.cache.invalidate('menu_all');
        if (menuData.attivitaId) {
            this.cache.invalidate(`menu_${menuData.attivitaId}`);
        }
        return result;
    },
    async deleteMenu(id, currentUser) {
        const result = await this.adapter.deleteMenu(id, currentUser);
        this.cache.invalidate('menu_all');
        return result;
    },

    async getAlimenti() {
        const cacheKey = 'alimenti';
        const cached = this.cache.get(cacheKey);
        if (cached) return cached;
        const data = await this.adapter.getAlimenti();
        this.cache.set(cacheKey, data, 10 * 60 * 1000);
        return data;
    },
    async getAlimento(id) {
        if (typeof this.adapter.getAlimento === 'function') {
            return await this.adapter.getAlimento(id);
        }
        const all = await this.getAlimenti();
        return all.find(a => a.id === id) || null;
    },
    async saveAlimento(alimento, currentUser) {
        const result = await this.adapter.saveAlimento(alimento, currentUser);
        this.cache.invalidate('alimenti');
        return result;
    },
    async saveAlimentiBatch(alimentiList, currentUser) {
        const result = await this.adapter.saveAlimentiBatch(alimentiList, currentUser);
        this.cache.invalidate('alimenti');
        return result;
    },

    async getActivities() {
        if (typeof this.adapter.getActivities === 'function') {
            return await this.adapter.getActivities();
        }
        const all = await this.loadAll();
        return all?.activities || [];
    },
    async getScouts() {
        if (typeof this.adapter.getScouts === 'function') {
            return await this.adapter.getScouts();
        }
        const all = await this.loadAll();
        return all?.scouts || [];
    },
};

