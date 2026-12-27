import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../js/core/firebase.js', () => ({
  db: {},
  auth: {},
  messaging: null,
  collection: vi.fn(),
  doc: vi.fn(),
  getDocs: vi.fn(),
  addDoc: vi.fn(),
  setDoc: vi.fn(),
  deleteDoc: vi.fn(),
  updateDoc: vi.fn(),
  getDoc: vi.fn(),
  query: vi.fn(),
  limit: vi.fn(),
  startAfter: vi.fn(),
  orderBy: vi.fn(),
  where: vi.fn(),
  Timestamp: { now: () => new Date(), fromDate: (d) => d },
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
  setPersistence: vi.fn(),
  browserLocalPersistence: {},
  updatePassword: vi.fn(),
  getToken: vi.fn(),
  onMessage: vi.fn(),
}));

import { UI } from '../js/ui/ui.js';
import { DATA } from '../js/data/data-facade.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SHARED_HTML = fs.readFileSync(path.join(ROOT, 'shared.html'), 'utf8');

describe('Stitch Shell, Dual-Theme, RBAC & Notifications (Real UI)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.classList.remove('dark');
    document.body.innerHTML = `<div id="shared-header">${SHARED_HTML}</div><main id="main-content"></main>`;
    UI.currentUser = null;
    UI._notifDocClickBound = false;
    UI._offlineListenersBound = false;
    UI.state = {
      staff: [
        { id: 'st_cr', uid: 'u_cr', email: 'cr@maori.it', nome: 'Mario', cognome: 'CR', ruolo: 'CR' },
        { id: 'st_vcr', uid: 'u_vcr', email: 'vcr@maori.it', nome: 'Lucia', cognome: 'VCR', ruolo: 'VCR' },
        { id: 'st_sisr', uid: 'u_sisr', email: 'sisr@maori.it', nome: 'Paolo', cognome: 'SiSR', ruolo: 'SiSR' },
        { id: 'st_ris', uid: 'u_ris', email: 'ris@maori.it', nome: 'Anna', cognome: 'RiS', ruolo: 'RiS' },
      ],
      scouts: [],
      accessRequests: [],
    };
    window.history.pushState({}, '', '/index.html');
    vi.spyOn(UI, 'showToast').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('shared.html contiene tutti gli ID Stitch e usa flex (non grid-cols-4) per #stitchBottomNav', () => {
    const requiredIds = [
      'sidebarToggle',
      'sidebarOverlay',
      'mainSidebar',
      'closeSidebar',
      'connectionStatus',
      'themeToggle',
      'theme-icon-sun',
      'theme-icon-moon',
      'notificationsBell',
      'notificationsDropdown',
      'markAllReadBtn',
      'selectedStaffName',
      'sidebarStaffName',
      'sidebarRoleBadge',
      'stitchBottomNav',
      'current-page-label',
    ];
    for (const id of requiredIds) {
      expect(document.getElementById(id), `missing #${id}`).not.toBeNull();
    }

    const bottomNav = document.getElementById('stitchBottomNav');
    expect(bottomNav.classList.contains('flex')).toBe(true);
    expect(bottomNav.classList.contains('grid-cols-4')).toBe(false);
    const items = bottomNav.querySelectorAll('.bottom-nav-item');
    expect(items.length).toBe(4);
    items.forEach((el) => {
      expect(el.classList.contains('flex-1')).toBe(true);
    });
  });

  it('applyRoleBasedUI gestisce CR, VCR, SiSR, RiS, guest e demo senza bug', () => {
    vi.useFakeTimers();
    DATA.useFirestore();

    const espBottom = document.querySelector('#stitchBottomNav a[href="esploratori.html"]');
    const homeBottom = document.querySelector('#stitchBottomNav a[href="index.html"]');

    // CR & VCR vedono tutte e 4 le voci bottom nav
    for (const [uid, email, role] of [
      ['u_cr', 'cr@maori.it', 'CR'],
      ['u_vcr', 'vcr@maori.it', 'VCR'],
    ]) {
      UI.currentUser = { uid, email };
      expect(UI.getUserRole().ruolo).toBe(role);
      UI.applyRoleBasedUI();
      expect(espBottom.style.display).not.toBe('none');
      expect(homeBottom.style.display).not.toBe('none');
      expect(document.getElementById('sidebarRoleBadge').textContent).toBe(role);
    }

    // SiSR & RiS nascondono Esploratori ma mantengono Home (layout flex senza buchi)
    for (const [uid, email, role] of [
      ['u_sisr', 'sisr@maori.it', 'SiSR'],
      ['u_ris', 'ris@maori.it', 'RiS'],
    ]) {
      UI.currentUser = { uid, email };
      expect(UI.getUserRole().ruolo).toBe(role);
      UI.applyRoleBasedUI();
      expect(espBottom.style.display).toBe('none');
      expect(homeBottom.style.display).not.toBe('none');
      expect(document.getElementById('sidebarRoleBadge').textContent).toBe(role);
    }

    // Guest viene nascosto e avvisato (nessun accesso non autorizzato)
    UI.currentUser = { uid: 'unknown_uid', email: 'ghost@example.com' };
    expect(UI.getUserRole().type).toBe('guest');
    UI.applyRoleBasedUI();
    expect(homeBottom.style.display).toBe('none');
    expect(document.getElementById('mainSidebar').style.display).toBe('none');

    // Demo mode deve essere riconosciuto come CR (niente kickout!)
    DATA.useLocal();
    UI.currentUser = { uid: 'demo_user', email: 'demo@scoutmaori.it' };
    expect(UI.getUserRole().ruolo).toBe('CR');
    UI.applyRoleBasedUI();
    expect(espBottom.style.display).not.toBe('none');
    expect(document.getElementById('mainSidebar').style.display).not.toBe('none');
  });

  it('highlightActiveNavItem aggiorna #current-page-label per index, attivita e scout2 e attiva sia drawer che bottom nav', () => {
    window.history.pushState({}, '', '/index.html');
    UI.highlightActiveNavItem();
    expect(document.getElementById('current-page-label').textContent).toBe('Home');
    expect(document.querySelector('#stitchBottomNav a[href="index.html"]').classList.contains('active')).toBe(true);
    expect(document.querySelector('#mainSidebar a[href="index.html"]').classList.contains('active')).toBe(true);

    window.history.pushState({}, '', '/attivita.html');
    UI.highlightActiveNavItem();
    expect(document.getElementById('current-page-label').textContent).toBe('Dettaglio Attività');

    window.history.pushState({}, '', '/scout2.html?id=s1');
    UI.highlightActiveNavItem();
    expect(document.getElementById('current-page-label').textContent).toBe('Scheda Esploratore');
  });

  it('toggleTheme reale sincronizza data-theme, .dark, app-theme, app-preferences e icone SVG senza race timeout', () => {
    UI.setupTheme();
    UI.applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.getElementById('theme-icon-sun').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('theme-icon-moon').classList.contains('hidden')).toBe(false);

    // Click reale sul pulsante #themeToggle
    document.getElementById('themeToggle').click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('app-theme')).toBe('dark');
    expect(JSON.parse(localStorage.getItem('app-preferences')).theme).toBe('dark');
    expect(document.getElementById('theme-icon-sun').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('theme-icon-moon').classList.contains('hidden')).toBe(true);

    // Secondo click torna light sincrono
    document.getElementById('themeToggle').click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('app-theme')).toBe('light');
    expect(JSON.parse(localStorage.getItem('app-preferences')).theme).toBe('light');
  });

  it('setupInAppNotifications reale apre/chiude #notificationsDropdown con .hidden e aria-expanded', () => {
    UI.currentUser = { uid: 'u_cr', email: 'cr@maori.it' };
    vi.spyOn(UI, 'updateNotificationsBadge').mockImplementation(() => {});
    vi.spyOn(UI, 'renderNotificationsList').mockImplementation(() => {});

    UI.setupInAppNotifications();
    // Idempotenza: chiamare due volte non duplica il listener
    UI.setupInAppNotifications();

    const bell = document.getElementById('notificationsBell');
    const drop = document.getElementById('notificationsDropdown');

    expect(drop.classList.contains('hidden')).toBe(true);
    expect(bell.getAttribute('aria-expanded')).toBe('false');

    bell.click();
    expect(drop.classList.contains('hidden')).toBe(false);
    expect(bell.getAttribute('aria-expanded')).toBe('true');

    // Click fuori chiude
    document.body.click();
    expect(drop.classList.contains('hidden')).toBe(true);
    expect(bell.getAttribute('aria-expanded')).toBe('false');
  });

  it('updateConnectionIndicator reale preserva .status-dot e .status-text in #connectionStatus', () => {
    const statusEl = document.getElementById('connectionStatus');
    expect(statusEl.querySelector('.status-dot')).not.toBeNull();
    expect(statusEl.querySelector('.status-text')).not.toBeNull();

    UI.updateConnectionIndicator(false);
    expect(statusEl.classList.contains('hidden')).toBe(false);
    expect(statusEl.querySelector('.status-dot')).not.toBeNull();
    expect(statusEl.querySelector('.status-text').textContent).toBe('Offline');

    UI.updateConnectionIndicator(true);
    expect(statusEl.querySelector('.status-dot')).not.toBeNull();
    expect(statusEl.querySelector('.status-text').textContent).toBe('Online');
  });
});
