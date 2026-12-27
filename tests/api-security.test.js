import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const { createHandler: createCngeiHandler } = require('../api/cngei.js');
const { createHandler: createRicettaHandler } = require('../api/ricetta-import.js');
const { createHandler: createAiHandler } = require('../api/ai-chat.js');
const cronHandler = require('../api/cron-deadlines.js');
const { isPrivateOrReservedIp, isSafeRelativeUrl } = require('../api/_security.js');

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.body = obj; return this; },
    end(payload) { this.raw = payload; return this; },
  };
}

function makeStaffFetch({ emailVerified = true, role = 'staff' } = {}) {
  return vi.fn(async (url) => {
    if (url.includes('identitytoolkit.googleapis.com')) {
      return {
        ok: true,
        json: async () => ({
          users: [{
            localId: 'staff_uid_1',
            email: 'capo@maori.it',
            emailVerified,
            customAttributes: role ? JSON.stringify({ role }) : '{}',
          }],
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  });
}

describe('API Security Hardening (fail-closed)', () => {
  it('/api/cngei rifiuta 401 senza auth e 500 se CNGEI_API_TOKEN manca', async () => {
    const handlerNoAuth = createCngeiHandler({ cngeiToken: 'tok-test', env: {} });
    const r1 = makeRes();
    await handlerNoAuth({ method: 'GET', url: '/api/cngei/persona/me', headers: {}, query: {} }, r1);
    expect(r1.statusCode).toBe(401);

    const handlerNoToken = createCngeiHandler({
      cngeiToken: '',
      env: {},
      fetchImpl: makeStaffFetch(),
    });
    const r2 = makeRes();
    await handlerNoToken({
      method: 'GET',
      url: '/api/cngei/persona/me',
      headers: { authorization: 'Bearer valid' },
      query: {},
    }, r2);
    expect(r2.statusCode).toBe(500);
    expect(r2.body.error).toBe('CNGEI_API_TOKEN_MISSING');
  });

  it('/api/cngei blocca traversal e rotte/metodi non consentiti', async () => {
    const handler = createCngeiHandler({
      cngeiToken: 'tok-test',
      env: {},
      fetchImpl: makeStaffFetch(),
    });

    const rTraversal = makeRes();
    await handler({
      method: 'GET',
      url: '/api/cngei/persona/../admin',
      headers: { authorization: 'Bearer valid' },
      query: { path: 'persona/../admin' },
    }, rTraversal);
    expect(rTraversal.statusCode).toBe(403);

    const rDelete = makeRes();
    await handler({
      method: 'DELETE',
      url: '/api/cngei/persona/123',
      headers: { authorization: 'Bearer valid' },
      query: {},
    }, rDelete);
    expect(rDelete.statusCode).toBe(405);
  });

  it('/api/cron-deadlines fail-closed su GET e POST senza secret/auth e rifiuta URL esterni', async () => {
    const rGetNoSecret = makeRes();
    await cronHandler({ method: 'GET', headers: {} }, rGetNoSecret, { env: {} });
    expect(rGetNoSecret.statusCode).toBe(401);

    const rPostNoAuth = makeRes();
    await cronHandler({ method: 'POST', headers: {}, body: { action: 'send_single' } }, rPostNoAuth, { env: { CRON_SECRET: 's1' } });
    expect(rPostNoAuth.statusCode).toBe(401);

    expect(isSafeRelativeUrl('/scadenze.html')).toBe(true);
    expect(isSafeRelativeUrl('https://evil.example')).toBe(false);
    expect(isSafeRelativeUrl('//evil.example')).toBe(false);
    expect(isSafeRelativeUrl('javascript:alert(1)')).toBe(false);
  });

  it('/api/ricetta-import rifiuta 401 senza auth e blocca URL SSRF/IP privati', async () => {
    const handler = createRicettaHandler({
      env: {},
      fetchImpl: makeStaffFetch(),
      lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
    });

    const rNoAuth = makeRes();
    await handler({ method: 'GET', headers: {}, query: { url: 'https://example.com' } }, rNoAuth);
    expect(rNoAuth.statusCode).toBe(401);

    const rSsrf = makeRes();
    await handler({
      method: 'GET',
      headers: { authorization: 'Bearer valid' },
      query: { url: 'https://internal.local/secret' },
    }, rSsrf);
    expect(rSsrf.statusCode).toBe(400);

    const rHttp = makeRes();
    await handler({
      method: 'GET',
      headers: { authorization: 'Bearer valid' },
      query: { url: 'http://example.com/recipe' },
    }, rHttp);
    expect(rHttp.statusCode).toBe(400);

    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
  });

  it('/api/ai-chat rifiuta utenti non verificati (403), non-staff (403) e JSON malformato (400)', async () => {
    const unverified = createAiHandler({
      geminiApiKey: 'fake',
      env: {},
      fetchImpl: makeStaffFetch({ emailVerified: false, role: 'staff' }),
    });
    const r1 = makeRes();
    await unverified({
      method: 'POST',
      headers: { authorization: 'Bearer valid' },
      body: { contents: [{ role: 'user', parts: [{ text: 'Ciao' }] }] },
    }, r1);
    expect(r1.statusCode).toBe(403);

    const nonStaff = createAiHandler({
      geminiApiKey: 'fake',
      env: {},
      fetchImpl: makeStaffFetch({ emailVerified: true, role: '' }),
    });
    const r2 = makeRes();
    await nonStaff({
      method: 'POST',
      headers: { authorization: 'Bearer valid' },
      body: { contents: [{ role: 'user', parts: [{ text: 'Ciao' }] }] },
    }, r2);
    expect(r2.statusCode).toBe(403);

    const staff = createAiHandler({
      geminiApiKey: 'fake',
      env: {},
      fetchImpl: makeStaffFetch({ emailVerified: true, role: 'staff' }),
    });
    const rBadJson = makeRes();
    await staff({
      method: 'POST',
      headers: { authorization: 'Bearer valid' },
      body: '{invalid-json',
    }, rBadJson);
    expect(rBadJson.statusCode).toBe(400);
    expect(rBadJson.body.error).toBe('INVALID_JSON');
  });

  it('nessun token CNGEI hardcoded nei file sorgente tracciati', () => {
    const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter((f) => f && !f.startsWith('dist/') && /\.(js|mjs|cjs|ts|json|html|md|sh)$/i.test(f));

    // Pattern generico: nessuna assegnazione letterale lunga a token CNGEI nel codice tracciato
    const literalTokenRe = /(?:CNGEI_API_TOKEN|cngeiToken)\s*(?:\|\||=|:)\s*['"][A-Za-z0-9_\-]{24,}['"]/;
    const offenders = [];
    for (const rel of tracked) {
      const full = path.join(ROOT, rel);
      if (!fs.existsSync(full)) continue;
      const content = fs.readFileSync(full, 'utf8');
      if (literalTokenRe.test(content)) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('vercel.json deploya dist/ con HSTS/CSP hardening ed esiste .vercelignore', () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
    expect(vercel.outputDirectory).toBe('dist');
    expect(vercel.buildCommand).toBe('npm run build');
    const globalHeaders = vercel.headers.find((h) => h.source === '/(.*)')?.headers || [];
    const csp = globalHeaders.find((h) => h.key === 'Content-Security-Policy')?.value || '';
    const hsts = globalHeaders.find((h) => h.key === 'Strict-Transport-Security')?.value || '';
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(hsts).toContain('max-age=');
    expect(fs.existsSync(path.join(ROOT, '.vercelignore'))).toBe(true);
  });

  it('STAFF_EMAILS evita chiamate Firestore e 429 restituisce 503 esplicito', async () => {
    const sec = require(path.join(ROOT, 'api/_security.js'));
    sec.clearStaffRoleCache();

    const calledUrls = [];
    const authOnlyFetch = async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes('accounts:lookup')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            users: [{ localId: 'u-quota-1', email: 'Staff@Test.it', emailVerified: true, providerUserInfo: [{ providerId: 'password' }] }]
          })
        };
      }
      throw new Error(`Unexpected Firestore call: ${url}`);
    };

    const allowed = await sec.verifyStaffFromRequest(
      { headers: { authorization: 'Bearer tok' } },
      { env: { STAFF_EMAILS: 'other@test.it, staff@test.it' }, fetchImpl: authOnlyFetch, requireEmailVerified: true }
    );
    expect(allowed.ok).toBe(true);
    expect(allowed.user.ruolo).toBe('staff');
    expect(calledUrls.every((u) => !u.includes('firestore.googleapis.com'))).toBe(true);

    const quotaFetch = async (url) => {
      if (String(url).includes('accounts:lookup')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            users: [{ localId: 'u-quota-2', email: 'capo@test.it', emailVerified: true, providerUserInfo: [{ providerId: 'password' }] }]
          })
        };
      }
      return { ok: false, status: 429, json: async () => ({ error: 'RESOURCE_EXHAUSTED' }) };
    };

    const quotaRes = await sec.verifyStaffFromRequest(
      { headers: { authorization: 'Bearer tok' } },
      { env: {}, fetchImpl: quotaFetch }
    );
    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.status).toBe(503);
    expect(quotaRes.error).toBe('FIRESTORE_QUOTA_EXCEEDED');
  });
});
