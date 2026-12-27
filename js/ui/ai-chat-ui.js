// @ts-nocheck
/**
 * Interfaccia globale Assistente IA per lo Staff di MaoriApp2.
 * Visibile solo a staff autenticato (CR, VCR, SiSR, RiS). Predisposta per estensione vocale.
 * @module ui/ai-chat-ui
 */

import { auth } from '../core/firebase.js';
import { escapeHtml } from '../utils/utils.js';
import { createAiDataTools } from '../services/ai-data-tools.js';

const STORAGE_KEY = 'maori_ai_chat_history_v1';
const STAFF_ROLES = new Set(['CR', 'VCR', 'SiSR', 'RiS']);

function renderSimpleMarkdown(text) {
  const escaped = escapeHtml(String(text || ''));
  return escaped
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-xs">$1</code>')
    .replace(/\n- /g, '\n• ')
    .replace(/\n/g, '<br>');
}

export function initMaoriAiChat({ DATA, UI }) {
  if (typeof document === 'undefined') return null;
  if (window.MaoriAIChat) return window.MaoriAIChat;

  const fab = document.getElementById('maoriAiFab');
  const drawer = document.getElementById('maoriAiDrawer');
  const closeBtn = document.getElementById('maoriAiCloseBtn');
  const clearBtn = document.getElementById('maoriAiClearBtn');
  const voiceToggleBtn = document.getElementById('maoriAiVoiceToggleBtn');
  const messagesEl = document.getElementById('maoriAiMessages');
  const formEl = document.getElementById('maoriAiForm');
  const inputEl = document.getElementById('maoriAiInput');
  const sendBtn = document.getElementById('maoriAiSendBtn');

  if (!fab || !drawer || !messagesEl || !formEl || !inputEl) return null;

  const dataTools = createAiDataTools({
    DATA,
    UI,
    getCurrentUser: () => UI?.currentUser || auth?.currentUser || null,
  });

  const state = {
    open: false,
    busy: false,
    voiceMode: false,
    messages: [], // { role: 'user'|'assistant', text, actions?, disambiguations?, isError? }
    geminiContents: [], // storia tecnica per /api/ai-chat
    pendingDisambigContext: null, // deprecated placeholder removed
  };

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.messages)) state.messages = parsed.messages.slice(-30);
      if (Array.isArray(parsed?.geminiContents)) state.geminiContents = parsed.geminiContents.slice(-24);
    } catch (_) {
      // ignore storage errors
    }
  }

  function saveSession() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
        messages: state.messages.slice(-30),
        geminiContents: state.geminiContents.slice(-24),
      }));
    } catch (_) {
      // ignore storage errors
    }
  }

  function isAllowedStaff() {
    const user = UI?.currentUser || auth?.currentUser;
    if (!user) return false;
    const roleInfo = UI?.getUserRole ? UI.getUserRole() : {};
    return STAFF_ROLES.has(roleInfo?.ruolo);
  }

  function syncVisibility() {
    const allowed = isAllowedStaff();
    fab.classList.toggle('hidden', !allowed);
    if (!allowed && state.open) {
      setOpen(false);
    }
  }

  function setOpen(nextOpen) {
    state.open = Boolean(nextOpen);
    drawer.classList.toggle('hidden', !state.open);
    fab.setAttribute('aria-expanded', state.open ? 'true' : 'false');
    if (state.open) {
      renderMessages();
      const isMobile = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 767px)').matches;
      if (!isMobile) {
        setTimeout(() => inputEl.focus(), 60);
      }
    }
  }

  function renderMessages() {
    if (state.messages.length === 0) {
      messagesEl.innerHTML = `
        <div class="maori-ai-empty text-xs text-gray-500 dark:text-gray-400 space-y-2 p-3">
          <p class="font-semibold text-gray-700 dark:text-gray-200">Assistente Reparto Maori</p>
          <p>Puoi chiedere statistiche, dettagli su esploratori, attività, quote, scadenze, magazzino o Gara di Reparto, oppure eseguire azioni dirette:</p>
          <div class="flex flex-wrap gap-1.5 pt-1">
            <button type="button" class="maori-ai-chip" data-prompt="Mostrami la classifica della Gara di Reparto">Classifica Gara</button>
            <button type="button" class="maori-ai-chip" data-prompt="Chi ha meno del 70% di presenze?">Presenze &lt; 70%</button>
            <button type="button" class="maori-ai-chip" data-prompt="Quali certificati medici sono scaduti o mancanti?">Certificati medici</button>
          </div>
        </div>
      `;
      return;
    }

    messagesEl.innerHTML = state.messages.map((msg, msgIdx) => {
      const isUser = msg.role === 'user';
      const bubbleCls = isUser
        ? 'ml-auto bg-green-700 text-white'
        : (msg.isError
          ? 'mr-auto bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
          : 'mr-auto bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-gray-700');

      const actionsHtml = Array.isArray(msg.actions) && msg.actions.length > 0
        ? `<div class="mt-2 space-y-1.5">${msg.actions.map((act, actIdx) => `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 text-[11px] text-green-900 dark:text-green-200">
              <span>✅ ${escapeHtml(act.summary)}</span>
              ${act.undoSpec && !act.undone
                ? `<button type="button" class="maori-ai-undo-btn shrink-0 px-2 py-0.5 rounded bg-white dark:bg-gray-800 border border-green-300 dark:border-green-700 font-semibold hover:bg-green-100" data-msg="${msgIdx}" data-act="${actIdx}">Ripristina</button>`
                : (act.undone ? '<span class="text-[10px] opacity-75">Ripristinato</span>' : '')}
            </div>`).join('')}</div>`
        : '';

      const disambigHtml = Array.isArray(msg.disambiguations) && msg.disambiguations.length > 0
        ? `<div class="mt-2 flex flex-wrap gap-1.5">${msg.disambiguations.map((opt, optIdx) => `
            <button type="button" class="maori-ai-disambig-btn px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100" data-msg="${msgIdx}" data-opt="${optIdx}">
              ${escapeHtml(opt.label)}
            </button>`).join('')}</div>`
        : '';

      return `
        <div class="flex flex-col ${isUser ? 'items-end' : 'items-start'}">
          <div class="max-w-[88%] rounded-xl px-3 py-2 text-xs sm:text-sm leading-relaxed ${bubbleCls}">
            ${renderSimpleMarkdown(msg.text)}
            ${actionsHtml}
            ${disambigHtml}
          </div>
        </div>
      `;
    }).join('');

    if (state.busy) {
      messagesEl.innerHTML += `
        <div class="flex items-start">
          <div class="rounded-xl px-3 py-2 text-xs bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-700">
            Sto consultando i dati del Reparto...
          </div>
        </div>
      `;
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  async function callApi(contents, voiceMode) {
    const user = UI?.currentUser || auth?.currentUser;
    const idToken = user && typeof user.getIdToken === 'function' ? await user.getIdToken() : '';
    const resp = await fetch('/api/ai-chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({
        contents,
        contextPage: typeof window !== 'undefined' ? window.location.pathname : '',
        voiceMode,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const defaultMsg = resp.status === 401
        ? 'Sessione scaduta: effettua nuovamente il login.'
        : (resp.status === 403
          ? 'Accesso negato: funzione riservata allo staff autorizzato.'
          : `Errore server (${resp.status})`);
      const msg = data.message || defaultMsg;
      throw new Error(data.detail ? `${msg} — ${data.detail}` : msg);
    }
    return data;
  }

  async function runConversationTurn(userText, opts = {}) {
    if (!userText || state.busy) return;
    if (!isAllowedStaff()) {
      UI?.showToast?.('Funzione riservata allo staff autenticato.', { type: 'warning' });
      return;
    }

    const useVoice = opts.voiceMode !== undefined ? Boolean(opts.voiceMode) : state.voiceMode;
    state.busy = true;
    inputEl.disabled = true;
    if (sendBtn) sendBtn.disabled = true;

    const turnStartLen = state.geminiContents.length;
    if (!opts.silentUserBubble) {
      state.messages.push({ role: 'user', text: userText });
    }
    state.geminiContents.push({ role: 'user', parts: [{ text: userText }] });
    renderMessages();

    const executedActions = [];
    let disambiguations = [];

    try {
      let step = 0;
      let finalReply = '';
      while (step < 5) {
        step += 1;
        const res = await callApi(state.geminiContents, useVoice);
        if (res.modelContent) {
          state.geminiContents.push(res.modelContent);
        }
        if (res.status === 'tool_calls' && Array.isArray(res.toolCalls) && res.toolCalls.length > 0) {
          const responseParts = [];
          for (const tc of res.toolCalls) {
            const toolOut = await dataTools.runToolCall(tc.name, tc.args || {});
            if (toolOut && toolOut.status === 'executed') {
              executedActions.push({
                summary: toolOut.summary,
                undoSpec: toolOut.undoSpec || null,
                undone: false,
              });
            } else if (toolOut && toolOut.status === 'ambiguous' && Array.isArray(toolOut.options)) {
              disambiguations = toolOut.options.map((o) => ({
                label: o.label,
                toolName: tc.name,
                args: { ...(tc.args || {}), ...(o.argsPatch || {}) },
              }));
            }
            responseParts.push({
              functionResponse: {
                name: tc.name,
                response: { result: toolOut },
              },
            });
          }
          state.geminiContents.push({ role: 'user', parts: responseParts });
          continue;
        }
        finalReply = res.reply || 'Fatto.';
        break;
      }

      state.messages.push({
        role: 'assistant',
        text: finalReply || (executedActions.length > 0 ? 'Azioni eseguite. Vedi riepilogo qui sopra.' : 'Operazione completata.'),
        actions: executedActions,
        disambiguations,
      });
      saveSession();
    } catch (err) {
      // Ripristina la storia tecnica al turno precedente per non lasciare turni orfani
      state.geminiContents = state.geminiContents.slice(0, turnStartLen);
      state.messages.push({
        role: 'assistant',
        text: err?.message || 'Errore durante la richiesta.',
        isError: true,
      });
    } finally {
      state.busy = false;
      inputEl.disabled = false;
      if (sendBtn) sendBtn.disabled = false;
      renderMessages();
      if (state.open) inputEl.focus();
    }
  }

  async function resolveDisambiguation(option) {
    if (!option || state.busy) return;
    state.busy = true;
    renderMessages();
    try {
      const toolOut = await dataTools.runToolCall(option.toolName, option.args || {});
      if (toolOut?.status === 'executed') {
        state.messages.push({
          role: 'assistant',
          text: `Fatto: ${toolOut.summary}`,
          actions: [{ summary: toolOut.summary, undoSpec: toolOut.undoSpec || null, undone: false }],
        });
      } else if (toolOut?.status === 'ambiguous' && Array.isArray(toolOut.options)) {
        state.messages.push({
          role: 'assistant',
          text: toolOut.message || 'Serve ancora una scelta:',
          disambiguations: toolOut.options.map((o) => ({
            label: o.label,
            toolName: option.toolName,
            args: { ...(option.args || {}), ...(o.argsPatch || {}) },
          })),
        });
      } else {
        state.messages.push({
          role: 'assistant',
          text: toolOut?.message || 'Operazione non completata.',
          isError: true,
        });
      }
      saveSession();
    } catch (err) {
      state.messages.push({ role: 'assistant', text: err?.message || 'Errore esecuzione.', isError: true });
    } finally {
      state.busy = false;
      renderMessages();
    }
  }

  // Event listeners
  fab.addEventListener('click', () => setOpen(!state.open));
  closeBtn?.addEventListener('click', () => setOpen(false));
  clearBtn?.addEventListener('click', () => {
    state.messages = [];
    state.geminiContents = [];
    saveSession();
    renderMessages();
  });
  voiceToggleBtn?.addEventListener('click', () => {
    state.voiceMode = !state.voiceMode;
    voiceToggleBtn.classList.toggle('is-active', state.voiceMode);
    voiceToggleBtn.title = state.voiceMode
      ? 'Modalità risposta breve/vocale attiva (STT/TTS pronto per Fase 2)'
      : 'Attiva modalità risposte brevi (predisposizione vocale)';
    UI?.showToast?.(
      state.voiceMode ? 'Risposte brevi attive (pronto per modulo vocale).' : 'Modalità testo standard attiva.',
      { type: 'info', duration: 2500 }
    );
  });

  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const txt = (inputEl.value || '').trim();
    if (!txt) return;
    inputEl.value = '';
    runConversationTurn(txt);
  });

  messagesEl.addEventListener('click', async (e) => {
    const chip = e.target.closest('.maori-ai-chip');
    if (chip) {
      const prompt = chip.getAttribute('data-prompt') || '';
      if (prompt) runConversationTurn(prompt);
      return;
    }

    const disambigBtn = e.target.closest('.maori-ai-disambig-btn');
    if (disambigBtn) {
      const msgIdx = Number(disambigBtn.getAttribute('data-msg'));
      const optIdx = Number(disambigBtn.getAttribute('data-opt'));
      const option = state.messages[msgIdx]?.disambiguations?.[optIdx];
      if (option) await resolveDisambiguation(option);
      return;
    }

    const undoBtn = e.target.closest('.maori-ai-undo-btn');
    if (undoBtn) {
      const msgIdx = Number(undoBtn.getAttribute('data-msg'));
      const actIdx = Number(undoBtn.getAttribute('data-act'));
      const act = state.messages[msgIdx]?.actions?.[actIdx];
      if (act && act.undoSpec && !act.undone) {
        undoBtn.disabled = true;
        const ok = await dataTools.undoAction(act.undoSpec).catch(() => false);
        if (ok) {
          act.undone = true;
          saveSession();
          renderMessages();
          UI?.showToast?.('Azione ripristinata.', { type: 'info' });
        } else {
          undoBtn.disabled = false;
          UI?.showToast?.('Impossibile ripristinare questa azione.', { type: 'error' });
        }
      }
    }
  });

  loadSession();
  syncVisibility();

  const api = {
    open: () => setOpen(true),
    close: () => setOpen(false),
    syncVisibility,
    sendPrompt: (text, opts = {}) => {
      if (!state.open) setOpen(true);
      return runConversationTurn(text, opts);
    },
  };
  window.MaoriAIChat = api;
  return api;
}
