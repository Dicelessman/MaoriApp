import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createHandler } = require('../api/ai-chat.js');

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(obj) { this.body = obj; return this; },
    end() { return this; },
  };
  return res;
}

describe('API /api/ai-chat', () => {
  it('rifiuta con 401 se manca il Bearer token Firebase', async () => {
    const handler = createHandler({ geminiApiKey: 'fake-key' });
    const req = { method: 'POST', headers: {}, body: { contents: [{ role: 'user', parts: [{ text: 'Ciao' }] }] } };
    const res = makeRes();

    await handler(req, res);
    expect(res.statusCode).toBe(401);
    expect(res.body.error).toBe('UNAUTHORIZED');
  });

  it('restituisce tool_calls quando Gemini richiede dati locali', async () => {
    const mockFetch = vi.fn(async (url) => {
      if (url.includes('identitytoolkit.googleapis.com')) {
        return {
          ok: true,
          json: async () => ({
            users: [{
              localId: 'u1',
              email: 'cr@maori.it',
              emailVerified: true,
              customAttributes: JSON.stringify({ role: 'staff' })
            }]
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'query_gara_standings', args: {} } }],
            },
          }],
        }),
      };
    });

    const handler = createHandler({ geminiApiKey: 'fake-key', fetchImpl: mockFetch });
    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer valid-token' },
      body: { contents: [{ role: 'user', parts: [{ text: 'Mostrami la classifica' }] }] },
    };
    const res = makeRes();

    await handler(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.status).toBe('tool_calls');
    expect(res.body.toolCalls[0].name).toBe('query_gara_standings');
  });
});
