// api/ricetta-import.js - Vercel Serverless Function (protetta da auth staff + protezioni SSRF)
// Importa ricette da URL HTTPS pubblici (schema.org/Recipe JSON-LD) e cerca alimenti su Open Food Facts

const dns = require('dns');
const https = require('https');
const net = require('net');
const { URL } = require('url');
const { applyCors, verifyStaffFromRequest, isPrivateOrReservedIp } = require('./_security');

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const REQUEST_TIMEOUT_MS = 10000;

function stripHtmlTags(str, maxLen = 400) {
  return String(str || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

async function resolveAndValidateHttpsUrl(targetUrl, lookupFn = dns.promises.lookup) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch (_) {
    throw new Error('URL non valido');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Solo URL HTTPS sono consentiti');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Porta non consentita');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenziali in URL non consentite');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) {
    throw new Error('Hostname non valido');
  }

  let addresses = [];
  if (net.isIP(hostname)) {
    addresses = [{ address: hostname, family: net.isIP(hostname) }];
  } else {
    addresses = await lookupFn(hostname, { all: true, verbatim: true });
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error('Impossibile risolvere l\'host');
  }

  for (const entry of addresses) {
    if (!entry?.address || isPrivateOrReservedIp(entry.address)) {
      throw new Error('Indirizzo di destinazione non consentito');
    }
  }

  return { parsed, pinnedAddress: addresses[0] };
}

/**
 * Effettua una richiesta GET HTTPS verso host pubblici validati (anti-SSRF, anti-DNS-rebinding, max redirect 3, cap 2MB).
 */
async function fetchUrl(targetUrl, maxRedirects = MAX_REDIRECTS, deps = {}) {
  if (maxRedirects < 0) {
    throw new Error('Troppi redirect');
  }

  const lookupFn = deps.lookupFn || dns.promises.lookup;
  const requestImpl = deps.requestImpl || https.request;
  const { parsed, pinnedAddress } = await resolveAndValidateHttpsUrl(targetUrl, lookupFn);

  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const succeed = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = requestImpl(
      {
        hostname: parsed.hostname,
        port: 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          'User-Agent': 'MaoriApp-RecipeImport/1.1',
          'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          'Accept-Language': 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7'
        },
        lookup: (_hostname, _opts, cb) => {
          cb(null, pinnedAddress.address, pinnedAddress.family || net.isIP(pinnedAddress.address) || 4);
        }
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          let redirectUrl;
          try {
            redirectUrl = new URL(res.headers.location, parsed).toString();
          } catch (_) {
            return fail(new Error('Redirect non valido'));
          }
          fetchUrl(redirectUrl, maxRedirects - 1, deps).then(succeed, fail);
          return;
        }

        if (res.statusCode !== 200) {
          res.resume();
          return fail(new Error(`Status HTTP non valido: ${res.statusCode}`));
        }

        const chunks = [];
        let totalBytes = 0;

        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            req.destroy();
            res.destroy();
            fail(new Error('Risposta troppo grande'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (!settled) {
            succeed(Buffer.concat(chunks).toString('utf8'));
          }
        });

        res.on('error', fail);
      }
    );

    req.on('timeout', () => {
      req.destroy();
      fail(new Error('Timeout durante il recupero della risorsa'));
    });

    req.on('error', fail);
    req.end();
  });
}

function findRecipeInJsonLd(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findRecipeInJsonLd(item);
      if (found) return found;
    }
    return null;
  }

  const type = obj['@type'];
  if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) {
    return obj;
  }

  if (obj['@graph'] && Array.isArray(obj['@graph'])) {
    for (const item of obj['@graph']) {
      const found = findRecipeInJsonLd(item);
      if (found) return found;
    }
  }

  for (const key of Object.keys(obj)) {
    if (typeof obj[key] === 'object') {
      const found = findRecipeInJsonLd(obj[key]);
      if (found) return found;
    }
  }
  return null;
}

function parseRecipeFromHtml(html, sourceUrl) {
  const jsonLdRegex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  let recipeObj = null;

  while ((match = jsonLdRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      const found = findRecipeInJsonLd(parsed);
      if (found) {
        recipeObj = found;
        break;
      }
    } catch (_) {
      // Script JSON-LD non valido, continua la scansione
    }
  }

  if (recipeObj) {
    const nome = stripHtmlTags(recipeObj.name, 200);
    const descrizione = stripHtmlTags(recipeObj.description, 1000);

    let porzioni = 4;
    if (recipeObj.recipeYield) {
      const y = Array.isArray(recipeObj.recipeYield) ? recipeObj.recipeYield[0] : recipeObj.recipeYield;
      const parsedY = parseInt(String(y).match(/\d+/)?.[0] || '4', 10);
      if (parsedY > 0) porzioni = parsedY;
    }

    const rawIngredients = recipeObj.recipeIngredient || recipeObj.ingredients || [];
    const ingredienti = (Array.isArray(rawIngredients) ? rawIngredients : [rawIngredients])
      .map((ing) => stripHtmlTags(ing, 240))
      .filter(Boolean)
      .slice(0, 100);

    let passaggi = [];
    const instructions = recipeObj.recipeInstructions;
    if (Array.isArray(instructions)) {
      instructions.forEach((inst) => {
        if (typeof inst === 'string') passaggi.push(stripHtmlTags(inst, 1000));
        else if (inst && inst.text) passaggi.push(stripHtmlTags(inst.text, 1000));
      });
    } else if (typeof instructions === 'string') {
      passaggi = instructions.split(/\r?\n/).map((s) => stripHtmlTags(s, 1000)).filter(Boolean);
    }

    const nut = recipeObj.nutrition || {};
    const calories = parseFloat(String(nut.calories || '').replace(/[^\d.]/g, '')) || 0;
    const protein = parseFloat(String(nut.proteinContent || '').replace(/[^\d.]/g, '')) || 0;
    const carbs = parseFloat(String(nut.carbohydrateContent || '').replace(/[^\d.]/g, '')) || 0;
    const fat = parseFloat(String(nut.fatContent || '').replace(/[^\d.]/g, '')) || 0;

    return {
      success: true,
      tipo: 'json-ld',
      ricetta: {
        nome: nome || 'Ricetta importata',
        descrizione,
        porzioniBase: porzioni,
        tempoPreparazione: parseInt(String(recipeObj.prepTime || '').match(/\d+/)?.[0] || '15', 10),
        tempoCottura: parseInt(String(recipeObj.cookTime || '').match(/\d+/)?.[0] || '20', 10),
        fonte: { tipo: 'url', url: sourceUrl },
        ingredientiRaw: ingredienti,
        passaggi: passaggi.slice(0, 50),
        nutrizioneRaw: {
          kcal: calories,
          proteine: protein,
          carboidrati: carbs,
          grassi: fat
        }
      }
    };
  }

  const titleMatch = html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']*)["']/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch = html.match(/<meta\s+property=["']og:description["']\s+content=["']([^"']*)["']/i);

  return {
    success: true,
    tipo: 'fallback',
    ricetta: {
      nome: stripHtmlTags(titleMatch ? titleMatch[1] : 'Ricetta importata', 200) || 'Ricetta importata',
      descrizione: stripHtmlTags(descMatch ? descMatch[1] : '', 600),
      porzioniBase: 4,
      tempoPreparazione: 15,
      tempoCottura: 25,
      fonte: { tipo: 'url', url: sourceUrl },
      ingredientiRaw: [],
      passaggi: []
    }
  };
}

function createHandler(deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const env = deps.env || process.env;
  const fetchUrlFn = deps.fetchUrl || fetchUrl;

  return async function handler(req, res) {
    applyCors(req, res, {
      methods: 'GET,OPTIONS,POST',
      allowHeaders: 'Content-Type, Authorization',
      env
    });
    res.setHeader('Cache-Control', 'no-store');

    const method = String(req?.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.status(200).end();
      return;
    }
    if (method !== 'GET' && method !== 'POST') {
      res.status(405).json({ success: false, error: 'METHOD_NOT_ALLOWED', message: 'Metodo non consentito.' });
      return;
    }

    const authResult = await verifyStaffFromRequest(req, { fetchImpl, env });
    if (!authResult.ok) {
      res.status(authResult.status).json({
        success: false,
        error: authResult.error,
        message: authResult.message
      });
      return;
    }

    const targetUrl = req.query?.url || req.body?.url;
    const foodSearch = req.query?.foodSearch || req.body?.foodSearch;

    if (foodSearch) {
      const q = String(foodSearch).trim().slice(0, 100);
      if (!q) {
        res.status(400).json({ success: false, error: 'INVALID_QUERY', message: 'Query di ricerca vuota.' });
        return;
      }
      try {
        const offUrl = `https://it.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=8`;
        const jsonText = await fetchUrlFn(offUrl, MAX_REDIRECTS, deps);
        const data = JSON.parse(jsonText);
        const products = (data.products || []).slice(0, 8).map((p) => {
          const nut = p.nutriments || {};
          return {
            id: 'off_' + (p.code || Math.random().toString(36).slice(2, 8)),
            nome: p.product_name_it || p.product_name || q,
            marchio: p.brands || '',
            categoria: p.categories_hierarchy?.[0]?.replace(/^.*?:/, '') || 'Generale',
            allergeni: (p.allergens_tags || []).map((a) => a.replace(/^.*?:/, '')),
            nutrizione100g: {
              kcal: Math.round(Number(nut['energy-kcal_100g'] || nut['energy-kcal'] || 0)),
              proteine: Math.round((Number(nut.proteins_100g || 0)) * 10) / 10,
              carboidrati: Math.round((Number(nut.carbohydrates_100g || 0)) * 10) / 10,
              zuccheri: Math.round((Number(nut.sugars_100g || 0)) * 10) / 10,
              grassi: Math.round((Number(nut.fat_100g || 0)) * 10) / 10,
              saturi: Math.round((Number(nut['saturated-fat_100g'] || 0)) * 10) / 10,
              fibre: Math.round((Number(nut.fiber_100g || 0)) * 10) / 10,
              sale: Math.round((Number(nut.salt_100g || 0)) * 100) / 100
            },
            fonte: 'openfoodfacts',
            codiceABarre: p.code || null
          };
        });

        res.status(200).json({ success: true, count: products.length, alimenti: products });
        return;
      } catch (err) {
        console.error('[ricetta-import] OFF search error:', err.message);
        res.status(502).json({ success: false, error: 'OFF_SEARCH_FAILED', message: 'Ricerca alimenti non disponibile al momento.' });
        return;
      }
    }

    if (!targetUrl || typeof targetUrl !== 'string') {
      res.status(400).json({ success: false, error: 'PARAM_REQUIRED', message: 'Fornire url o foodSearch.' });
      return;
    }

    const trimmedUrl = targetUrl.trim();
    try {
      await resolveAndValidateHttpsUrl(trimmedUrl, deps.lookupFn || dns.promises.lookup);
    } catch (_) {
      res.status(400).json({ success: false, error: 'INVALID_URL', message: 'URL non valido o non consentito (solo HTTPS pubblici).' });
      return;
    }

    try {
      const html = await fetchUrlFn(trimmedUrl, MAX_REDIRECTS, deps);
      const result = parseRecipeFromHtml(html, trimmedUrl);
      res.status(200).json(result);
    } catch (err) {
      console.error('[ricetta-import] Fetch error:', err.message);
      res.status(502).json({ success: false, error: 'FETCH_FAILED', message: 'Impossibile recuperare la ricetta dall\'URL indicato.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.parseRecipeFromHtml = parseRecipeFromHtml;
module.exports.resolveAndValidateHttpsUrl = resolveAndValidateHttpsUrl;
module.exports.fetchUrl = fetchUrl;
