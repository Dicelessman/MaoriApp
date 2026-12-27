import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ACTIVE_PAGES = [
  'index.html',
  'presenze.html',
  'storico-presenze.html',
  'dashboard.html',
  'calendario.html',
  'esploratori.html',
  'staff.html',
  'liste.html',
  'pagamenti.html',
  'documenti.html',
  'preferenze.html',
  'attivita.html',
  'scout2.html',
  'archivio.html',
  'scadenze.html',
  'scorte.html',
  'preventivo.html',
  'gara.html',
  'menu.html',
];

const PARTIALS = ['shared.html', 'modals.html'];
const MOJIBAKE_TOKENS = ['âš', 'Ã ', 'Ã¨', 'Ã¹', 'Ã²', 'Ã¬'];
const BALANCED_TAGS = ['div', 'main', 'section', 'header', 'aside', 'nav'];

function checkTagBalance(html) {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ''))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => m.replace(/[^\n]/g, ''))
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) => m.replace(/[^\n]/g, ''));
  const stack = [];
  const issues = [];
  const tagSet = new Set(BALANCED_TAGS);

  for (const m of cleaned.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const close = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (!tagSet.has(tag)) continue;
    const line = cleaned.slice(0, m.index).split('\n').length;
    if (!close) {
      const idMatch = m[3].match(/id=["']([^"']+)["']/i);
      stack.push({ tag, line, id: idMatch ? `#${idMatch[1]}` : '' });
    } else {
      let idx = -1;
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].tag === tag) {
          idx = k;
          break;
        }
      }
      if (idx === -1) {
        issues.push(`Stray </${tag}> at line ${line}`);
      } else {
        if (idx !== stack.length - 1) {
          const skipped = stack.slice(idx + 1).map((x) => `${x.tag}${x.id}@${x.line}`).join(', ');
          issues.push(`</${tag}> at line ${line} closes ${stack[idx].tag}${stack[idx].id}@${stack[idx].line} past [${skipped}]`);
        }
        stack.splice(idx, stack.length - idx);
      }
    }
  }
  for (const unclosed of stack) {
    issues.push(`Unclosed <${unclosed.tag}${unclosed.id}> at line ${unclosed.line}`);
  }
  return issues;
}

describe('HTML Smoke & Stitch Guardrails', () => {
  it('tutte le 19 pagine attive hanno meta viewport-fit=cover, theme-color #15803d, Tailwind darkMode class e pre-paint theme script', () => {
    for (const file of ACTIVE_PAGES) {
      const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(html, `${file}: viewport-fit=cover`).toMatch(/name=["']viewport["'][^>]*viewport-fit=cover/i);
      expect(html, `${file}: theme-color`).toMatch(/name=["']theme-color["'][^>]*content=["']#15803d["']/i);
      expect(html, `${file}: Tailwind CDN`).toContain('https://cdn.tailwindcss.com');
      expect(html, `${file}: tailwind.config darkMode class`).toMatch(/darkMode\s*:\s*['"]class['"]/);
      expect(html, `${file}: pre-paint data-theme`).toContain("setAttribute('data-theme'");
    }
  });

  it('tutte le pagine attive e partial hanno tag strutturali bilanciati (div, main, section, header, aside, nav)', () => {
    for (const file of [...ACTIVE_PAGES, ...PARTIALS]) {
      const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const issues = checkTagBalance(html);
      expect(issues, `${file}:\n${issues.join('\n')}`).toEqual([]);
    }
  });

  it('nessun mojibake UTF-8 nei file HTML root', () => {
    for (const file of [...ACTIVE_PAGES, ...PARTIALS]) {
      const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
      for (const token of MOJIBAKE_TOKENS) {
        expect(html.includes(token), `${file} contains mojibake token "${token}"`).toBe(false);
      }
    }
  });

  it('calendario.html non nidifica #cngeiEventsModal dentro #cal_confirmDeleteActivityModal', () => {
    const html = fs.readFileSync(path.join(ROOT, 'calendario.html'), 'utf8');
    const delStart = html.indexOf('id="cal_confirmDeleteActivityModal"');
    const cngeiStart = html.indexOf('id="cngeiEventsModal"');
    expect(delStart).toBeGreaterThan(-1);
    expect(cngeiStart).toBeGreaterThan(delStart);
    const between = html.slice(delStart, cngeiStart);
    const opens = (between.match(/<div\b/gi) || []).length;
    const closes = (between.match(/<\/div>/gi) || []).length;
    expect(opens, 'unclosed div before cngeiEventsModal').toBe(closes);
  });

  it('gara.html modali usano la classe .modal e tutte le pagine hanno registro SW (tranne stub statistiche.html)', () => {
    const gara = fs.readFileSync(path.join(ROOT, 'gara.html'), 'utf8');
    expect(gara).toMatch(/id=["']modalAssegnaPunti["'][^>]*class=["'][^"']*\bmodal\b/);
    expect(gara).toMatch(/id=["']modalGestioneCategorie["'][^>]*class=["'][^"']*\bmodal\b/);

    for (const file of ACTIVE_PAGES) {
      const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(html, `${file}: sw.js registration`).toContain('serviceWorker');
    }
  });
});
