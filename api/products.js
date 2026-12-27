/* 봉걸이 청송사과 — 상품·판매 설정 서버 저장 API (Vercel 서버리스 함수)
 *   GET  /api/products   저장된 설정 조회 (없으면 config: null)
 *   POST /api/products   { auth: <비밀번호 sha256 해시>, config: {...} } → 해시 검증 후 저장
 * 저장소: Vercel KV(Upstash Redis REST) — 프로젝트 환경변수 KV_REST_API_URL / KV_REST_API_TOKEN
 * 키: bonggeori:config:v1
 */
'use strict';

const crypto = require('node:crypto');

const PASS_HASH = 'f8638b979b2f4f793ddb6dbd197e0ee25a7a6ea32b0ae22f5e3c5d119d839e75';
const KEY = 'bonggeori:config:v1';
const TIMEOUT_MS = 8000;
const VARIETY_KEYS = ['honey', 'gold', 'busa'];
const STATUS = ['in_stock', 'out_of_stock', 'hidden'];

function storeConfig() {
  const url = String(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = String(process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

function json(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function redis(cfg, cmd) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(cfg.url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
      signal: ctrl.signal
    });
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch (e) { j = null; }
    if (!r.ok || !j || j.error) throw new Error('redis_http_' + r.status);
    return j.result;
  } finally {
    clearTimeout(timer);
  }
}

function readBody(req) {
  if (req.body != null) {
    if (typeof req.body === 'object') return Promise.resolve(req.body);
    try { return Promise.resolve(JSON.parse(String(req.body))); } catch (e) { return Promise.resolve(null); }
  }
  return new Promise((resolve) => {
    let raw = '';
    let tooBig = false;
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 300000) { tooBig = true; try { req.destroy(); } catch (e) {} }
    });
    req.on('end', () => {
      if (tooBig) return resolve(null);
      try { resolve(raw ? JSON.parse(raw) : null); } catch (e) { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : (v == null ? '' : String(v).slice(0, max)));
const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0; };
const int = (v, max) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), max) : 0; };

function cleanImage(v) {
  const s = str(v, 120);
  return /^images\/real\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/.test(s) ? s : 'images/real/orchard_red.jpg';
}

function cleanKakao(v) {
  const s = str(v, 300).trim();
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : '';
}

function cleanConfig(input) {
  if (!input || typeof input !== 'object') return null;
  const list = Array.isArray(input.products) ? input.products.slice(0, 60) : [];
  const seen = {};
  const products = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const id = str(raw.id, 40).replace(/[^A-Za-z0-9_-]/g, '') || ('apple-' + (products.length + 1));
    if (seen[id]) continue;
    seen[id] = true;
    const vkey = VARIETY_KEYS.includes(raw.variety_key) ? raw.variety_key : 'honey';
    products.push({
      id,
      sku: str(raw.sku, 40) || id,
      slug: str(raw.slug, 60).replace(/[^a-z0-9-]/gi, '') || id,
      name: str(raw.name, 80),
      variety_key: vkey,
      variety: str(raw.variety, 40),
      weight_kg: num(raw.weight_kg, 1000),
      weight_label: str(raw.weight_label, 20),
      grade: str(raw.grade, 40),
      price_krw: int(raw.price_krw, 1000000000),
      availability: STATUS.includes(raw.availability) ? raw.availability : 'in_stock',
      badge: str(raw.badge, 20),
      summary: str(raw.summary, 300),
      description: str(raw.description, 1500),
      image: cleanImage(raw.image),
      image_alt: str(raw.image_alt, 120)
    });
  }
  const ship = (input.shipping && typeof input.shipping === 'object') ? input.shipping : {};
  const biz = (input.business && typeof input.business === 'object') ? input.business : {};
  const kakao = (input.kakao && typeof input.kakao === 'object') ? input.kakao : {};
  const phone = str(biz.phone, 20).trim();
  return {
    v: 1,
    updatedAt: new Date().toISOString(),
    products,
    shipping: {
      fee_krw: int(ship.fee_krw, 10000000),
      free_threshold_krw: int(ship.free_threshold_krw, 100000000)
    },
    business: {
      phone,
      phone_tel: phone.replace(/[^0-9+]/g, '')
    },
    kakao: { url: cleanKakao(kakao.url) },
    draft_notice: str(input.draft_notice, 500)
  };
}

module.exports = async (req, res) => {
  const method = String((req && req.method) || 'GET').toUpperCase();
  const cfg = storeConfig();
  if (!cfg) return json(res, 503, { ok: false, shared: false, error: 'store_not_configured' });

  try {
    if (method === 'GET' || method === 'HEAD') {
      const raw = await redis(cfg, ['GET', KEY]);
      let saved = null;
      if (typeof raw === 'string' && raw) {
        try { saved = JSON.parse(raw); } catch (e) { saved = null; }
      }
      return json(res, 200, {
        ok: true,
        shared: true,
        config: saved && typeof saved === 'object' ? saved : null,
        updatedAt: saved && saved.updatedAt ? saved.updatedAt : null
      });
    }

    if (method === 'POST') {
      const body = await readBody(req);
      if (!body || typeof body !== 'object') return json(res, 400, { ok: false, error: 'bad_body' });
      const auth = str(body.auth, 200).trim().toLowerCase();
      if (auth !== PASS_HASH) return json(res, 401, { ok: false, error: 'unauthorized' });
      const cleaned = cleanConfig(body.config);
      if (!cleaned) return json(res, 400, { ok: false, error: 'bad_config' });
      await redis(cfg, ['SET', KEY, JSON.stringify(cleaned)]);
      return json(res, 200, { ok: true, shared: true, updatedAt: cleaned.updatedAt });
    }

    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { ok: false, error: 'method_not_allowed' });
  } catch (e) {
    return json(res, 502, { ok: false, shared: false, error: 'store_error' });
  }
};
