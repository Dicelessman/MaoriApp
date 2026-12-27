// api/cngei.js - Vercel Serverless Function Proxy (protetto con Firebase Auth + RBAC staff + allowlist rotte)
// Inoltra solo le rotte consentite verso https://api.cngei.it iniettando CNGEI_API_TOKEN lato server.

const https = require('https');
const { applyCors, readEnvVar, verifyStaffFromRequest } = require('./_security');

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH']);
const ALLOWED_ROUTES = {
  GET: [
    /^\/persona\/me$/,
    /^\/gruppo$/,
    /^\/persona$/,
    /^\/persona\/[A-Za-z0-9_-]{1,128}$/,
    /^\/persona\/[A-Za-z0-9_-]{1,128}\/medical$/,
    /^\/meetings$/,
    /^\/progressioni\/types$/,
    /^\/evento$/
  ],
  POST: [
    /^\/meetings$/,
    /^\/progressioni$/
  ],
  PATCH: [
    /^\/meetings\/[A-Za-z0-9_-]{1,128}\/attendance$/
  ]
};

const UPSTREAM_TIMEOUT_MS = 15000;

function normalizeSubPath(req) {
  let subPath = '';
  if (req.query && req.query.path) {
    subPath = Array.isArray(req.query.path) ? req.query.path.join('/') : String(req.query.path);
  } else {
    const url = String(req.url || '');
    const cleanUrl = url.split('?')[0];
    subPath = cleanUrl.replace(/^\/api\/cngei\/?/, '');
  }

  subPath = subPath.trim();
  if (!subPath.startsWith('/')) subPath = '/' + subPath;
  subPath = subPath.replace(/\/+$/, '') || '/';

  // Blocca traversal, backslash, doppi slash, caratteri di controllo e encoding sospetto
  if (
    subPath.includes('..') ||
    subPath.includes('\\') ||
    subPath.includes('//') ||
    /[\u0000-\u001f\u007f]/.test(subPath) ||
    /%2e|%2f|%5c|%00/i.test(subPath)
  ) {
    return null;
  }
  return subPath;
}

function isRouteAllowed(method, subPath) {
  const patterns = ALLOWED_ROUTES[method];
  if (!patterns || !subPath) return false;
  return patterns.some((re) => re.test(subPath));
}

function createHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const env = deps.env || process.env;
  const requestImpl = deps.requestImpl || https.request;

  return async function handler(req, res) {
    applyCors(req, res, {
      methods: 'GET,POST,PATCH,OPTIONS',
      allowHeaders: 'Content-Type, Accept, Authorization',
      env
    });
    res.setHeader('Cache-Control', 'no-store');

    const method = String(req?.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.status(200).end();
      return;
    }

    if (!ALLOWED_METHODS.has(method)) {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: 'Metodo HTTP non consentito.' });
      return;
    }

    const authResult = await verifyStaffFromRequest(req, { fetchImpl, env });
    if (!authResult.ok) {
      res.status(authResult.status).json({
        error: authResult.error,
        message: authResult.message
      });
      return;
    }

    const token = deps.cngeiToken !== undefined
      ? String(deps.cngeiToken || '').trim()
      : readEnvVar('CNGEI_API_TOKEN', env);
    if (!token) {
      res.status(500).json({
        error: 'CNGEI_API_TOKEN_MISSING',
        message: 'Il token CNGEI non è stato configurato nelle variabili d\'ambiente del server.'
      });
      return;
    }

    const subPath = normalizeSubPath(req);
    if (!subPath || !isRouteAllowed(method, subPath)) {
      res.status(403).json({
        error: 'ROUTE_NOT_ALLOWED',
        message: 'Endpoint CNGEI non consentito.'
      });
      return;
    }

    try {
      const queryParams = new URLSearchParams();
      if (req.query) {
        for (const [key, value] of Object.entries(req.query)) {
          if (key === 'path') continue;
          if (Array.isArray(value)) {
            value.forEach((v) => queryParams.append(key, String(v)));
          } else if (value !== undefined && value !== null) {
            queryParams.append(key, String(value));
          }
        }
      }
      const queryString = queryParams.toString();
      const targetPath = subPath + (queryString ? `?${queryString}` : '');

      const headers = {
        'X-Api-Token': token,
        'Accept': req.headers?.accept || 'application/json',
        'User-Agent': 'MaoriApp-CNGEI-Proxy/1.1'
      };
      if (req.headers?.['content-type'] && (method === 'POST' || method === 'PATCH')) {
        headers['Content-Type'] = req.headers['content-type'];
      }

      const proxyReq = requestImpl(
        {
          hostname: 'api.cngei.it',
          port: 443,
          path: targetPath,
          method,
          headers,
          timeout: UPSTREAM_TIMEOUT_MS
        },
        (proxyRes) => {
          res.status(proxyRes.statusCode || 200);
          res.setHeader('Cache-Control', 'no-store');
          if (proxyRes.headers?.['content-type']) {
            res.setHeader('Content-Type', proxyRes.headers['content-type']);
          }
          const chunks = [];
          proxyRes.on('data', (chunk) => chunks.push(chunk));
          proxyRes.on('end', () => {
            res.end(Buffer.concat(chunks));
          });
        }
      );

      proxyReq.on('timeout', () => {
        proxyReq.destroy(new Error('Upstream timeout'));
      });

      proxyReq.on('error', (err) => {
        console.error('[CNGEI Proxy Error]:', err.message);
        if (!res.headersSent) {
          res.status(502).json({
            error: 'BAD_GATEWAY',
            message: 'Errore di comunicazione con il portale CNGEI.'
          });
        }
      });

      if ((method === 'POST' || method === 'PATCH') && req.body !== undefined && req.body !== null) {
        if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
          proxyReq.write(req.body);
        } else {
          proxyReq.write(JSON.stringify(req.body));
        }
      }

      proxyReq.end();
    } catch (error) {
      console.error('[CNGEI Proxy Exception]:', error.message);
      if (!res.headersSent) {
        res.status(500).json({
          error: 'PROXY_INTERNAL_ERROR',
          message: 'Errore interno nel proxy CNGEI.'
        });
      }
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.normalizeSubPath = normalizeSubPath;
module.exports.isRouteAllowed = isRouteAllowed;
