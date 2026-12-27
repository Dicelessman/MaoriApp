// preferenze.js - Logica per gestione preferenze utente
import { cngeiService } from './js/services/cngei-service.js';
import { updatePassword } from './js/core/firebase.js';

// Sovrascrive la funzione per il rendering della pagina corrente
UI.renderCurrentPage = function () {
  this.renderPreferencesPage();
};

UI.renderPreferencesPage = function () {
  const prefs = this.loadUserPreferences();

  // Carica i dati utente
  this.loadUserProfile();

  // Inizializza monitoraggio e stato integrazione CNGEI
  this.initCngeiPreferences();

  // Configurazione Unità
  const unitType = document.getElementById('unitType');
  const unitName = document.getElementById('unitName');
  const unitPreview = document.getElementById('unitPreview');

  if (unitType && unitName && unitPreview) {
    // Carica valori salvati
    unitType.value = localStorage.getItem('unitType') || 'Reparto';
    unitName.value = localStorage.getItem('unitName') || 'Maori';

    // Aggiorna anteprima
    const updatePreview = () => {
      const type = unitType.value;
      const name = unitName.value.trim() || 'Maori';
      unitPreview.textContent = `${type} ${name}`;
    };

    updatePreview();

    // Event listeners per aggiornamento anteprima in tempo reale (con guard _bound)
    if (!unitType._bound) {
      unitType._bound = true;
      unitType.addEventListener('change', () => {
        updatePreview();
        localStorage.setItem('unitType', unitType.value);
        this.updateUnitName();
        this.showToast('Tipo unità aggiornato', { type: 'success', duration: 1500 });
      });
    }
    if (!unitName._bound) {
      unitName._bound = true;
      unitName.addEventListener('input', updatePreview);
      unitName.addEventListener('blur', () => {
        const name = unitName.value.trim();
        if (name) {
          localStorage.setItem('unitName', name);
          this.updateUnitName();
          this.showToast('Nome unità aggiornato', { type: 'success', duration: 1500 });
        }
      });
    }
  }

  // Tema
  const themeSelect = document.getElementById('themeSelect');
  if (themeSelect) {
    themeSelect.value = prefs.theme || 'auto';
    if (!themeSelect._bound) {
      themeSelect._bound = true;
      themeSelect.addEventListener('change', (e) => {
        const newTheme = e.target.value;
        this.applyTheme(newTheme);
        if (typeof this.saveTheme === 'function') {
          this.saveTheme(newTheme);
        }
        const currentPrefs = this.loadUserPreferences();
        const updatedPrefs = { ...currentPrefs, theme: newTheme };
        this.saveUserPreferences(updatedPrefs);
        this.showToast('Tema aggiornato', { type: 'success' });
      });
    }
  }

  // Notifiche
  const notificationsEnabled = document.getElementById('notificationsEnabled');
  const notificationPermissionStatus = document.getElementById('notificationPermissionStatus');
  const notificationActivityReminders = document.getElementById('notificationActivityReminders');
  const notificationPaymentReminders = document.getElementById('notificationPaymentReminders');
  const notificationImportantChanges = document.getElementById('notificationImportantChanges');
  const notificationBirthdayReminders = document.getElementById('notificationBirthdayReminders');
  const notificationDeadlineReminders = document.getElementById('notificationDeadlineReminders');

  // Aggiorna stato permessi
  const updateNotificationPermissionStatus = () => {
    if ('Notification' in window) {
      const permission = Notification.permission;
      if (permission === 'granted') {
        notificationPermissionStatus.textContent = 'Permessi concessi';
        notificationPermissionStatus.className = 'text-xs text-green-600 mt-1';
      } else if (permission === 'denied') {
        notificationPermissionStatus.textContent = 'Permessi negati (modifica nelle impostazioni browser)';
        notificationPermissionStatus.className = 'text-xs text-red-600 mt-1';
      } else {
        notificationPermissionStatus.textContent = 'Permessi non richiesti';
        notificationPermissionStatus.className = 'text-xs text-yellow-600 mt-1';
      }
    } else {
      notificationPermissionStatus.textContent = 'Notifiche non supportate dal browser';
      notificationPermissionStatus.className = 'text-xs text-gray-400 mt-1';
    }
  };

  updateNotificationPermissionStatus();

  // Checkbox notifiche abilitate
  if (notificationsEnabled) {
    notificationsEnabled.checked = prefs.notifications?.enabled || false;
    notificationsEnabled.addEventListener('change', async (e) => {
      const enabled = e.target.checked;

      if (enabled) {
        // Richiedi permesso
        if ('Notification' in window) {
          if (Notification.permission === 'default') {
            const permission = await Notification.requestPermission();
            if (permission !== 'granted') {
              e.target.checked = false;
              this.showToast('Permessi notifiche negati', { type: 'error' });
              updateNotificationPermissionStatus();
              return;
            }
          } else if (Notification.permission === 'denied') {
            e.target.checked = false;
            this.showToast('Permessi notifiche negati. Modifica nelle impostazioni del browser.', { type: 'error' });
            updateNotificationPermissionStatus();
            return;
          }
        }

        // Inizializza FCM se non già fatto
        try {
          await this.initializeFCM();
        } catch (error) {
          console.error('Errore inizializzazione FCM:', error);
          this.showToast('Errore inizializzazione notifiche', { type: 'error' });
        }
      }

      // Aggiorna preferenze
      const updatedPrefs = {
        ...prefs,
        notifications: {
          ...prefs.notifications,
          enabled: enabled
        }
      };

      await this.saveUserPreferences(updatedPrefs);
      updateNotificationPermissionStatus();
      this.showToast(enabled ? 'Notifiche push abilitate' : 'Notifiche push disabilitate', { type: 'success' });
    });
  }

  // Checkbox singole notifiche in-app (sempre configurabili)
  if (notificationActivityReminders) {
    notificationActivityReminders.checked = prefs.notifications?.activityReminders ?? true;
    notificationActivityReminders.addEventListener('change', async (e) => {
      const current = this.loadUserPreferences();
      const updatedPrefs = {
        ...current,
        notifications: {
          ...current.notifications,
          activityReminders: e.target.checked
        }
      };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast(`Promemoria attività ${e.target.checked ? 'attivati' : 'disattivati'}`, { type: 'success', duration: 1500 });
    });
  }

  if (notificationPaymentReminders) {
    notificationPaymentReminders.checked = prefs.notifications?.paymentReminders ?? true;
    notificationPaymentReminders.addEventListener('change', async (e) => {
      const current = this.loadUserPreferences();
      const updatedPrefs = {
        ...current,
        notifications: {
          ...current.notifications,
          paymentReminders: e.target.checked
        }
      };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast(`Promemoria pagamenti ${e.target.checked ? 'attivati' : 'disattivati'}`, { type: 'success', duration: 1500 });
    });
  }

  if (notificationBirthdayReminders) {
    notificationBirthdayReminders.checked = prefs.notifications?.birthdayReminders ?? true;
    notificationBirthdayReminders.addEventListener('change', async (e) => {
      const current = this.loadUserPreferences();
      const updatedPrefs = {
        ...current,
        notifications: {
          ...current.notifications,
          birthdayReminders: e.target.checked
        }
      };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast(`Promemoria compleanni ${e.target.checked ? 'attivati' : 'disattivati'}`, { type: 'success', duration: 1500 });
    });
  }

  if (notificationDeadlineReminders) {
    notificationDeadlineReminders.checked = prefs.notifications?.deadlineReminders ?? true;
    notificationDeadlineReminders.addEventListener('change', async (e) => {
      const current = this.loadUserPreferences();
      const updatedPrefs = {
        ...current,
        notifications: {
          ...current.notifications,
          deadlineReminders: e.target.checked
        }
      };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast(`Promemoria scadenze ${e.target.checked ? 'attivati' : 'disattivati'}`, { type: 'success', duration: 1500 });
    });
  }

  if (notificationImportantChanges) {
    notificationImportantChanges.checked = prefs.notifications?.importantChanges ?? true;
    notificationImportantChanges.addEventListener('change', async (e) => {
      const current = this.loadUserPreferences();
      const updatedPrefs = {
        ...current,
        notifications: {
          ...current.notifications,
          importantChanges: e.target.checked
        }
      };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast(`Avvisi modifiche ${e.target.checked ? 'attivati' : 'disattivati'}`, { type: 'success', duration: 1500 });
    });
  }

  // Pulsante per forzare la verifica e generazione dei promemoria adesso
  const runRemindersBtn = document.getElementById('runRemindersNowBtn');
  if (runRemindersBtn && !runRemindersBtn._bound) {
    runRemindersBtn._bound = true;
    runRemindersBtn.addEventListener('click', async () => {
      runRemindersBtn.disabled = true;
      runRemindersBtn.innerHTML = '<span>⏳</span> Controllo...';
      try {
        const self = window.UI || this;
        const res = self.runAllRemindersCheck ? await self.runAllRemindersCheck(true) : { total: 0 };
        if (res.total > 0) {
          self.showToast(`Generat${res.total === 1 ? 'o' : 'i'} ${res.total} promemoria (${res.activities} attività, ${res.payments} quote, ${res.birthdays} compleanni, ${res.deadlines || 0} scadenze)!`, { type: 'success' });
        } else {
          self.showToast('Nessun nuovo promemoria da generare per oggi.', { type: 'info' });
        }
      } catch (err) {
        console.error(err);
        this.showToast('Errore durante la verifica dei promemoria', { type: 'error' });
      } finally {
        runRemindersBtn.disabled = false;
        runRemindersBtn.innerHTML = '<span>🔄</span> Controlla Ora';
      }
    });
  }

  // Pulsante per testare invio notifica push browser + in-app
  const testPushBtn = document.getElementById('testPushNotificationBtn');
  if (testPushBtn && !testPushBtn._bound) {
    testPushBtn._bound = true;
    testPushBtn.addEventListener('click', async () => {
      const self = window.UI || this;
      if (self.sendTestPushNotification) {
        await self.sendTestPushNotification();
      }
    });
  }

  // Vista predefinita
  const defaultViewSelect = document.getElementById('defaultViewSelect');
  if (defaultViewSelect) {
    defaultViewSelect.value = prefs.defaultView || '';
    defaultViewSelect.addEventListener('change', async (e) => {
      const updatedPrefs = { ...prefs, defaultView: e.target.value || null };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast('Vista predefinita aggiornata', { type: 'success' });
    });
  }

  // Ordinamento attività
  const activityOrderSelect = document.getElementById('activityOrderSelect');
  if (activityOrderSelect) {
    activityOrderSelect.value = prefs.activityOrder || '';
    activityOrderSelect.addEventListener('change', async (e) => {
      const updatedPrefs = { ...prefs, activityOrder: e.target.value || null };
      await this.saveUserPreferences(updatedPrefs);
      this.showToast('Ordinamento aggiornato', { type: 'success' });
    });
  }

  // Shortcuts configurazione
  const shortcutsEnabled = document.getElementById('shortcutsEnabled');
  const shortcutsConfigContainer = document.getElementById('shortcutsConfigContainer');
  const resetShortcutsBtn = document.getElementById('resetShortcutsBtn');

  const shortcutsConfig = [
    { id: 'save', label: 'Salva form attivo', default: { key: 's', ctrl: true, meta: true, enabled: true } },
    { id: 'search', label: 'Focus su campo ricerca', default: { key: '/', ctrl: false, meta: false, enabled: true } },
    { id: 'escape', label: 'Chiudi modale aperta', default: { key: 'Escape', ctrl: false, meta: false, enabled: true } },
    { id: 'help', label: 'Mostra guida shortcuts', default: { key: '?', ctrl: false, meta: false, enabled: true } }
  ];

  // Render configurazione shortcuts
  const renderShortcutsConfig = () => {
    const config = this.getShortcutsConfig();
    const shortcuts = config.shortcuts || {};

    if (shortcutsConfigContainer) {
      shortcutsConfigContainer.innerHTML = shortcutsConfig.map(sc => {
        const shortcut = shortcuts[sc.id] || sc.default;
        const formatted = this.formatShortcut(shortcut);

        return `
          <div class="p-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
            <div class="flex items-center justify-between mb-2">
              <label class="text-sm font-medium text-gray-700 dark:text-gray-300">${sc.label}</label>
              <label class="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" data-shortcut-id="${sc.id}" data-shortcut-enabled class="sr-only peer" ${shortcut.enabled ? 'checked' : ''}>
                <div class="w-9 h-5 bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-green-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-green-600"></div>
              </label>
            </div>
            <div class="flex items-center gap-2">
              <button 
                type="button"
                data-shortcut-id="${sc.id}"
                data-shortcut-key-capture
                class="flex-1 px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-600 focus:outline-none focus:ring-2 focus:ring-green-500 ${!shortcut.enabled ? 'opacity-50 cursor-not-allowed' : ''}"
                ${!shortcut.enabled ? 'disabled' : ''}
                title="Clicca e premi una combinazione di tasti"
              >
                ${formatted}
              </button>
              <button 
                type="button"
                data-shortcut-id="${sc.id}"
                data-shortcut-reset
                class="px-2 py-2 text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
                title="Ripristina default"
              >
                🔄
              </button>
            </div>
          </div>
        `;
      }).join('');

      // Setup event listeners per ogni shortcut
      shortcutsConfigContainer.querySelectorAll('[data-shortcut-enabled]').forEach(cb => {
        cb.addEventListener('change', async (e) => {
          const shortcutId = e.target.dataset.shortcutId;
          const enabled = e.target.checked;
          const currentPrefs = this.loadUserPreferences();
          if (!currentPrefs.shortcuts) currentPrefs.shortcuts = {};
          if (!currentPrefs.shortcuts[shortcutId]) {
            currentPrefs.shortcuts[shortcutId] = shortcutsConfig.find(s => s.id === shortcutId).default;
          }
          currentPrefs.shortcuts[shortcutId].enabled = enabled;
          await this.saveUserPreferences(currentPrefs);

          // Rendi/Disabilita il pulsante di cattura
          const captureBtn = shortcutsConfigContainer.querySelector(`[data-shortcut-id="${shortcutId}"][data-shortcut-key-capture]`);
          const resetBtn = shortcutsConfigContainer.querySelector(`[data-shortcut-id="${shortcutId}"][data-shortcut-reset]`);
          if (captureBtn) {
            captureBtn.disabled = !enabled;
            captureBtn.classList.toggle('opacity-50', !enabled);
            captureBtn.classList.toggle('cursor-not-allowed', !enabled);
          }

          // Ricarica configurazione shortcuts
          this.setupKeyboardShortcuts();
          this.showToast(`Scorciatoia ${enabled ? 'abilitata' : 'disabilitata'}`, { type: 'success', duration: 1500 });
        });
      });

      // Setup key capture
      let capturingKey = null;
      shortcutsConfigContainer.querySelectorAll('[data-shortcut-key-capture]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          capturingKey = btn.dataset.shortcutId;
          btn.textContent = 'Premi una combinazione di tasti...';
          btn.classList.add('ring-2', 'ring-green-500');

          const handler = async (e) => {
            e.preventDefault();
            e.stopPropagation();

            const shortcut = {
              key: e.key,
              ctrl: e.ctrlKey,
              meta: e.metaKey,
              alt: e.altKey,
              shift: e.shiftKey,
              enabled: true
            };

            // Verifica conflitti con altri shortcuts
            const currentPrefs = this.loadUserPreferences();
            const shortcuts = currentPrefs.shortcuts || {};
            let hasConflict = false;

            for (const [id, existing] of Object.entries(shortcuts)) {
              if (id === capturingKey || !existing.enabled) continue;
              if (existing.key === shortcut.key &&
                existing.ctrl === shortcut.ctrl &&
                existing.meta === shortcut.meta &&
                existing.alt === shortcut.alt) {
                hasConflict = true;
                break;
              }
            }

            if (hasConflict) {
              this.showToast('Questa combinazione è già in uso!', { type: 'error' });
              btn.textContent = this.formatShortcut(shortcuts[capturingKey] || shortcutsConfig.find(s => s.id === capturingKey).default);
            } else {
              if (!currentPrefs.shortcuts) currentPrefs.shortcuts = {};
              currentPrefs.shortcuts[capturingKey] = shortcut;
              await this.saveUserPreferences(currentPrefs);
              btn.textContent = this.formatShortcut(shortcut);
              this.showToast('Scorciatoia aggiornata', { type: 'success', duration: 1500 });

              // Ricarica configurazione shortcuts
              this.setupKeyboardShortcuts();
            }

            btn.classList.remove('ring-2', 'ring-green-500');
            capturingKey = null;
            document.removeEventListener('keydown', handler, true);
          };

          document.addEventListener('keydown', handler, true);
        });
      });

      // Setup reset individuale
      shortcutsConfigContainer.querySelectorAll('[data-shortcut-reset]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const shortcutId = btn.dataset.shortcutId;
          const currentPrefs = this.loadUserPreferences();
          if (!currentPrefs.shortcuts) currentPrefs.shortcuts = {};
          currentPrefs.shortcuts[shortcutId] = { ...shortcutsConfig.find(s => s.id === shortcutId).default };
          await this.saveUserPreferences(currentPrefs);
          renderShortcutsConfig();
          this.setupKeyboardShortcuts();
          this.showToast('Scorciatoia ripristinata', { type: 'success', duration: 1500 });
        });
      });
    }
  };

  // Setup toggle shortcuts enabled
  if (shortcutsEnabled) {
    const config = this.getShortcutsConfig();
    shortcutsEnabled.checked = config.enabled !== false;
    shortcutsEnabled.addEventListener('change', async (e) => {
      const currentPrefs = this.loadUserPreferences();
      currentPrefs.shortcutsEnabled = e.target.checked;
      await this.saveUserPreferences(currentPrefs);
      this.setupKeyboardShortcuts();
      this.showToast(`Scorciatoie ${e.target.checked ? 'abilitate' : 'disabilitate'}`, { type: 'success' });
    });
  }

  // Setup Export/Import
  this.setupExportImport();

  // Setup Integrità Dati e Manutenzione (Fase 4)
  this.setupDataIntegrityUI();

  // Setup reset shortcuts
  if (resetShortcutsBtn && !resetShortcutsBtn._bound) {
    resetShortcutsBtn._bound = true;
    resetShortcutsBtn.addEventListener('click', () => {
      this.showConfirmModal({
        title: 'Ripristina Scorciatoie',
        message: 'Sei sicuro di voler ripristinare tutte le scorciatoie ai valori predefiniti?',
        confirmText: 'Ripristina',
        cancelText: 'Annulla',
        onConfirm: async () => {
          const currentPrefs = this.loadUserPreferences();
          currentPrefs.shortcuts = {};
          shortcutsConfig.forEach(sc => {
            if (!currentPrefs.shortcuts) currentPrefs.shortcuts = {};
            currentPrefs.shortcuts[sc.id] = { ...sc.default };
          });
          await this.saveUserPreferences(currentPrefs);
          renderShortcutsConfig();
          this.setupKeyboardShortcuts();
          this.showToast('Scorciatoie ripristinate', { type: 'success' });
        }
      });
    });
  }

  // Render configurazione shortcuts
  renderShortcutsConfig();

  // Sincronizza preferenze
  const syncPreferencesBtn = document.getElementById('syncPreferencesBtn');
  if (syncPreferencesBtn && !syncPreferencesBtn._bound) {
    syncPreferencesBtn._bound = true;
    syncPreferencesBtn.addEventListener('click', async () => {
      syncPreferencesBtn.disabled = true;
      syncPreferencesBtn.textContent = '⏳ Sincronizzazione...';

      try {
        await this.syncUserPreferences();
        this.renderPreferencesPage(); // Ricarica
        this.showToast('Preferenze sincronizzate', { type: 'success' });
      } catch (error) {
        console.error('Errore sincronizzazione:', error);
        this.showToast('Errore sincronizzazione preferenze', { type: 'error' });
      } finally {
        syncPreferencesBtn.disabled = false;
        syncPreferencesBtn.textContent = '🔄 Sincronizza Preferenze';
      }
    });
  }

  // Salva preferenze
  const savePreferencesBtn = document.getElementById('savePreferencesBtn');
  if (savePreferencesBtn && !savePreferencesBtn._bound) {
    savePreferencesBtn._bound = true;
    savePreferencesBtn.addEventListener('click', async () => {
      const currentPrefs = this.loadUserPreferences();
      await this.saveUserPreferences(currentPrefs);
      this.showToast('Preferenze salvate con successo', { type: 'success' });
    });
  }

  // Ripristina default
  const resetPreferencesBtn = document.getElementById('resetPreferencesBtn');
  if (resetPreferencesBtn && !resetPreferencesBtn._bound) {
    resetPreferencesBtn._bound = true;
    resetPreferencesBtn.addEventListener('click', () => {
      this.showConfirmModal({
        title: 'Ripristina Preferenze',
        message: 'Sei sicuro di voler ripristinare tutte le preferenze ai valori predefiniti? Questa azione non può essere annullata.',
        confirmText: 'Ripristina',
        cancelText: 'Annulla',
        onConfirm: async () => {
          const defaultPrefs = {
            theme: 'auto',
            activityOrder: null,
            defaultView: null,
            savedFilters: {},
            notifications: {
              activityReminders: true,
              paymentReminders: true,
              importantChanges: true,
              birthdayReminders: true,
              deadlineReminders: true,
              enabled: false
            },
            shortcuts: {
              save: { key: 's', ctrl: true, meta: true, enabled: true },
              search: { key: '/', ctrl: false, meta: false, enabled: true },
              escape: { key: 'Escape', ctrl: false, meta: false, enabled: true },
              help: { key: '?', ctrl: false, meta: false, enabled: true }
            },
            shortcutsEnabled: true
          };

          await this.saveUserPreferences(defaultPrefs);
          if (typeof this.saveTheme === 'function') {
            this.saveTheme('auto');
          }
          this.applyTheme('auto');
          this.renderPreferencesPage(); // Ricarica
          this.showToast('Preferenze ripristinate', { type: 'success' });
        }
      });
    });
  }

  // Gestione Anno Scout & Archiviazione
  this.setupScoutYearManagement();
};

UI.setupScoutYearManagement = function () {
  const self = this || window.UI || {};
  const prefSelect = document.getElementById('prefActiveScoutYear');
  const summaryText = document.getElementById('scoutYearSummaryText');
  const openModalBtn = document.getElementById('openArchiveYearModalBtn');
  const confirmBtn = document.getElementById('confirmArchiveYearBtn');
  const backupBtn = document.getElementById('downloadBackupBeforeArchiveBtn');
  const newYearInput = document.getElementById('newScoutYearInput');

  if (!prefSelect) return;

  const currentScoutYear = self.getCurrentScoutYear ? self.getCurrentScoutYear() : '2025/2026';
  const allYears = self.getAllScoutYears ? self.getAllScoutYears(self.state?.activities || []) : [currentScoutYear];
  const activeYear = self.getSelectedScoutYear ? self.getSelectedScoutYear() : currentScoutYear;

  const openArchiveModal = () => {
    const modalEl = document.getElementById('archiveYearModal');
    if (typeof self.openModal === 'function') {
      self.openModal('archiveYearModal');
    } else if (typeof self.showModal === 'function') {
      self.showModal('archiveYearModal');
    } else if (window.UI && typeof window.UI.showModal === 'function') {
      window.UI.showModal('archiveYearModal');
    } else if (modalEl) {
      modalEl.classList.add('show');
      modalEl.classList.remove('hidden');
    }
  };

  const closeArchiveModal = () => {
    const modalEl = document.getElementById('archiveYearModal');
    if (typeof self.closeModal === 'function') {
      self.closeModal('archiveYearModal');
    } else if (window.UI && typeof window.UI.closeModal === 'function') {
      window.UI.closeModal('archiveYearModal');
    } else if (modalEl) {
      modalEl.classList.remove('show');
      modalEl.classList.add('hidden');
    }
  };

  // Popola select con tutti gli anni scout
  prefSelect.innerHTML = '';
  allYears.forEach(year => {
    const isCurrent = year === currentScoutYear;
    const label = isCurrent ? `${year} (In corso)` : `${year} (Archiviato)`;
    const opt = document.createElement('option');
    opt.value = year;
    opt.textContent = label;
    if (year === activeYear) opt.selected = true;
    prefSelect.appendChild(opt);
  });

  // Aggiorna riepilogo attività e presenze dell'anno selezionato
  const updateSummary = (year) => {
    if (!summaryText) return;
    const activities = (self.state?.activities || []).filter(a =>
      self.isActivityInScoutYear ? self.isActivityInScoutYear(a, year) : true
    );
    const presences = (self.state?.presences || []).filter(p =>
      activities.some(a => a.id === p.attivitaId)
    );
    const presenti = presences.filter(p => p.stato === 'Presente').length;
    const rate = presences.length > 0 ? Math.round((presenti / presences.length) * 100) : 0;

    summaryText.innerHTML = `
      <strong>Anno ${year}:</strong> ${activities.length} attività registrate · ${presences.length} presenze (${rate}% presenze positive)
    `;
  };

  updateSummary(activeYear);

  if (!prefSelect._bound) {
    prefSelect._bound = true;
    prefSelect.addEventListener('change', async (e) => {
      if (self.setSelectedScoutYear) {
        await self.setSelectedScoutYear(e.target.value);
        updateSummary(e.target.value);
        if (self.showToast) {
          self.showToast(`Anno Scout attivo impostato a ${e.target.value}`, { type: 'success' });
        }
      }
    });
  }

  // Apertura modale archiviazione con anno suggerito
  if (openModalBtn && !openModalBtn._bound) {
    openModalBtn._bound = true;
    openModalBtn.addEventListener('click', () => {
      const parts = activeYear.split('/');
      let nextYear = '';
      if (parts.length === 2 && !isNaN(parseInt(parts[0], 10)) && !isNaN(parseInt(parts[1], 10))) {
        const nextStart = parseInt(parts[0], 10) + 1;
        const nextEnd = parseInt(parts[1], 10) + 1;
        nextYear = `${nextStart}/${nextEnd}`;
      } else {
        nextYear = '2026/2027';
      }

      if (newYearInput) newYearInput.value = nextYear;
      openArchiveModal();
    });
  }

  // Download backup di sicurezza prima di archiviare
  if (backupBtn && !backupBtn._bound) {
    backupBtn._bound = true;
    backupBtn.addEventListener('click', () => {
      const exportData = {
        app: 'MaoriApp',
        exportDate: new Date().toISOString(),
        scoutYearArchived: activeYear,
        scouts: self.state?.scouts || [],
        activities: (self.state?.activities || []).filter(a => self.isActivityInScoutYear ? self.isActivityInScoutYear(a, activeYear) : true),
        presences: self.state?.presences || [],
        staff: self.state?.staff || []
      };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup-anno-scout-${activeYear.replace('/', '-')}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (self.showToast) {
        self.showToast('Backup scaricato con successo', { type: 'success' });
      }
    });
  }

  // Conferma archiviazione e passaggio al nuovo anno
  if (confirmBtn && !confirmBtn._bound) {
    confirmBtn._bound = true;
    confirmBtn.addEventListener('click', async () => {
      const newYear = (newYearInput?.value || '').trim();
      if (!newYear || !newYear.includes('/')) {
        if (self.showToast) {
          self.showToast('Inserisci un formato valido per l\'anno scout (es. 2025/2026)', { type: 'error' });
        }
        return;
      }

      const prefs = self.loadUserPreferences ? self.loadUserPreferences() : {};
      prefs.selectedScoutYear = newYear;
      if (!prefs.archivedScoutYears) prefs.archivedScoutYears = [];
      if (!prefs.archivedScoutYears.includes(activeYear)) {
        prefs.archivedScoutYears.push(activeYear);
      }
      if (self.saveUserPreferences) {
        await self.saveUserPreferences(prefs);
      }

      closeArchiveModal();

      if (self.showToast) {
        self.showToast(`🎉 Anno ${activeYear} archiviato! Attivato nuovo Anno Scout ${newYear}`, { type: 'success', duration: 4000 });
      }
      self.setupScoutYearManagement();
    });
  }
};
// Helper per shortcuts
UI.getShortcutsConfig = function () {
  const defaultShortcuts = {
    save: { key: 's', ctrl: true, meta: true, enabled: true },
    search: { key: '/', ctrl: false, meta: false, enabled: true },
    escape: { key: 'Escape', ctrl: false, meta: false, enabled: true },
    help: { key: '?', ctrl: false, meta: false, enabled: true }
  };

  const prefs = this.loadUserPreferences();
  const shortcuts = prefs.shortcuts || {};
  // Merge defaults
  const merged = { ...defaultShortcuts };
  for (const [k, v] of Object.entries(shortcuts)) {
    if (v && typeof v === 'object') merged[k] = v;
  }

  return {
    enabled: prefs.shortcutsEnabled !== false,
    shortcuts: merged
  };
};

UI.formatShortcut = function (sc) {
  if (!sc) return '';
  const parts = [];
  if (sc.ctrl) parts.push('Ctrl');
  if (sc.meta) parts.push('Cmd'); // Meta usually Cmd on Mac, Win on Windows
  if (sc.alt) parts.push('Alt');
  if (sc.shift) parts.push('Shift');
  if (sc.key === ' ') parts.push('Space');
  else parts.push(sc.key === 'Control' ? 'Ctrl' : (sc.key === ' ' ? 'Space' : sc.key.toUpperCase()));
  return parts.join('+');
};

UI.setupKeyboardShortcuts = function () {
  // Remove previous listener if exists (needs reference to remove, simpler to just add unique one or check flag)
  // Here we just add one global listener that checks config dynamically
  if (this._shortcutsInitialized) return;
  this._shortcutsInitialized = true;

  document.addEventListener('keydown', (e) => {
    // Ignore if input/textarea focused (unless escape/ctrl+s)
    const tag = e.target.tagName;
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;

    const config = this.getShortcutsConfig();
    if (!config.enabled) return;

    const checkCtx = (sc) => {
      return sc.key.toLowerCase() === e.key.toLowerCase() &&
        !!sc.ctrl === e.ctrlKey &&
        !!sc.meta === e.metaKey &&
        !!sc.alt === e.altKey &&
        !!sc.shift === e.shiftKey;
    };

    const sc = config.shortcuts;

    // Save (Ctrl+S) - allow in inputs
    if (sc.save.enabled && checkCtx(sc.save)) {
      e.preventDefault();
      const activeForm = document.querySelector('form.active, form:not([style*="display: none"])');
      // Simple heuristic to find "main" form
      const mainForm = document.querySelector('form');
      const submitBtn = (activeForm || mainForm)?.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.click();
      return;
    }

    // Escape (Esc) - allow in inputs
    if (sc.escape.enabled && checkCtx(sc.escape)) {
      // Close topmost modal
      const modals = document.querySelectorAll('.modal.show');
      if (modals.length > 0) {
        const top = modals[modals.length - 1];
        this.closeModal(top.id);
        e.preventDefault();
        return;
      }
    }

    if (isInput) return; // Ignore others active inputs

    // Search (/)
    if (sc.search.enabled && checkCtx(sc.search)) {
      e.preventDefault();
      const searchInput = document.querySelector('input[type="search"], #searchInput');
      if (searchInput) {
        searchInput.focus();
        // Select all text
        searchInput.select();
      }
    }

    // Help (?)
    if (sc.help.enabled && checkCtx(sc.help)) {
      e.preventDefault();
      this.showToast('Scorciatoie: Ctrl+S Salva, / Cerca, Esc Chiudi');
    }
  });
};


// Setup Export/Import handlers
UI._csvCell = function (val) {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

UI._triggerFileDownload = function (content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

UI.downloadPresencesCSV = function () {
  try {
    const scoutsById = new Map((this.state?.scouts || []).map(s => [s.id, s]));
    const actsById = new Map((this.state?.activities || []).map(a => [a.id, a]));
    const presences = this.state?.presences || [];
    const lines = [['Esploratore', 'Pattuglia', 'Attività', 'Data', 'Stato', 'Pagato', 'Metodo'].map(v => this._csvCell(v)).join(';')];
    presences.forEach(p => {
      const s = scoutsById.get(p.esploratoreId);
      const a = actsById.get(p.attivitaId);
      const scoutName = s ? `${s.nome || ''} ${s.cognome || ''}`.trim() : p.esploratoreId;
      const d = a?.data ? this.toJsDate(a.data) : null;
      const dateStr = (d && !isNaN(d.getTime())) ? d.toLocaleDateString('it-IT') : '';
      lines.push([
        scoutName,
        s?.pv_pattuglia || '',
        a?.descrizione || a?.tipo || p.attivitaId,
        dateStr,
        p.stato || 'NR',
        p.pagato ? 'Sì' : 'No',
        p.tipoPagamento || ''
      ].map(v => this._csvCell(v)).join(';'));
    });
    const stamp = new Date().toISOString().split('T')[0];
    this._triggerFileDownload('\uFEFF' + lines.join('\n'), `maori-presenze-${stamp}.csv`, 'text/csv;charset=utf-8;');
    this.showToast('CSV Presenze esportato', { type: 'success' });
  } catch (e) {
    console.error('Errore export presenze CSV:', e);
    this.showToast('Errore esportazione presenze CSV', { type: 'error' });
  }
};

UI.downloadActivitiesCSV = function () {
  try {
    const activities = this.state?.activities || [];
    const lines = [['Tipo', 'Descrizione', 'Data Inizio', 'Data Fine', 'Costo (€)'].map(v => this._csvCell(v)).join(';')];
    activities.forEach(a => {
      const dStart = a.data ? this.toJsDate(a.data) : null;
      const dEnd = a.dataFine ? this.toJsDate(a.dataFine) : null;
      lines.push([
        a.tipo || '',
        a.descrizione || '',
        (dStart && !isNaN(dStart.getTime())) ? dStart.toLocaleDateString('it-IT') : '',
        (dEnd && !isNaN(dEnd.getTime())) ? dEnd.toLocaleDateString('it-IT') : '',
        Number(a.costo || 0).toFixed(2)
      ].map(v => this._csvCell(v)).join(';'));
    });
    const stamp = new Date().toISOString().split('T')[0];
    this._triggerFileDownload('\uFEFF' + lines.join('\n'), `maori-attivita-${stamp}.csv`, 'text/csv;charset=utf-8;');
    this.showToast('CSV Attività esportato', { type: 'success' });
  } catch (e) {
    console.error('Errore export attività CSV:', e);
    this.showToast('Errore esportazione attività CSV', { type: 'error' });
  }
};

UI.downloadExcelExport = function () {
  try {
    if (window.XLSX && typeof window.XLSX.utils?.book_new === 'function') {
      const wb = window.XLSX.utils.book_new();
      const scoutsRows = (this.state?.scouts || []).map(s => ({ Nome: s.nome || '', Cognome: s.cognome || '', Pattuglia: s.pv_pattuglia || '', Email: s.anag_email || '' }));
      const actRows = (this.state?.activities || []).map(a => ({ Tipo: a.tipo || '', Descrizione: a.descrizione || '', Costo: Number(a.costo || 0) }));
      window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(scoutsRows), 'Esploratori');
      window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.json_to_sheet(actRows), 'Attivita');
      const stamp = new Date().toISOString().split('T')[0];
      window.XLSX.writeFile(wb, `maori-export-${stamp}.xlsx`);
      this.showToast('Export Excel completato', { type: 'success' });
    } else {
      this.downloadPresencesCSV();
      this.showToast('Libreria Excel non disponibile: esportato CSV compatibile Excel', { type: 'info' });
    }
  } catch (e) {
    console.error('Errore export Excel:', e);
    this.showToast('Errore esportazione Excel', { type: 'error' });
  }
};

UI.setupExportImport = function () {
  // Export JSON
  const exportJSONBtn = document.getElementById('exportJSONBtn');
  if (exportJSONBtn && !exportJSONBtn._bound) {
    exportJSONBtn._bound = true;
    exportJSONBtn.addEventListener('click', () => {
      this.downloadJSONExport();
    });
  }

  // Export Presences CSV
  const exportPresencesCSVBtn = document.getElementById('exportPresencesCSVBtn');
  if (exportPresencesCSVBtn && !exportPresencesCSVBtn._bound) {
    exportPresencesCSVBtn._bound = true;
    exportPresencesCSVBtn.addEventListener('click', () => {
      this.downloadPresencesCSV();
    });
  }

  // Export Activities CSV
  const exportActivitiesCSVBtn = document.getElementById('exportActivitiesCSVBtn');
  if (exportActivitiesCSVBtn && !exportActivitiesCSVBtn._bound) {
    exportActivitiesCSVBtn._bound = true;
    exportActivitiesCSVBtn.addEventListener('click', () => {
      this.downloadActivitiesCSV();
    });
  }

  // Export Excel
  const exportExcelBtn = document.getElementById('exportExcelBtn');
  if (exportExcelBtn && !exportExcelBtn._bound) {
    exportExcelBtn._bound = true;
    exportExcelBtn.addEventListener('click', () => {
      this.downloadExcelExport();
    });
  }



  // Import Anagrafica CSV Especiale
  const importAnagraficaCsvInput = document.getElementById('importAnagraficaCsvInput');
  if (importAnagraficaCsvInput && !importAnagraficaCsvInput._bound) {
    importAnagraficaCsvInput._bound = true;
    importAnagraficaCsvInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      await this.handleAnagraficaCSVImport(file);
      e.target.value = ''; // Reset
    });
  }
};

/**
 * Gestisce l'importazione specifica del CSV anagrafica
 */
UI.handleAnagraficaCSVImport = async function (file) {
  const logContainer = document.getElementById('importLogContainer');
  const logContent = document.getElementById('importLogContent');

  if (logContainer) logContainer.classList.remove('hidden');
  if (logContent) logContent.textContent = 'Inizio lettura file...\n';

  const appendLog = (msg) => {
    if (logContent) {
      logContent.textContent += msg + '\n';
      logContent.scrollTop = logContent.scrollHeight;
    }
    console.log('[CSV Import] ' + msg);
  };

  try {
    const text = await file.text();
    const rows = this.parseCSV(text);

    appendLog(`File letto: ${rows.length} righe trovate.`);

    if (rows.length < 2) {
      appendLog('Errore: Il file sembra vuoto o manca l\'intestazione.');
      return;
    }

    // Mappatura colonne (basata su "generated (4).csv")
    // "tessera","id","codiceFiscale","dataNascita","indirizzo","via","comune","nomeAnagrafico","cognome","sesso","genitore1","emailGenitore1","telefonoGenitore1","genitore2","emailGenitore2","telefonoGenitore2"
    const header = rows[0];
    const getIdx = (colName) => header.findIndex(h => h.toLowerCase() === colName.toLowerCase());

    const mapIndices = {
      tessera: getIdx('tessera'),
      nome: getIdx('nomeAnagrafico'), // Note: CSV header says 'nomeAnagrafico'
      cognome: getIdx('cognome'),
      cf: getIdx('codiceFiscale'),
      dob: getIdx('dataNascita'), // YYYY-MM-DD
      indirizzo: getIdx('via'), // Preferisco 'via' a 'indirizzo' completo
      citta: getIdx('comune'),
      sesso: getIdx('sesso'),
      g1_nome: getIdx('genitore1'),
      g1_email: getIdx('emailGenitore1'),
      g1_tel: getIdx('telefonoGenitore1'),
      g2_nome: getIdx('genitore2'),
      g2_email: getIdx('emailGenitore2'),
      g2_tel: getIdx('telefonoGenitore2')
    };

    // Validation check
    if (mapIndices.nome === -1 || mapIndices.cognome === -1) {
      appendLog('Errore Crudale: Colonne "nomeAnagrafico" e "cognome" non trovate nel CSV.');
      // Fallback try "nome" instead of "nomeAnagrafico" just in case
      mapIndices.nome = getIdx('nome');
      if (mapIndices.nome === -1) return;
    }

    appendLog('Caricamento esploratori esistenti...');
    this.showLoadingOverlay('Analisi CSV in corso...');

    // Force refresh to get all scouts including archived ones? No, usually import is for active ones mostly, 
    // but let's load all to be sure.
    const allData = await DATA.loadAll(true);
    const scouts = allData.allScouts || allData.scouts || [];

    appendLog(`Database caricato: ${scouts.length} esploratori totali.`);

    let updatedCount = 0;
    let notFoundCount = 0;
    let skipCount = 0;
    let errorCount = 0;

    // Start processing rows (skip header)
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length < 2) continue; // Skip empty rows

      const rawNome = row[mapIndices.nome] || '';
      const rawCognome = row[mapIndices.cognome] || '';

      if (!rawNome && !rawCognome) {
        skipCount++;
        continue;
      }

      // Normalize for matching
      const norm = s => s.trim().toLowerCase();
      const searchNome = norm(rawNome);
      const searchCognome = norm(rawCognome);

      // Find match
      const match = scouts.find(s =>
        norm(s.nome) === searchNome && norm(s.cognome) === searchCognome
      );

      if (match) {
        // Prepare update payload
        const updates = {};

        const val = (idx) => {
          const v = row[idx];
          return (v && v.trim()) ? v.trim() : null;
        };

        // Mappa i campi solo se presenti nel CSV (sovrascrive solo se c'è valore nel CSV)
        // Se nel CSV è vuoto, non cancella il dato esistente (policy conservativa)

        const csv_cf = val(mapIndices.cf);
        if (csv_cf) updates.anag_cf = csv_cf;

        const csv_dob = val(mapIndices.dob); // Check format? CSV seems YYYY-MM-DD
        if (csv_dob) updates.anag_dob = csv_dob; // Firestore adapter handles string dates fine usually or we convert?
        // Adapter usually expects Date object or Timestamp. Let's ensure consistency.

        const csv_sex = val(mapIndices.sesso);
        if (csv_sex) {
          const sexMap = { 'M': 'maschio', 'F': 'femmina', 'm': 'maschio', 'f': 'femmina' };
          updates.anag_sesso = sexMap[csv_sex] || csv_sex.toLowerCase();
        }

        const csv_via = val(mapIndices.indirizzo);
        if (csv_via) updates.anag_indirizzo = csv_via;

        const csv_citta = val(mapIndices.citta);
        if (csv_citta) updates.anag_citta = csv_citta;

        // Genitori
        const g1n = val(mapIndices.g1_nome);
        if (g1n) updates.ct_g1_nome = g1n;
        const g1e = val(mapIndices.g1_email);
        if (g1e) updates.ct_g1_email = g1e;
        const g1t = val(mapIndices.g1_tel);
        if (g1t) updates.ct_g1_tel = g1t;

        const g2n = val(mapIndices.g2_nome);
        if (g2n) updates.ct_g2_nome = g2n;
        const g2e = val(mapIndices.g2_email);
        if (g2e) updates.ct_g2_email = g2e;
        const g2t = val(mapIndices.g2_tel);
        if (g2t) updates.ct_g2_tel = g2t;

        // Censimento (Tessera) - magari salviamo in un campo note o custom? 
        // Non vedo campo censimento esplicito nel model scout2.js, metto in note se serve?
        // Per ora ignoro se non richiesto.

        if (Object.keys(updates).length > 0) {
          try {
            await DATA.updateScout(match.id, updates, this.currentUser);
            appendLog(`✅ Aggiornato: ${rawNome} ${rawCognome}`);
            updatedCount++;
          } catch (e) {
            appendLog(`❌ Errore aggiornamento ${rawNome} ${rawCognome}: ${e.message}`);
            errorCount++;
          }
        } else {
          appendLog(`⏭️ Nessun nuovo dato per: ${rawNome} ${rawCognome}`);
          skipCount++;
        }

      } else {
        appendLog(`⚠️ Non trovato: ${rawNome} ${rawCognome}`);
        notFoundCount++;
      }
    }

    appendLog('-----------------------------------');
    appendLog(`COMPLETATO: ${updatedCount} aggiornati, ${notFoundCount} non trovati, ${errorCount} errori.`);

    this.showToast(`Import completato: ${updatedCount} aggiornati`);

  } catch (err) {
    appendLog('ERRORE FATALE: ' + err.message);
    console.error(err);
    this.showToast('Errore import CSV', { type: 'error' });
  } finally {
    this.hideLoadingOverlay();
  }
};

/**
 * Carica e visualizza i dati del profilo utente
 */
UI.loadUserProfile = async function () {
  // Campi Input
  const nomeInput = document.getElementById('userProfileNome');
  const cognomeInput = document.getElementById('userProfileCognome');
  const emailInput = document.getElementById('userProfileEmail');
  const roleInput = document.getElementById('userProfileRole');
  const idInput = document.getElementById('userProfileId');
  const saveBtn = document.getElementById('saveUserProfileBtn');

  if (!nomeInput || !emailInput) return;

  // Aspetta che currentUser sia popolato (massimo 3 tentativi per evitare polling infinito da logout)
  if (!this.currentUser) {
    this._profileRetries = (this._profileRetries || 0) + 1;
    if (this._profileRetries <= 3) {
      setTimeout(() => this.loadUserProfile(), 500);
    }
    return;
  }
  this._profileRetries = 0;

  // Cerca lo staff corrispondente
  try {
    if (!this.state.staff || this.state.staff.length === 0) {
      this.state = await DATA.loadAll();
    }

    const loginEmail = this.currentUser.email;
    const staffMember = (this.state.staff || []).find(s =>
      s.email && s.email.toLowerCase().trim() === loginEmail.toLowerCase().trim()
    );

    if (staffMember) {
      nomeInput.value = staffMember.nome || '';
      cognomeInput.value = staffMember.cognome || '';
      emailInput.value = staffMember.email || loginEmail;
      roleInput.value = staffMember.ruolo || '';
      idInput.value = staffMember.id;
    } else {
      // Se non trovato, pre-popola email ma non ID
      emailInput.value = loginEmail;
      roleInput.value = '';
      // Potremmo disabilitare il salvataggio se non ha ID staff? 
      // O permettere la creazione di un nuovo record staff? Per ora update solo esistente.
      if (saveBtn && !staffMember) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Profilo Staff non trovato (Contatta Admin)';
      }
    }
  } catch (e) {
    console.error('Errore caricamento profilo:', e);
    this.showToast('Errore caricamento dati profilo', { type: 'error' });
  }

  // Handler Salvataggio Profilo
  const form = document.getElementById('userProfileForm');
  if (form) {
    // Rimuovi listener precedenti clonando
    const newForm = form.cloneNode(true);
    form.parentNode.replaceChild(newForm, form);

    newForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('userProfileId').value;
      if (!id) {
        this.showToast('Impossibile salvare: ID staff mancante', { type: 'error' });
        return;
      }

      const payload = {
        id: id,
        nome: document.getElementById('userProfileNome').value.trim(),
        cognome: document.getElementById('userProfileCognome').value.trim(),
        email: document.getElementById('userProfileEmail').value.trim(),
        ruolo: document.getElementById('userProfileRole').value.trim()
      };

      const btn = document.getElementById('saveUserProfileBtn');
      this.setButtonLoading(btn, true);

      try {
        // Aggiorna Staff su Firestore
        await DATA.updateStaff(payload, this.currentUser);
        this.showToast('Profilo aggiornato con successo!');

        // Aggiorna stato locale
        this.state = await DATA.loadAll();

        // Aggiorna eventuale UI che dipende da questo (es header nome)
        // Se c'è header refresh logic, chiamala.
        // UI.updateHeaderUserInfo() se esistesse.

      } catch (err) {
        console.error('Errore salvataggio profilo:', err);
        this.showToast('Errore durante il salvataggio.', { type: 'error' });
      } finally {
        this.setButtonLoading(btn, false);
      }
    });
  }

  // Gestione Password Change (codice esistente)
  const toggleBtn = document.getElementById('togglePasswordChange');
  const formDiv = document.getElementById('passwordChangeForm');
  const cancelBtn = document.getElementById('cancelPasswordChange');
  const submitBtn = document.getElementById('submitPasswordChange');

  if (toggleBtn && formDiv) {
    const newToggle = toggleBtn.cloneNode(true);
    toggleBtn.parentNode.replaceChild(newToggle, toggleBtn);

    newToggle.addEventListener('click', () => {
      formDiv.classList.toggle('hidden');
    });

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        formDiv.classList.add('hidden');
        document.getElementById('newPassword').value = '';
        document.getElementById('confirmNewPassword').value = '';
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', async () => {
        const p1 = document.getElementById('newPassword').value;
        const p2 = document.getElementById('confirmNewPassword').value;

        if (!p1 || p1.length < 6) {
          this.showToast('La password deve essere di almeno 6 caratteri', { type: 'error' });
          return;
        }
        if (p1 !== p2) {
          this.showToast('Le password non coincidono', { type: 'error' });
          return;
        }

        this.setButtonLoading(submitBtn, true);
        try {
          await updatePassword(this.currentUser, p1);
          this.showToast('Password aggiornata con successo!');
          formDiv.classList.add('hidden');
        } catch (error) {
          console.error('Errore cambio password:', error);
          if (error.code === 'auth/requires-recent-login') {
            this.showToast('Per sicurezza, devi esserti loggato di recente. Esegui Logout e Login.', { type: 'warning' });
          } else {
            this.showToast('Errore: ' + error.message, { type: 'error' });
          }
        } finally {
          this.setButtonLoading(submitBtn, false);
        }
      });
    }
  }
};

/**
 * Parsa una stringa CSV gestendo i doppi apici
 */
UI.parseCSV = function (str) {
  const arr = [];
  let quote = false;
  let col = 0;
  let row = 0;
  let c = 0;

  for (; c < str.length; c++) {
    let cc = str[c], nc = str[c + 1];
    arr[row] = arr[row] || [];
    arr[row][col] = arr[row][col] || '';

    if (cc === '"' && quote && nc === '"') {
      arr[row][col] += cc; ++c; continue;
    }
    if (cc === '"') {
      quote = !quote; continue;
    }
    if (cc === ',' && !quote) {
      ++col; continue;
    }
    if (cc === '\r' && nc === '\n' && !quote) {
      ++row; col = 0; ++c; continue;
    }
    if (cc === '\n' && !quote) {
      ++row; col = 0; continue;
    }
    if (cc === '\r' && !quote) {
      ++row; col = 0; continue;
    }

    arr[row][col] += cc;
  }
  return arr;
};

/**
 * Gestione interfaccia Integrità Dati & Manutenzione (Fase 4)
 */
UI.setupDataIntegrityUI = function () {
  const checkBtn = document.getElementById('runIntegrityCheckBtn');
  const reportContainer = document.getElementById('integrityReportContainer');
  const summaryCard = document.getElementById('integritySummaryCard');
  const issuesList = document.getElementById('integrityIssuesList');
  const cleanOrphansAction = document.getElementById('cleanOrphansAction');
  const cleanOrphansBtn = document.getElementById('cleanOrphansBtn');
  const viewErrorsBtn = document.getElementById('viewErrorsBtn');
  const clearErrorsBtn = document.getElementById('clearErrorsBtn');
  const errorsContainer = document.getElementById('recentErrorsContainer');

  if (checkBtn && !checkBtn._bound) {
    checkBtn._bound = true;
    checkBtn.addEventListener('click', () => {
      const report = this.checkDataIntegrity();
      if (!reportContainer || !summaryCard || !issuesList) return;

      reportContainer.classList.remove('hidden');
      issuesList.innerHTML = '';

      if (report.isValid) {
        summaryCard.className = 'p-4 rounded-lg border text-sm font-medium bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300 border-green-200 dark:border-green-800';
        summaryCard.innerHTML = '✅ <strong>Integrità verificata al 100%:</strong> Nessun problema o incongruenza rilevata tra esploratori, attività, presenze e staff.';
        if (cleanOrphansAction) cleanOrphansAction.classList.add('hidden');
      } else {
        summaryCard.className = 'p-4 rounded-lg border text-sm font-medium bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
        summaryCard.innerHTML = `⚠️ <strong>Rilevati ${report.summary.totalIssues} potenziali problemi di integrità:</strong>`;

        const items = [];
        if (report.summary.totalOrphanPresences > 0) {
          items.push(`<li>• <strong>${report.summary.totalOrphanPresences}</strong> Presenze orfane (senza esploratore o attività corrispondente).</li>`);
        }
        if (report.summary.duplicateScouts.length > 0) {
          const esc = (v) => (this.escapeHtml ? this.escapeHtml(v) : String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
          const names = report.summary.duplicateScouts.map(d => d.scouts.map(s => esc(`${s.nome || ''} ${s.cognome || ''}`.trim())).join(', ')).join('; ');
          items.push(`<li>• <strong>${report.summary.duplicateScouts.length}</strong> Gruppi di esploratori omonimi (${names}).</li>`);
        }
        if (report.summary.duplicateStaffEmails.length > 0) {
          const esc = (v) => (this.escapeHtml ? this.escapeHtml(v) : String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
          const emails = report.summary.duplicateStaffEmails.map(d => esc(d.email)).join(', ');
          items.push(`<li>• <strong>${report.summary.duplicateStaffEmails.length}</strong> Staff con email duplicate (${emails}).</li>`);
        }
        if (report.summary.invalidDateActivities.length > 0) {
          items.push(`<li>• <strong>${report.summary.invalidDateActivities.length}</strong> Attività con date non valide o mancanti.</li>`);
        }
        issuesList.innerHTML = `<ul class="space-y-1.5">${items.join('')}</ul>`;

        if (cleanOrphansAction) {
          if (report.summary.totalOrphanPresences > 0) {
            cleanOrphansAction.classList.remove('hidden');
          } else {
            cleanOrphansAction.classList.add('hidden');
          }
        }
      }
    });
  }

  if (cleanOrphansBtn && !cleanOrphansBtn._bound) {
    cleanOrphansBtn._bound = true;
    cleanOrphansBtn.addEventListener('click', () => {
      this.showConfirmModal({
        title: 'Pulizia Presenze Orfane',
        message: 'Sei sicuro di voler eliminare tutte le presenze orfane non più collegate ad attività o esploratori esistenti?',
        confirmText: 'Sì, Elimina Orfani',
        cancelText: 'Annulla',
        onConfirm: async () => {
          await this.cleanOrphanPresences();
          if (checkBtn) checkBtn.click();
        }
      });
    });
  }

  if (viewErrorsBtn && !viewErrorsBtn._bound) {
    viewErrorsBtn._bound = true;
    viewErrorsBtn.addEventListener('click', () => {
      if (!errorsContainer) return;
      const isHidden = errorsContainer.classList.contains('hidden');
      if (isHidden) {
        const errors = this.getRecentErrors();
        if (!errors.length) {
          errorsContainer.textContent = 'Nessun errore applicativo registrato di recente.';
        } else {
          errorsContainer.textContent = JSON.stringify(errors, null, 2);
        }
        errorsContainer.classList.remove('hidden');
        viewErrorsBtn.textContent = 'Nascondi Log';
      } else {
        errorsContainer.classList.add('hidden');
        viewErrorsBtn.textContent = 'Mostra Log';
      }
    });
  }

  if (clearErrorsBtn && !clearErrorsBtn._bound) {
    clearErrorsBtn._bound = true;
    clearErrorsBtn.addEventListener('click', () => {
      this.clearRecentErrors();
      if (errorsContainer) {
        errorsContainer.textContent = 'Registro errori svuotato.';
      }
      this.showToast('Registro errori svuotato', { type: 'info' });
    });
  }
};

/**
 * Inizializza la visualizzazione dello stato di connessione con il portale CNGEI
 */
UI.initCngeiPreferences = async function () {
  const badge = document.getElementById('cngeiStatusBadge');
  const userEl = document.getElementById('cngeiUser');
  const incaricoEl = document.getElementById('cngeiIncarico');
  const sezGrupEl = document.getElementById('cngeiSezioneGruppo');
  const unitaEl = document.getElementById('cngeiUnita');
  const lastCheckEl = document.getElementById('cngeiLastCheck');
  const checkBtn = document.getElementById('checkCngeiConnectionBtn');

  if (!badge) return;

  const isDemoMode = !this.currentUser || this.currentUser.uid === 'demo_user' || this.currentUser.email === 'demo@scoutmaori.it';

  const updateDisplay = async (forceRefresh = false) => {
    if (!forceRefresh && isDemoMode) {
      badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:text-slate-300';
      badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-slate-400"></span> Disabilitato in Demo';
      if (userEl) userEl.textContent = 'Modalità Demo locale';
      if (incaricoEl) incaricoEl.textContent = '-';
      if (sezGrupEl) sezGrupEl.textContent = '-';
      if (unitaEl) unitaEl.textContent = '-';
      return;
    }
    if (this._cngeiChecking && !forceRefresh) return;
    this._cngeiChecking = true;

    badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/40 dark:text-amber-300';
    badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span> Verifica in corso...';

    if (checkBtn) {
      checkBtn.disabled = true;
      checkBtn.classList.add('opacity-75', 'cursor-not-allowed');
    }

    try {
      const status = await cngeiService.checkConnection(forceRefresh);
      const nowStr = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' ' + new Date().toLocaleDateString('it-IT');
      if (lastCheckEl) lastCheckEl.textContent = nowStr;

      if (status && status.connected) {
        badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-300';
        badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-emerald-500"></span> Connesso';

        if (userEl) userEl.textContent = status.user?.alias || 'Account CNGEI';
        if (incaricoEl) incaricoEl.textContent = status.user?.wbcr ? 'Capo Reparto (Wood Badge)' : 'Staff Reparto';
        if (sezGrupEl) sezGrupEl.textContent = `${status.sezione || 'Torino'} · ${status.gruppo || 'Gruppo 4'}`;
        if (unitaEl) unitaEl.textContent = status.unita || 'Reparto 4';

        if (forceRefresh) {
          this.showToast('Connessione al portale CNGEI verificata con successo!', { type: 'success' });
        }
      } else {
        badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-900/40 dark:text-rose-300';
        badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-rose-500"></span> Non connesso';

        if (userEl) userEl.textContent = 'Non raggiungibile';
        if (incaricoEl) incaricoEl.textContent = '-';
        if (sezGrupEl) sezGrupEl.textContent = '-';
        if (unitaEl) unitaEl.textContent = '-';

        if (forceRefresh) {
          this.showToast('Errore connessione CNGEI: ' + (status?.error || 'Server non raggiungibile'), { type: 'error', duration: 4000 });
        }
      }
    } catch (err) {
      badge.className = 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-900/40 dark:text-rose-300';
      badge.innerHTML = '<span class="w-2 h-2 rounded-full bg-rose-500"></span> Errore';
      if (forceRefresh) {
        this.showToast('Errore di connessione: ' + err.message, { type: 'error' });
      }
    } finally {
      this._cngeiChecking = false;
      if (checkBtn) {
        checkBtn.disabled = false;
        checkBtn.classList.remove('opacity-75', 'cursor-not-allowed');
      }
    }
  };

  if (checkBtn && !checkBtn._cngeiBound) {
    checkBtn._cngeiBound = true;
    checkBtn.addEventListener('click', () => updateDisplay(true));
  }

  // Verifica iniziale deduplicata (una sola volta per sessione pagina, saltata in Demo)
  if (!this._cngeiInitDone) {
    this._cngeiInitDone = true;
    updateDisplay(false);
  }
};

