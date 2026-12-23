// @ts-nocheck
/**
 * FirestoreAdapter - Adattatore per dati remoti su Firebase
 * @module data/adapters/firestore-adapter
 */
// @ts-ignore
import { db, auth, messaging, collection, doc, getDocs, addDoc, setDoc, deleteDoc, getDoc, query, limit, startAfter, orderBy, where, Timestamp } from '../../core/firebase.js';
import { COLLECTIONS } from '../../utils/constants.js';
export class FirestoreAdapter {
    db;
    auth;
    messaging;
    cols;
    constructor() {
        this.db = db;
        this.auth = auth;
        this.messaging = messaging;
        this.cols = {
            scouts: collection(db, COLLECTIONS.SCOUTS),
            staff: collection(db, COLLECTIONS.STAFF),
            activities: collection(db, COLLECTIONS.ACTIVITIES),
            presences: collection(db, COLLECTIONS.PRESENCES),
            accessRequests: collection(db, 'access_requests'),
            ricette: collection(db, COLLECTIONS.RICETTE || 'ricette'),
            menu: collection(db, COLLECTIONS.MENU || 'menu'),
            alimenti: collection(db, COLLECTIONS.ALIMENTI || 'alimenti')
        };
    }
    async loadAll(options = {}) {
        const { useSelect = false, pageSize = null } = options;
        const timers = { start: (typeof performance !== 'undefined' ? performance.now() : Date.now()) };
        const timed = async (label, promise) => {
            const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
            const res = await promise;
            const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
            timers[label] = Math.round(t1 - t0);
            return res;
        };
        const safeDocs = async (label, queryOrRef, fallback = []) => {
            try {
                const snap = await timed(label, getDocs(queryOrRef));
                return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            } catch (e) {
                console.warn(`[Firestore] Could not load ${label} in loadAll:`, e?.message || e);
                return fallback;
            }
        };
        const currentUser = this.auth?.currentUser || null;
        let scouts = [];
        try {
            const scoutsSnap = await timed('scouts', getDocs(this.cols.scouts));
            scouts = scoutsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        } catch (e) {
            const byId = new Map();
            if (currentUser?.uid) {
                const byUid = await safeDocs('scouts_self_uid', query(this.cols.scouts, where('uid', '==', currentUser.uid)));
                byUid.forEach((s) => byId.set(s.id, s));
            }
            if (currentUser?.email) {
                const emailLower = currentUser.email.trim().toLowerCase();
                const byEmail = await safeDocs('scouts_self_email', query(this.cols.scouts, where('anag_email', '==', emailLower)));
                byEmail.forEach((s) => byId.set(s.id, s));
            }
            scouts = Array.from(byId.values());
        }
        let [staff, activities, presences] = await Promise.all([
            safeDocs('staff', this.cols.staff),
            safeDocs('activities', this.cols.activities),
            safeDocs('presences', this.cols.presences)
        ]);

        // Fallback diretto per il proprio documento staff/{uid} (sempre autorizzato dalle rules)
        if (currentUser?.uid && !staff.some((s) => s.id === currentUser.uid || s.uid === currentUser.uid)) {
            try {
                const selfStaffSnap = await getDoc(doc(this.db, COLLECTIONS.STAFF, currentUser.uid));
                if (selfStaffSnap.exists()) {
                    staff = [{ id: selfStaffSnap.id, ...selfStaffSnap.data() }, ...staff];
                }
            } catch (e) {
                console.warn('[Firestore] Could not load self staff doc:', e?.message || e);
            }
        }

        let accessRequests = [];
        try {
            const reqSnap = await timed('accessRequests', getDocs(this.cols.accessRequests));
            accessRequests = reqSnap.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                createdAt: doc.data().createdAt?.toDate ? doc.data().createdAt.toDate() : doc.data().createdAt,
                updatedAt: doc.data().updatedAt?.toDate ? doc.data().updatedAt.toDate() : doc.data().updatedAt,
            }));
        } catch (e) {
            console.warn('[Firestore] Could not load access_requests in loadAll:', e?.message || e);
        }

        const tEnd = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        timers.total = Math.round(tEnd - timers.start);
        try {
            console.info('[Perf] Firestore loadAll ms:', timers);
        }
        catch { }
        return {
            scouts,
            staff,
            activities,
            presences,
            accessRequests
        };
    }
    /**
     * Carica dati paginati da una collezione
     */
    async loadCollectionPaginated(collectionName, options = {}) {
        const { pageSize = 50, orderByField = null, orderDirection = 'asc', startAfterDoc = null, selectFields = null } = options;
        let q = query(this.cols[collectionName]);
        // Ordina se richiesto
        if (orderByField) {
            q = query(q, orderBy(orderByField, orderDirection));
        }
        // Pagina
        if (pageSize) {
            q = query(q, limit(pageSize));
        }
        // Continua da documento specifico
        if (startAfterDoc) {
            q = query(q, startAfter(startAfterDoc));
        }
        const snapshot = await getDocs(q);
        const docs = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        const lastDoc = snapshot.docs[snapshot.docs.length - 1] || null;
        return { docs, lastDoc, hasMore: snapshot.docs.length === pageSize };
    }
    /**
     * Query con filtri e limiti
     */
    async queryCollection(collectionName, filters = {}, options = {}) {
        let q = query(this.cols[collectionName]);
        // Applica filtri
        Object.entries(filters).forEach(([field, value]) => {
            q = query(q, where(field, '==', value));
        });
        // Ordinamento
        if (options.orderBy) {
            q = query(q, orderBy(options.orderBy, options.orderDirection || 'asc'));
        }
        // Limite
        if (options.limit) {
            q = query(q, limit(options.limit));
        }
        const snapshot = await getDocs(q);
        return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    }
    // Activities
    async addActivity({ tipo, data, dataFine, descrizione, costo, oraInizio, oraFine, ...extraFields }, currentUser) {
        // Converti data a Timestamp se è un Date object
        const dataTimestamp = data instanceof Date ? Timestamp.fromDate(data) : data;
        const dataFineTimestamp = dataFine instanceof Date ? Timestamp.fromDate(dataFine) : (dataFine || null);

        // Converti costo a numero (se è stringa o undefined/null)
        const costoNum = costo !== undefined && costo !== null && costo !== '' ? Number(costo) : 0;
        const activityPayload = {
            tipo,
            data: dataTimestamp,
            dataFine: dataFineTimestamp,
            descrizione,
            costo: costoNum
        };
        if (oraInizio !== undefined) activityPayload.oraInizio = oraInizio;
        if (oraFine !== undefined) activityPayload.oraFine = oraFine;
        Object.entries(extraFields).forEach(([k, v]) => {
            if (v !== undefined) activityPayload[k] = v;
        });

        const ref = await addDoc(this.cols.activities, activityPayload);
        return ref.id;
    }
    async updateActivity({ id, tipo, data, dataFine, descrizione, costo, oraInizio, oraFine, ...extraFields }, currentUser) {
        // Costruisce il payload filtrando i campi undefined (Firestore non li accetta)
        const payload = {};

        // Campi standard: inclusi solo se definiti
        if (tipo !== undefined) payload.tipo = tipo;
        if (data !== undefined) {
            payload.data = data instanceof Date ? Timestamp.fromDate(data) : data;
        }
        if (dataFine !== undefined) {
            payload.dataFine = dataFine instanceof Date ? Timestamp.fromDate(dataFine) : (dataFine || null);
        }
        if (descrizione !== undefined) payload.descrizione = descrizione;
        if (costo !== undefined && costo !== null && costo !== '') {
            payload.costo = Number(costo);
        } else if (costo !== undefined) {
            payload.costo = 0;
        }
        if (oraInizio !== undefined) payload.oraInizio = oraInizio;
        if (oraFine !== undefined) payload.oraFine = oraFine;

        // Campi extra (es. idMeetingCngei, cngei_sync_date): inclusi solo se definiti
        Object.entries(extraFields).forEach(([k, v]) => {
            if (v !== undefined) payload[k] = v;
        });

        await setDoc(doc(this.db, 'activities', id), payload, { merge: true });
    }
    async deleteActivity(id, currentUser) {
        await deleteDoc(doc(this.db, 'activities', id));
    }
    // Staff
    async addStaff({ nome, cognome, email }, currentUser) {
        const ref = await addDoc(this.cols.staff, { nome, cognome, email });
        return ref.id;
    }
    async updateStaff({ id, nome, cognome, email, ruolo }, currentUser) {
        await setDoc(doc(this.db, 'staff', id), { nome, cognome, email, ruolo }, { merge: true });
    }
    async deleteStaff(id, currentUser) {
        await deleteDoc(doc(this.db, 'staff', id));
    }
    // Scouts
    async addScout({ nome, cognome, ...rest }, currentUser) {
        const ref = await addDoc(this.cols.scouts, { nome, cognome, ...rest });
        return ref.id;
    }
    async updateScout({ id, ...data }, currentUser) {
        await setDoc(doc(this.db, 'scouts', id), data, { merge: true });
    }
    async deleteScout(id, currentUser) {
        await deleteDoc(doc(this.db, 'scouts', id));
    }
    // Presences
    async updatePresence({ field, value, scoutId, activityId }, currentUser) {
        const presenceRef = doc(this.db, 'presences', `${scoutId}_${activityId}`);
        const presenceSnap = await getDoc(presenceRef);
        if (presenceSnap.exists()) {
            await setDoc(presenceRef, { [field]: value }, { merge: true });
        }
        else {
            await setDoc(presenceRef, {
                esploratoreId: scoutId,
                attivitaId: activityId,
                [field]: value
            });
        }
    }
    async deletePresence(presenceKey, currentUser) {
        await deleteDoc(doc(this.db, 'presences', presenceKey));
    }
    // Budgets
    async getBudgetByActivity(activityId) {
        const docRef = doc(this.db, 'budgets', activityId);
        const snap = await getDoc(docRef);
        if (snap.exists()) {
            return Object.assign({ activityId }, snap.data());
        }
        return null;
    }
    async saveBudget(budget, currentUser) {
        await setDoc(doc(this.db, 'budgets', budget.activityId), budget, { merge: true });
    }

    // Configuration
    async getPatrols() {
        const docRef = doc(this.db, 'configuration', 'pattuglie');
        const snap = await getDoc(docRef);
        if (snap.exists()) {
            return snap.data().list || [];
        }
        return ["Aironi", "Marmotte"]; // Default
    }

    async savePatrols(list, currentUser) {
        await setDoc(doc(this.db, 'configuration', 'pattuglie'), { list }, { merge: true });
    }

    // Deadlines / Scadenze
    async getCustomDeadlines() {
        try {
            const snap = await getDocs(collection(this.db, 'scadenze'));
            return snap.docs.map((d) => ({
                id: d.id,
                ...d.data(),
                createdAt: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : d.data().createdAt,
                updatedAt: d.data().updatedAt?.toDate ? d.data().updatedAt.toDate() : d.data().updatedAt
            }));
        } catch (error) {
            console.error('Error fetching custom deadlines from Firestore:', error);
            return [];
        }
    }

    async addCustomDeadline(deadline, currentUser) {
        const payload = {
            ...deadline,
            completata: Boolean(deadline.completata),
            createdAt: Timestamp.now(),
            createdBy: currentUser?.email || currentUser?.uid || 'user'
        };
        const ref = await addDoc(collection(this.db, 'scadenze'), payload);
        return ref.id;
    }

    async updateCustomDeadline(id, deadline, currentUser) {
        const payload = {
            ...deadline,
            updatedAt: Timestamp.now()
        };
        await setDoc(doc(this.db, 'scadenze', id), payload, { merge: true });
    }

    async deleteCustomDeadline(id, currentUser) {
        await deleteDoc(doc(this.db, 'scadenze', id));
    }

    // Inventory / Scorte & Liste
    async getListeScorte() {
        try {
            const snap = await getDocs(collection(this.db, 'liste_scorte'));
            if (snap.empty) {
                const defaults = ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'];
                if (this.auth?.currentUser) {
                    try {
                        for (const nome of defaults) {
                            await this.addListaScorta(nome, this.auth.currentUser);
                        }
                    } catch (seedErr) {
                        console.warn('Auto-seed liste_scorte skipped or failed:', seedErr?.message || seedErr);
                    }
                }
                return defaults;
            }
            const names = snap.docs.map(d => d.data().nome).filter(Boolean);
            if (!names.includes('Generale')) names.push('Generale');
            return names;
        } catch (error) {
            console.error('Error fetching liste_scorte from Firestore:', error);
            return ['Campo Estivo', 'Uniformi', 'Distintivi', 'Generale'];
        }
    }

    async addListaScorta(nome, currentUser) {
        const cleanName = (nome || '').trim();
        if (!cleanName) return '';
        const user = currentUser || this.auth?.currentUser;
        try {
            const snap = await getDocs(collection(this.db, 'liste_scorte'));
            const exists = snap.docs.some(d => d.data().nome?.toLowerCase() === cleanName.toLowerCase());
            if (!exists) {
                await addDoc(collection(this.db, 'liste_scorte'), {
                    nome: cleanName,
                    createdAt: Timestamp.now(),
                    createdBy: user?.email || user?.uid || 'user'
                });
            }
            return cleanName;
        } catch (error) {
            console.error('Error adding lista_scorta:', error);
            return cleanName;
        }
    }

    async deleteListaScorta(nome, currentUser) {
        const cleanName = (nome || '').trim();
        if (!cleanName) return;
        try {
            const snap = await getDocs(collection(this.db, 'liste_scorte'));
            for (const d of snap.docs) {
                if (d.data().nome === cleanName) {
                    await deleteDoc(d.ref);
                }
            }
            // Aggiorna gli articoli associati a questa lista impostandoli a 'Generale'
            const scorteSnap = await getDocs(collection(this.db, 'scorte'));
            for (const d of scorteSnap.docs) {
                if (d.data().lista === cleanName) {
                    await setDoc(d.ref, { lista: 'Generale', updatedAt: Timestamp.now() }, { merge: true });
                }
            }
        } catch (error) {
            console.error('Error deleting lista_scorta:', error);
        }
    }

    async renameListaScorta(oldName, newName, currentUser) {
        const oldClean = (oldName || '').trim();
        const newClean = (newName || '').trim();
        if (!oldClean || !newClean) return;
        try {
            const snap = await getDocs(collection(this.db, 'liste_scorte'));
            for (const d of snap.docs) {
                if (d.data().nome === oldClean) {
                    await setDoc(d.ref, { nome: newClean, updatedAt: Timestamp.now() }, { merge: true });
                }
            }
            const scorteSnap = await getDocs(collection(this.db, 'scorte'));
            for (const d of scorteSnap.docs) {
                if (d.data().lista === oldClean) {
                    await setDoc(d.ref, { lista: newClean, updatedAt: Timestamp.now() }, { merge: true });
                }
            }
        } catch (error) {
            console.error('Error renaming lista_scorta:', error);
        }
    }

    // Inventory / Scorte
    async getScorte() {
        try {
            const snap = await getDocs(collection(this.db, 'scorte'));
            if (snap.empty) {
                // Inserisci subito 3 elementi di test se vuoto
                const testItems = [
                    {
                        nome: 'Picchetti tenda a V (20 cm)',
                        categoria: 'Campeggio',
                        lista: 'Campo Estivo',
                        quantita: 24,
                        quantitaMinima: 50,
                        unitaMisura: 'pz',
                        prezzoUnitario: 1.20,
                        dataControllo: new Date().toISOString().split('T')[0],
                        note: 'Per pattuglie, cassa verde'
                    },
                    {
                        nome: 'Cordino canapa 6mm (matassa 50m)',
                        categoria: 'Pionieristica',
                        lista: 'Campo Estivo',
                        quantita: 4,
                        quantitaMinima: 10,
                        unitaMisura: 'rotoli',
                        prezzoUnitario: 8.50,
                        dataControllo: new Date().toISOString().split('T')[0],
                        note: 'Costruzioni campo e legature'
                    },
                    {
                        nome: 'Disinfettante spray 250ml',
                        categoria: 'Pronto Soccorso',
                        lista: 'Generale',
                        quantita: 5,
                        quantitaMinima: 5,
                        unitaMisura: 'pz',
                        prezzoUnitario: 4.80,
                        dataControllo: new Date().toISOString().split('T')[0],
                        note: 'Cassetta medica reparto'
                    }
                ];
                if (this.auth?.currentUser) {
                    try {
                        for (const item of testItems) {
                            await this.addScorta(item, this.auth.currentUser);
                        }
                        const newSnap = await getDocs(collection(this.db, 'scorte'));
                        return newSnap.docs.map(d => ({ id: d.id, lista: d.data().lista || 'Generale', ...d.data() }));
                    } catch (seedErr) {
                        console.warn('Auto-seed scorte skipped or failed:', seedErr?.message || seedErr);
                    }
                }
                return testItems.map((item, idx) => ({ id: `sc_test_${idx + 1}`, ...item }));
            }
            return snap.docs.map((d) => ({
                id: d.id,
                lista: d.data().lista || 'Generale',
                ...d.data(),
                createdAt: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : d.data().createdAt,
                updatedAt: d.data().updatedAt?.toDate ? d.data().updatedAt.toDate() : d.data().updatedAt
            }));
        } catch (error) {
            console.error('Error fetching scorte from Firestore:', error);
            return [];
        }
    }

    async addScorta(item, currentUser) {
        const user = currentUser || this.auth?.currentUser;
        const payload = {
            nome: (item.nome || '').trim(),
            categoria: (item.categoria || 'Generale').trim(),
            lista: (item.lista || 'Generale').trim(),
            quantita: Number(item.quantita) || 0,
            quantitaMinima: Number(item.quantitaMinima) || 0,
            unitaMisura: (item.unitaMisura || 'pz').trim(),
            prezzoUnitario: Number(item.prezzoUnitario) || 0,
            dataControllo: item.dataControllo || new Date().toISOString().split('T')[0],
            note: (item.note || '').trim(),
            img: item.img || '',
            createdAt: Timestamp.now(),
            createdBy: user?.email || user?.uid || 'user'
        };
        const ref = await addDoc(collection(this.db, 'scorte'), payload);
        return ref.id;
    }

    async updateScorta(id, updates, currentUser) {
        const payload = {
            ...updates,
            updatedAt: Timestamp.now()
        };
        if (payload.lista !== undefined) payload.lista = (payload.lista || 'Generale').trim();
        if (payload.quantita !== undefined) payload.quantita = Number(payload.quantita);
        if (payload.quantitaMinima !== undefined) payload.quantitaMinima = Number(payload.quantitaMinima);
        if (payload.prezzoUnitario !== undefined) payload.prezzoUnitario = Number(payload.prezzoUnitario);

        await setDoc(doc(this.db, 'scorte', id), payload, { merge: true });
    }

    async deleteScorta(id, currentUser) {
        await deleteDoc(doc(this.db, 'scorte', id));
    }

    async importScorteBatch(items, replaceExisting = false, currentUser) {
        const user = currentUser || this.auth?.currentUser;
        if (replaceExisting) {
            const snap = await getDocs(collection(this.db, 'scorte'));
            for (const d of snap.docs) {
                await deleteDoc(d.ref);
            }
        }
        let count = 0;
        const knownLists = new Set();
        for (const item of items) {
            await this.addScorta(item, user);
            if (item.lista && item.lista !== 'Generale' && !knownLists.has(item.lista)) {
                knownLists.add(item.lista);
                try {
                    await this.addListaScorta(item.lista, user);
                } catch {
                    // lista aggiuntiva opzionale
                }
            }
            count++;
        }
        return count;
    }

    // ============================================================
    // Gara di Reparto - Categorie
    // ============================================================
    async getGaraCategories(annoScout = null) {
        try {
            const snap = await getDocs(collection(this.db, 'gara_categories'));
            if (snap.empty) {
                const defaultCats = [
                    { nome: 'Puntualità & Presenze', descrizione: 'Presenza puntuale in uniforme alle riunioni e uscite', icona: '⏰', puntiDefault: 10, annoScout: 'all', attiva: true },
                    { nome: 'Uniforme & Tenuta', descrizione: 'Uniforme completa e fazzolettone in ordine', icona: '👔', puntiDefault: 5, annoScout: 'all', attiva: true },
                    { nome: 'Angolo & Cassa di Ptg.', descrizione: 'Cura e pulizia angolo di pattuglia e cassa materiali', icona: '⛺', puntiDefault: 15, annoScout: 'all', attiva: true },
                    { nome: 'Animazione & Fuoco', descrizione: 'Bans, canti, sketch e partecipazione al fuoco serale', icona: '🔥', puntiDefault: 15, annoScout: 'all', attiva: true },
                    { nome: 'Cucina & Cambusa', descrizione: 'Menù, pulizia, puntualità dei pasti e gestione scorte', icona: '🍳', puntiDefault: 20, annoScout: 'all', attiva: true },
                    { nome: 'Giochi & Grandi Giochi', descrizione: 'Vittoria o piazzamento nelle sfide e tornei di reparto', icona: '🎯', puntiDefault: 20, annoScout: 'all', attiva: true },
                    { nome: 'Impresa di Pattuglia', descrizione: 'Ideazione, progettazione e realizzazione dell\'impresa', icona: '🛠️', puntiDefault: 50, annoScout: 'all', attiva: true },
                    { nome: 'Spirito di Pattuglia & Stile', descrizione: 'Stile scout, lealtà, allegria e spirito di servizio', icona: '⚜️', puntiDefault: 10, annoScout: 'all', attiva: true }
                ];
                if (this.auth?.currentUser) {
                    try {
                        for (const cat of defaultCats) {
                            await this.addGaraCategory(cat, this.auth.currentUser);
                        }
                        const newSnap = await getDocs(collection(this.db, 'gara_categories'));
                        const list = newSnap.docs.map(d => ({ id: d.id, ...d.data() }));
                        if (!annoScout || annoScout === 'all') return list;
                        return list.filter(c => !c.annoScout || c.annoScout === 'all' || c.annoScout === annoScout);
                    } catch (seedErr) {
                        console.warn('Auto-seed gara_categories skipped or failed:', seedErr?.message || seedErr);
                    }
                }
                const fallbackList = defaultCats.map((cat, idx) => ({ id: `cat_${idx + 1}`, ...cat }));
                if (!annoScout || annoScout === 'all') return fallbackList;
                return fallbackList.filter(c => !c.annoScout || c.annoScout === 'all' || c.annoScout === annoScout);
            }
            const list = snap.docs.map(d => ({
                id: d.id,
                ...d.data(),
                createdAt: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : d.data().createdAt,
                updatedAt: d.data().updatedAt?.toDate ? d.data().updatedAt.toDate() : d.data().updatedAt
            }));
            if (!annoScout || annoScout === 'all') return list;
            return list.filter(c => !c.annoScout || c.annoScout === 'all' || c.annoScout === annoScout);
        } catch (e) {
            console.error('Error fetching gara_categories from Firestore:', e);
            return [];
        }
    }

    async addGaraCategory(category, currentUser) {
        const user = currentUser || this.auth?.currentUser;
        const payload = {
            nome: (category.nome || '').trim(),
            descrizione: (category.descrizione || '').trim(),
            icona: (category.icona || '🏆').trim(),
            puntiDefault: Number(category.puntiDefault) || 10,
            annoScout: (category.annoScout || 'all').trim(),
            attiva: category.attiva !== undefined ? !!category.attiva : true,
            createdAt: Timestamp.now(),
            createdBy: user?.email || user?.uid || 'user'
        };
        const ref = await addDoc(collection(this.db, 'gara_categories'), payload);
        return ref.id;
    }

    async updateGaraCategory(id, updates, currentUser) {
        const payload = {
            ...updates,
            updatedAt: Timestamp.now()
        };
        if (payload.puntiDefault !== undefined) payload.puntiDefault = Number(payload.puntiDefault);
        await setDoc(doc(this.db, 'gara_categories', id), payload, { merge: true });
    }

    async deleteGaraCategory(id, currentUser) {
        await deleteDoc(doc(this.db, 'gara_categories', id));
    }

    // ============================================================
    // Gara di Reparto - Punti
    // ============================================================
    async getGaraPunti(annoScout = null) {
        try {
            const snap = await getDocs(collection(this.db, 'gara_punti'));
            const list = snap.docs.map(d => ({
                id: d.id,
                ...d.data(),
                createdAt: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : d.data().createdAt,
                updatedAt: d.data().updatedAt?.toDate ? d.data().updatedAt.toDate() : d.data().updatedAt
            }));
            if (!annoScout || annoScout === 'all') return list;
            return list.filter(p => !p.annoScout || p.annoScout === annoScout);
        } catch (e) {
            console.error('Error fetching gara_punti from Firestore:', e);
            return [];
        }
    }

    async addGaraPunti(entryOrArray, currentUser) {
        const entries = Array.isArray(entryOrArray) ? entryOrArray : [entryOrArray];
        const createdIds = [];
        for (const entry of entries) {
            const ptgName = (entry.pattuglia || entry.squadriglia || '').trim();
            const payload = {
                pattuglia: ptgName,
                squadriglia: ptgName,
                attivitaId: entry.attivitaId || null,
                attivitaNome: (entry.attivitaNome || '').trim(),
                categoriaId: entry.categoriaId || '',
                categoriaNome: (entry.categoriaNome || '').trim(),
                punti: Number(entry.punti) || 0,
                motivazione: (entry.motivazione || '').trim(),
                data: entry.data || new Date().toISOString().split('T')[0],
                annoScout: (entry.annoScout || '').trim(),
                assegnatoDa: currentUser?.email || 'staff',
                createdAt: Timestamp.now()
            };
            const ref = await addDoc(collection(this.db, 'gara_punti'), payload);
            createdIds.push(ref.id);
        }
        return Array.isArray(entryOrArray) ? createdIds : createdIds[0];
    }

    async updateGaraPunti(id, updates, currentUser) {
        const payload = {
            ...updates,
            updatedAt: Timestamp.now()
        };
        if (payload.punti !== undefined) payload.punti = Number(payload.punti);
        await setDoc(doc(this.db, 'gara_punti', id), payload, { merge: true });
    }

    async deleteGaraPunti(id, currentUser) {
        await deleteDoc(doc(this.db, 'gara_punti', id));
    }

    async getAuditLogs(limitCount = 100) {
        try {
            const q = query(collection(this.db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(limitCount));
            const snapshot = await getDocs(q);
            return snapshot.docs.map(d => ({
                id: d.id,
                ...d.data()
            }));
        } catch (error) {
            console.error('Error fetching audit logs from Firestore:', error);
            return [];
        }
    }

    // ── Access Requests (self-registration) ─────────────────────────────────
    /**
     * Crea una richiesta di accesso da parte di un nuovo utente.
     * @param {Object} p  - { nome, cognome, email, ruoloRichiesto, uid }
     */
    async addAccessRequest({ nome, cognome, email, ruoloRichiesto, uid }) {
        const normalizedRole = ['CR', 'VCR', 'SiSR', 'RiS', 'esploratore', 'Esploratore'].includes(ruoloRichiesto)
            ? (ruoloRichiesto === 'Esploratore' ? 'esploratore' : ruoloRichiesto)
            : 'esploratore';
        const effectiveUid = uid || this.auth?.currentUser?.uid || null;
        const effectiveEmail = (email || this.auth?.currentUser?.email || '').trim().toLowerCase();
        const docData = {
            nome: (nome || '').trim(),
            cognome: (cognome || '').trim(),
            email: effectiveEmail,
            ruoloRichiesto: normalizedRole,
            uid: effectiveUid,
            // Sicurezza: nessuna auto-approvazione client-side su staff/scouts.
            // Tutte le richieste restano pending finché un admin (CR/VCR) le approva.
            status: 'pending',
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
        };
        const ref = await addDoc(collection(this.db, 'access_requests'), docData);
        return ref.id;
    }

    /** Legge tutte le richieste di accesso (per admin). */
    async getAccessRequests() {
        try {
            const snapshot = await getDocs(collection(this.db, 'access_requests'));
            return snapshot.docs.map(d => ({
                id: d.id,
                ...d.data(),
                createdAt: d.data().createdAt?.toDate ? d.data().createdAt.toDate() : d.data().createdAt,
                updatedAt: d.data().updatedAt?.toDate ? d.data().updatedAt.toDate() : d.data().updatedAt,
            }));
        } catch (error) {
            console.error('Error fetching access_requests:', error);
            return [];
        }
    }

    /** Approva una richiesta: crea il profilo staff/{uid} o scouts/{uid} e aggiorna lo status. */
    async approveAccessRequest(requestId, currentUser) {
        const reqRef = doc(this.db, 'access_requests', requestId);
        const snap = await getDoc(reqRef);
        if (!snap.exists()) throw new Error('Richiesta non trovata');
        const data = snap.data();
        const isScout = String(data.ruoloRichiesto || '').toLowerCase() === 'esploratore';
        if (isScout) {
            const norm = (v) => String(v || '').trim().toLowerCase();
            const targetEmail = norm(data.email);
            const targetNome = norm(data.nome);
            const targetCognome = norm(data.cognome);

            // Cerca prima una scheda esploratore già esistente (per email o nome+cognome)
            // così da collegare uid/email alla scheda reale invece di crearne una vuota duplicata.
            let existingScoutId = null;
            try {
                const allScoutsSnap = await getDocs(this.cols.scouts);
                const matches = allScoutsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
                const byEmail = targetEmail
                    ? matches.find((s) => norm(s.anag_email) === targetEmail)
                    : null;
                const byName = (targetNome && targetCognome)
                    ? matches.find((s) => norm(s.nome) === targetNome && norm(s.cognome) === targetCognome)
                    : null;
                existingScoutId = (byEmail || byName)?.id || null;
            } catch (e) {
                console.warn('[Firestore] Could not search existing scouts on approve:', e?.message || e);
            }

            if (existingScoutId) {
                const linkPayload = {
                    uid: data.uid || null,
                    anag_email: data.email,
                    approvedBy: currentUser?.email || null,
                    approvedAt: Timestamp.now(),
                };
                await setDoc(doc(this.db, 'scouts', existingScoutId), linkPayload, { merge: true });
            } else {
                const scoutPayload = {
                    nome: data.nome,
                    cognome: data.cognome,
                    anag_email: data.email,
                    uid: data.uid || null,
                    approvedBy: currentUser?.email || null,
                    approvedAt: Timestamp.now(),
                };
                if (data.uid) {
                    await setDoc(doc(this.db, 'scouts', data.uid), scoutPayload, { merge: true });
                } else {
                    await addDoc(this.cols.scouts, scoutPayload);
                }
            }
        } else {
            // Indicizzato per UID così le firestore.rules (`staff/$(request.auth.uid)`) riconoscono subito lo staff
            const staffPayload = {
                nome: data.nome,
                cognome: data.cognome,
                email: data.email,
                ruolo: data.ruoloRichiesto,
                uid: data.uid || null,
                approvedBy: currentUser?.email || null,
                approvedAt: Timestamp.now(),
            };
            if (data.uid) {
                await setDoc(doc(this.db, 'staff', data.uid), staffPayload, { merge: true });
            } else {
                await addDoc(this.cols.staff, staffPayload);
            }
        }
        // Segna la richiesta come approvata
        await setDoc(reqRef, {
            status: 'approved',
            approvedBy: currentUser?.email || null,
            updatedAt: Timestamp.now(),
        }, { merge: true });
    }

    /** Rifiuta una richiesta. */
    async rejectAccessRequest(requestId, reason, currentUser) {
        const reqRef = doc(this.db, 'access_requests', requestId);
        await setDoc(reqRef, {
            status: 'rejected',
            rejectedBy: currentUser?.email || null,
            rejectReason: reason || '',
            updatedAt: Timestamp.now(),
        }, { merge: true });
    }

    // --- Ricette (Menù & Cambusa) ---
    async getRicette() {
        try {
            const snap = await getDocs(this.cols.ricette);
            return snap.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (error) {
            console.error('Error fetching ricette:', error);
            return [];
        }
    }

    async getRicetta(id) {
        try {
            const snap = await getDoc(doc(this.cols.ricette, id));
            if (!snap.exists()) return null;
            return { id: snap.id, ...snap.data() };
        } catch (error) {
            console.error('Error fetching ricetta:', error);
            return null;
        }
    }

    async addRicetta(recipe, currentUser) {
        const data = {
            nome: (recipe.nome || '').trim(),
            categoria: recipe.categoria || 'Pranzo',
            descrizione: (recipe.descrizione || '').trim(),
            porzioniBase: Number(recipe.porzioniBase) || 4,
            tempoPreparazione: Number(recipe.tempoPreparazione) || 0,
            tempoCottura: Number(recipe.tempoCottura) || 0,
            difficolta: recipe.difficolta || 'Facile',
            metodoCottura: Array.isArray(recipe.metodoCottura) ? recipe.metodoCottura : ['Fornellone'],
            fonte: recipe.fonte || { tipo: 'manuale' },
            allergeni: Array.isArray(recipe.allergeni) ? recipe.allergeni : [],
            diete: Array.isArray(recipe.diete) ? recipe.diete : [],
            noteAlimentari: (recipe.noteAlimentari || '').trim(),
            ingredienti: Array.isArray(recipe.ingredienti) ? recipe.ingredienti : [],
            passaggi: Array.isArray(recipe.passaggi) ? recipe.passaggi : [],
            strumenti: Array.isArray(recipe.strumenti) ? recipe.strumenti : [],
            nutrizione: recipe.nutrizione || {
                origine: 'stimata',
                perPorzione: { kcal: 0, proteine: 0, carboidrati: 0, zuccheri: 0, grassi: 0, saturi: 0, fibre: 0, sale: 0 },
                per100g: { kcal: 0, proteine: 0, carboidrati: 0, zuccheri: 0, grassi: 0, saturi: 0, fibre: 0, sale: 0 }
            },
            storicoManuale: Array.isArray(recipe.storicoManuale) ? recipe.storicoManuale : [],
            createdAt: Timestamp.now(),
            createdBy: currentUser?.email || 'user'
        };
        if (recipe.id) {
            await setDoc(doc(this.cols.ricette, recipe.id), data, { merge: true });
            return recipe.id;
        }
        const ref = await addDoc(this.cols.ricette, data);
        return ref.id;
    }

    async updateRicetta(id, updates, currentUser) {
        const ref = doc(this.cols.ricette, id);
        await setDoc(ref, {
            ...updates,
            updatedAt: Timestamp.now(),
            updatedBy: currentUser?.email || 'user'
        }, { merge: true });
    }

    async deleteRicetta(id, currentUser) {
        await deleteDoc(doc(this.cols.ricette, id));
    }

    async importRicetteBatch(items, replaceExisting = false, currentUser) {
        if (replaceExisting) {
            const existing = await this.getRicette();
            await Promise.all(existing.map(r => this.deleteRicetta(r.id, currentUser)));
        }
        for (const item of items) {
            await this.addRicetta(item, currentUser);
        }
        return items.length;
    }

    // --- Menù (Uscite & Campi) ---
    async getMenus(attivitaId = null) {
        try {
            let q = this.cols.menu;
            if (attivitaId) {
                q = query(this.cols.menu, where('attivitaId', '==', attivitaId));
            }
            const snap = await getDocs(q);
            return snap.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (error) {
            console.error('Error fetching menus:', error);
            return [];
        }
    }

    async getMenu(id) {
        try {
            const snap = await getDoc(doc(this.cols.menu, id));
            if (!snap.exists()) return null;
            return { id: snap.id, ...snap.data() };
        } catch (error) {
            console.error('Error fetching menu:', error);
            return null;
        }
    }

    async saveMenu(menuData, currentUser) {
        const id = menuData.id || null;
        const data = {
            titolo: (menuData.titolo || 'Nuovo Menù').trim(),
            attivitaId: menuData.attivitaId || null,
            attivitaNome: menuData.attivitaNome || '',
            dataInizio: menuData.dataInizio || '',
            dataFine: menuData.dataFine || '',
            partecipantiDefault: Number(menuData.partecipantiDefault) || 20,
            giorni: Array.isArray(menuData.giorni) ? menuData.giorni : [],
            totaliNutrizionali: menuData.totaliNutrizionali || {},
            listaSpesaGenerata: menuData.listaSpesaGenerata || null,
            listaStrumentiGenerata: menuData.listaStrumentiGenerata || null,
            preventivoId: menuData.preventivoId || null,
            costoTotaleStimato: Number(menuData.costoTotaleStimato) || 0,
            stato: menuData.stato || 'bozza',
            note: (menuData.note || '').trim(),
            updatedAt: Timestamp.now(),
            updatedBy: currentUser?.email || 'user'
        };
        if (id) {
            await setDoc(doc(this.cols.menu, id), data, { merge: true });
            return id;
        } else {
            data.createdAt = Timestamp.now();
            data.createdBy = currentUser?.email || 'user';
            const ref = await addDoc(this.cols.menu, data);
            return ref.id;
        }
    }

    async deleteMenu(id, currentUser) {
        await deleteDoc(doc(this.cols.menu, id));
    }

    // --- Database Alimenti & Nutrizione ---
    async getAlimenti() {
        try {
            const snap = await getDocs(this.cols.alimenti);
            return snap.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (error) {
            console.error('Error fetching alimenti:', error);
            return [];
        }
    }

    async getAlimento(id) {
        try {
            const snap = await getDoc(doc(this.cols.alimenti, id));
            if (!snap.exists()) return null;
            return { id: snap.id, ...snap.data() };
        } catch (error) {
            console.error('Error fetching alimento:', error);
            return null;
        }
    }

    async saveAlimento(alimento, currentUser) {
        const id = alimento.id || null;
        const data = {
            nome: (alimento.nome || '').trim(),
            categoria: alimento.categoria || 'Generale',
            unitaDefault: alimento.unitaDefault || 'g',
            prezzoStimatoKg: Number(alimento.prezzoStimatoKg) || 0,
            allergeni: Array.isArray(alimento.allergeni) ? alimento.allergeni : [],
            dieteCompatibili: Array.isArray(alimento.dieteCompatibili) ? alimento.dieteCompatibili : [],
            nutrizione100g: alimento.nutrizione100g || {
                kcal: Number(alimento.kcal) || 0,
                proteine: Number(alimento.proteine) || 0,
                carboidrati: Number(alimento.carboidrati) || 0,
                zuccheri: Number(alimento.zuccheri) || 0,
                grassi: Number(alimento.grassi) || 0,
                saturi: Number(alimento.saturi) || 0,
                fibre: Number(alimento.fibre) || 0,
                sale: Number(alimento.sale) || 0
            },
            fonte: alimento.fonte || 'custom',
            codiceABarre: alimento.codiceABarre || null,
            updatedAt: Timestamp.now(),
            updatedBy: currentUser?.email || 'user'
        };
        if (id) {
            await setDoc(doc(this.cols.alimenti, id), data, { merge: true });
            return id;
        } else {
            data.createdAt = Timestamp.now();
            data.createdBy = currentUser?.email || 'user';
            const ref = await addDoc(this.cols.alimenti, data);
            return ref.id;
        }
    }

    async saveAlimentiBatch(alimentiList, currentUser) {
        for (const alim of alimentiList) {
            await this.saveAlimento(alim, currentUser);
        }
        return alimentiList.length;
    }
}

