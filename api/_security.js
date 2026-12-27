// api/_security.js - Helper condiviso di sicurezza (CORS, Auth Firebase + RBAC staff, validazione URL/IP, CRON_SECRET)
// Il prefisso "_" impedisce a Vercel di esporre questo modulo come endpoint serverless.

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');

const DEFAULT_FIREBASE_WEB_API_KEY = 'AIzaSyAoa8Rrlplr001PitiFrqBkrbEWL3TWrL4';
const DEFAULT_FIREBASE_PROJECT_ID = 'presenziariomaori';
const STAFF_ROLES = ['CR', 'VCR', 'SiSR', 'RiS', 'admin', 'staff'];
const ADMIN_ROLES = ['CR', 'VCR', 'admin'];

const STATIC_ALLOWED_ORIGINS = new Set([
  'https://maoriapp.vercel.app',
  'https://presenziariomaori.firebaseapp.com',
  'https://presenziariomaori.web.app'
]);

const STAFF_ROLE_CACHE_TTL_MS = 5 * 60 * 1000;
const staffRoleCache = new Map();

function parseEmailList(raw) {
  return new Set(
    String(raw || '')
      .split(/[,;\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

function clearStaffRoleCache() {
  staffRoleCache.clear();
}

const VERCEL_PREVIEW_ORIGIN_RE = /^https:\/\/maoriapp(?:-[a-z0-9-]+)?\.vercel\.app$/i;
const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;

function readEnvVar(name, env = process.env) {
  const direct = String(env?.[name] || '').trim();
  if (direct) return direct;
  if (env !== process.env) return '';

  try {
    const candidates = [
      path.resolve(process.cwd(), '.env.local'),
      path.resolve(process.cwd(), '.env'),
      path.resolve(__dirname, '../.env.local'),
      path.resolve(__dirname, '../.env')
    ];
    const re = new RegExp(`^\\s*${name}\\s*=\\s*([^\\r\\n]+)`, 'm');
    for (const envPath of candidates) {
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf8');
        const m = content.match(re);
        if (m && m[1]) {
          const val = m[1].trim().replace(/^['"]|['"]$/g, '');
          if (val) return val;
        }
      }
    }
  } catch (_) {
    // Ignora errori di filesystem readonly su serverless
  }
  return '';
}

function isAllowedOrigin(origin, env = process.env) {
  if (!origin || typeof origin !== 'string') return false;
  const trimmed = origin.trim();
  if (STATIC_ALLOWED_ORIGINS.has(trimmed)) return true;
  if (VERCEL_PREVIEW_ORIGIN_RE.test(trimmed)) return true;
  if (LOCAL_DEV_ORIGIN_RE.test(trimmed)) return true;

  const vercelUrl = String(env?.VERCEL_URL || '').trim();
  if (vercelUrl && trimmed === `https://${vercelUrl}`) return true;

  const extra = String(env?.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (extra.includes(trimmed)) return true;

  return false;
}

function applyCors(req, res, { methods = 'GET,POST,OPTIONS', allowHeaders = 'Content-Type, Authorization', env = process.env } = {}) {
  const origin = req?.headers?.origin || req?.headers?.Origin || '';
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', allowHeaders);
  if (origin && isAllowedOrigin(origin, env)) {
    res.setHeader('Access-Control-Allow-Origin', origin.trim());
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
}

function extractBearerToken(req) {
  const raw = String(req?.headers?.authorization || req?.headers?.Authorization || '');
  if (!raw.startsWith('Bearer ')) return '';
  return raw.slice(7).trim();
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hasValidCronSecret(req, env = process.env) {
  const secret = String(env?.CRON_SECRET || '').trim();
  if (!secret) return false;
  const headers = req?.headers || {};
  const auth = String(headers.authorization || headers.Authorization || '').trim();
  const cronHeader = String(headers['x-cron-secret'] || headers['X-Cron-Secret'] || '').trim();
  const expectedBearer = `Bearer ${secret}`;
  return safeEqual(auth, expectedBearer) || safeEqual(cronHeader, secret);
}

async function verifyStaffFromRequest(req, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    env = process.env,
    requireEmailVerified = false,
    allowedRoles = STAFF_ROLES
  } = options;

  const idToken = extractBearerToken(req);
  if (!idToken) {
    return {
      ok: false,
      status: 401,
      error: 'UNAUTHORIZED',
      message: 'Sessione Firebase mancante o scaduta. Effettua nuovamente il login.'
    };
  }

  const apiKey = readEnvVar('FIREBASE_WEB_API_KEY', env) || DEFAULT_FIREBASE_WEB_API_KEY;
  const projectId = readEnvVar('FIREBASE_PROJECT_ID', env) || DEFAULT_FIREBASE_PROJECT_ID;

  let lookupResp;
  try {
    lookupResp = await fetchImpl(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      }
    );
  } catch (_) {
    return {
      ok: false,
      status: 502,
      error: 'AUTH_LOOKUP_FAILED',
      message: 'Impossibile verificare la sessione.'
    };
  }

  if (!lookupResp || !lookupResp.ok) {
    return {
      ok: false,
      status: 401,
      error: 'UNAUTHORIZED',
      message: 'Sessione Firebase non valida o scaduta.'
    };
  }

  const lookupData = await lookupResp.json().catch(() => null);
  const user = lookupData && Array.isArray(lookupData.users) ? lookupData.users[0] : null;
  if (!user || !user.localId || !user.email) {
    return {
      ok: false,
      status: 401,
      error: 'UNAUTHORIZED',
      message: 'Account Firebase non valido.'
    };
  }

  if (Array.isArray(user.providerUserInfo)) {
    const nonAnon = user.providerUserInfo.some((p) => p && p.providerId && p.providerId !== 'anonymous');
    if (!nonAnon) {
      return {
        ok: false,
        status: 403,
        error: 'FORBIDDEN',
        message: 'Accesso non consentito agli utenti anonimi.'
      };
    }
  }

  if (requireEmailVerified && user.emailVerified !== true) {
    return {
      ok: false,
      status: 403,
      error: 'EMAIL_NOT_VERIFIED',
      message: 'Verifica la tua email prima di utilizzare questa funzione.'
    };
  }

  let ruolo = '';
  let claimRole = '';
  if (user.customAttributes) {
    try {
      const attrs = typeof user.customAttributes === 'string'
        ? JSON.parse(user.customAttributes)
        : user.customAttributes;
      claimRole = String(attrs?.role || '');
    } catch (_) {
      claimRole = '';
    }
  }

  const userEmail = String(user.email || '').trim().toLowerCase();
  const adminEmails = parseEmailList(readEnvVar('ADMIN_EMAILS', env));
  const staffEmails = parseEmailList(readEnvVar('STAFF_EMAILS', env));

  const requireAdminOnly = allowedRoles.every((r) => ADMIN_ROLES.includes(r));
  if (claimRole === 'admin' || (!requireAdminOnly && claimRole === 'staff')) {
    ruolo = claimRole;
  } else if (adminEmails.has(userEmail)) {
    ruolo = 'admin';
  } else if (!requireAdminOnly && staffEmails.has(userEmail)) {
    ruolo = 'staff';
  } else {
    const cached = staffRoleCache.get(user.localId);
    if (cached && cached.expiresAt > Date.now()) {
      ruolo = cached.ruolo;
    } else {
      let staffResp;
      try {
        const staffUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/staff/${encodeURIComponent(user.localId)}`;
        staffResp = await fetchImpl(staffUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${idToken}` }
        });
      } catch (_) {
        return {
          ok: false,
          status: 502,
          error: 'RBAC_CHECK_FAILED',
          message: 'Impossibile verificare i permessi staff.'
        };
      }

      if (!staffResp || !staffResp.ok) {
        if (staffResp && staffResp.status === 429) {
          return {
            ok: false,
            status: 503,
            error: 'FIRESTORE_QUOTA_EXCEEDED',
            message: 'Quota giornaliera Firestore esaurita. Configura STAFF_EMAILS su Vercel o un custom claim Firebase Auth.'
          };
        }
        return {
          ok: false,
          status: 403,
          error: 'FORBIDDEN',
          message: 'Accesso riservato allo staff autorizzato.'
        };
      }

      const staffDoc = await staffResp.json().catch(() => null);
      ruolo = String(staffDoc?.fields?.ruolo?.stringValue || staffDoc?.fields?.role?.stringValue || '');
      if (ruolo) {
        staffRoleCache.set(user.localId, { ruolo, expiresAt: Date.now() + STAFF_ROLE_CACHE_TTL_MS });
      }
    }
  }

  if (!allowedRoles.includes(ruolo)) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'Permessi insufficienti per questa operazione.'
    };
  }

  return {
    ok: true,
    user: {
      uid: user.localId,
      email: user.email,
      displayName: user.displayName || '',
      emailVerified: Boolean(user.emailVerified),
      ruolo
    }
  };
}

function isSafeRelativeUrl(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  if (trimmed.includes('\\') || /[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed, 'https://maoriapp.vercel.app');
    return parsed.origin === 'https://maoriapp.vercel.app';
  } catch (_) {
    return false;
  }
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function isInCidr4(ipInt, baseIp, prefixLen) {
  const baseInt = ipv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : ((0xffffffff << (32 - prefixLen)) >>> 0);
  return (ipInt & mask) === (baseInt & mask);
}

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    return (
      isInCidr4(n, '0.0.0.0', 8) ||
      isInCidr4(n, '10.0.0.0', 8) ||
      isInCidr4(n, '100.64.0.0', 10) ||
      isInCidr4(n, '127.0.0.0', 8) ||
      isInCidr4(n, '169.254.0.0', 16) ||
      isInCidr4(n, '172.16.0.0', 12) ||
      isInCidr4(n, '192.0.0.0', 24) ||
      isInCidr4(n, '192.0.2.0', 24) ||
      isInCidr4(n, '192.168.0.0', 16) ||
      isInCidr4(n, '198.18.0.0', 15) ||
      isInCidr4(n, '198.51.100.0', 24) ||
      isInCidr4(n, '203.0.113.0', 24) ||
      isInCidr4(n, '224.0.0.0', 4) ||
      isInCidr4(n, '240.0.0.0', 4)
    );
  }
  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mapped) return isPrivateOrReservedIp(mapped[1]);
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7
    if (/^fe[89ab]/.test(ip)) return true; // fe80::/10
    if (ip.startsWith('ff')) return true; // multicast
    if (ip.startsWith('2001:db8:') || ip.startsWith('2001:0db8:')) return true;
    if (ip.startsWith('64:ff9b:')) return true;
    if (ip.startsWith('::ffff:')) return true;
    return false;
  }
  return true;
}

module.exports = {
  DEFAULT_FIREBASE_WEB_API_KEY,
  DEFAULT_FIREBASE_PROJECT_ID,
  STAFF_ROLES,
  ADMIN_ROLES,
  readEnvVar,
  isAllowedOrigin,
  applyCors,
  extractBearerToken,
  hasValidCronSecret,
  verifyStaffFromRequest,
  clearStaffRoleCache,
  parseEmailList,
  isSafeRelativeUrl,
  isPrivateOrReservedIp
};
