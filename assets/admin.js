/* 봉걸이 청송사과 — 관리자 스크립트 (로그인 · 상품/설정 편집 · 서버 저장)
 *   비밀번호: 입력값을 SHA-256 해시로 비교 (서버 /api/products 도 같은 해시로 검증)
 *   저장: 서버(Vercel KV) 성공 → 모든 방문자 반영 / 서버 연결 안 되면 이 브라우저(localStorage)에만 저장
 */
(function () {
  'use strict';

  var PASS_HASH = 'f8638b979b2f4f793ddb6dbd197e0ee25a7a6ea32b0ae22f5e3c5d119d839e75';
  var SESSION_KEY = 'bonggeori_admin_auth';
  var STORAGE_KEY = 'bonggeori_config_v1';
  var DEFAULT = window.BG_DEFAULT_CONFIG || {};
  var BASE = window.BG_BASE_SITE_CONFIG || {};
  var PHOTOS = arr(DEFAULT.photos);
  var VARIETIES = arr(DEFAULT.varieties);
  var STATUS_LABELS = { in_stock: '판매중', out_of_stock: '품절', hidden: '숨김' };

  var state = null;
  var authHash = '';
  var serverShared = false;
  var serverUpdatedAt = null;

  // ---------- 유틸 ----------
  function arr(list) { return Array.prototype.slice.call(list || []); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return arr((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function won(n) {
    var x = Math.round(Number(n) || 0);
    var s = String(Math.abs(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (x < 0 ? '-' : '') + s + '원';
  }
  function digits(s) { return String(s == null ? '' : s).replace(/[^0-9+]/g, ''); }
  function toInt(v) {
    var n = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''));
    return isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  function showToast(msg) {
    var toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('on');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { toast.classList.remove('on'); }, 2600);
  }
  function fmtDate(iso) {
    var d = new Date(iso);
    if (!d || isNaN(d.getTime())) return '';
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '.' + p2(d.getMonth() + 1) + '.' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function statusClass(st) { return st === 'out_of_stock' ? 'st-out' : (st === 'hidden' ? 'st-hidden' : 'st-in'); }
  function statusLabel(st) { return STATUS_LABELS[st] || STATUS_LABELS.in_stock; }
  function photoByImage(image) {
    for (var i = 0; i < PHOTOS.length; i++) if (PHOTOS[i].image === image) return PHOTOS[i];
    return PHOTOS[0] || { image: image || 'images/real/orchard_red.jpg', alt: '사과 사진', chip: '' };
  }

  // ---------- 상태 만들기 ----------
  function cloneProduct(p) {
    p = p && typeof p === 'object' ? p : {};
    var vkey = VARIETIES.some(function (v) { return v.key === p.variety_key; }) ? p.variety_key : (VARIETIES[0] ? VARIETIES[0].key : 'honey');
    var vv = VARIETIES.filter(function (v) { return v.key === vkey; })[0];
    var st = (p.availability === 'out_of_stock' || p.availability === 'hidden') ? p.availability : 'in_stock';
    var image = String(p.image || (PHOTOS[0] ? PHOTOS[0].image : 'images/real/orchard_red.jpg'));
    return {
      id: String(p.id || ''),
      sku: String(p.sku || ''),
      slug: String(p.slug || ''),
      name: String(p.name || ''),
      variety_key: vkey,
      variety: String(p.variety || (vv ? vv.name : '')),
      weight_kg: Number(p.weight_kg) || 0,
      weight_label: String(p.weight_label || ''),
      grade: String(p.grade || ''),
      price_krw: toInt(p.price_krw),
      availability: st,
      badge: String(p.badge || ''),
      summary: String(p.summary || ''),
      description: String(p.description || ''),
      image: image,
      image_alt: String(p.image_alt || photoByImage(image).alt || '')
    };
  }

  function stateFromConfig(cfg) {
    cfg = cfg && typeof cfg === 'object' ? cfg : {};
    var d = DEFAULT || {};
    var shipping = cfg.shipping || d.shipping || {};
    var business = cfg.business || d.business || {};
    var list = (Array.isArray(cfg.products) && cfg.products.length) ? cfg.products : arr(d.products);
    var kUrl = (cfg.kakao && cfg.kakao.url != null) ? cfg.kakao.url : ((d.kakao && d.kakao.url) || '');
    return {
      products: list.map(cloneProduct),
      fee_krw: toInt(shipping.fee_krw != null ? shipping.fee_krw : (d.shipping && d.shipping.fee_krw)),
      free_threshold_krw: toInt(shipping.free_threshold_krw != null ? shipping.free_threshold_krw : (d.shipping && d.shipping.free_threshold_krw)),
      phone: String(business.phone != null ? business.phone : ((d.business && d.business.phone) || '')),
      kakao_url: String(kUrl == null ? '' : kUrl),
      draft_notice: String(cfg.draft_notice != null ? cfg.draft_notice : (d.draft_notice || ''))
    };
  }

  function readLocal() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function findProduct(id) {
    for (var i = 0; i < state.products.length; i++) if (state.products[i].id === id) return state.products[i];
    return null;
  }

  // ---------- 로그인 ----------
  function sha256Hex(text) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
        return arr(new Uint8Array(buf)).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      });
    }
    return Promise.reject(new Error('no_subtle'));
  }

  function onLoginSubmit(e) {
    if (e) e.preventDefault();
    var pw = ($('#login-pw').value || '').trim();
    var msg = $('#login-msg');
    if (!pw) { msg.textContent = '비밀번호를 입력해 주세요.'; return; }
    sha256Hex(pw).then(function (h) {
      if (h === PASS_HASH) {
        authHash = h;
        try { sessionStorage.setItem(SESSION_KEY, h); } catch (err) { /* 저장 못 해도 이번엔 진행 */ }
        msg.textContent = '';
        enterEditor();
      } else {
        msg.textContent = '비밀번호가 올바르지 않습니다.';
        $('#login-pw').value = '';
        $('#login-pw').focus();
      }
    }).catch(function () {
      msg.textContent = '이 브라우저에서는 로그인할 수 없습니다. https 주소에서 다시 시도해 주세요.';
    });
  }

  function enterEditor() {
    $('#login-view').hidden = true;
    $('#editor-view').hidden = false;
    $('#adm-bar').hidden = false;
    loadInitialConfig();
  }

  function logout() {
    authHash = '';
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    $('#editor-view').hidden = true;
    $('#adm-bar').hidden = true;
    $('#login-view').hidden = false;
    $('#login-pw').value = '';
    $('#login-msg').textContent = '';
    window.scrollTo(0, 0);
  }

  // ---------- 연결 상태 배너 ----------
  function setBanner(mode) {
    var el = $('#store-banner');
    if (!el) return;
    if (mode === 'loading') {
      el.className = 'adm-banner';
      el.textContent = '저장소 연결 상태 확인 중…';
      return;
    }
    if (serverShared) {
      var t = serverUpdatedAt ? fmtDate(serverUpdatedAt) : '';
      el.className = 'adm-banner ok';
      el.innerHTML = '<b>서버 저장 연결됨</b> — 저장하면 모든 방문자 화면에 바로 반영됩니다.' +
        (t ? '<small>마지막 변경: ' + esc(t) + '</small>' : '');
    } else {
      el.className = 'adm-banner local';
      el.innerHTML = '<b>이 브라우저에만 저장됩니다.</b> 서버 저장소에 연결되지 않았습니다. 다른 기기 방문자까지 반영하려면 ‘설정 내려받기(JSON)’ 파일을 담당자에게 전달해 주세요.';
    }
  }

  function fetchJson(url, opts) {
    return fetch(url, opts).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        return { ok: r.ok, status: r.status, json: j };
      });
    });
  }

  function loadInitialConfig() {
    setBanner('loading');
    fetchJson('/api/products', { cache: 'no-store' })
      .then(function (res) {
        if (res.ok && res.json && res.json.ok && res.json.shared) {
          serverShared = true;
          serverUpdatedAt = res.json.updatedAt || null;
          state = stateFromConfig(res.json.config || readLocal() || DEFAULT);
        } else {
          serverShared = false;
          serverUpdatedAt = null;
          state = stateFromConfig(readLocal() || DEFAULT);
        }
      })
      .catch(function () {
        serverShared = false;
        serverUpdatedAt = null;
        state = stateFromConfig(readLocal() || DEFAULT);
      })
      .then(function () {
        setBanner();
        renderAll();
      });
  }

  // ---------- 렌더 ----------
  function renderAll() {
    renderProducts();
    renderSettings();
  }

  function renderProducts() {
    var wrap = $('#product-list');
    if (!wrap) return;
    wrap.innerHTML = state.products.length
      ? state.products.map(renderCard).join('')
      : '<div class="adm-empty">상품이 없습니다. ‘새 상품 추가’로 상품을 만들어 보세요.</div>';
    var cnt = $('#product-count');
    if (cnt) cnt.textContent = state.products.length + '개';
  }

  function renderCard(p) {
    var optVariety = VARIETIES.map(function (v) {
      return '<option value="' + esc(v.key) + '"' + (v.key === p.variety_key ? ' selected' : '') + '>' + esc(v.name) + '</option>';
    }).join('');
    var statusOpts = ['in_stock', 'out_of_stock', 'hidden'].map(function (k) {
      return '<option value="' + k + '"' + (k === p.availability ? ' selected' : '') + '>' + STATUS_LABELS[k] + '</option>';
    }).join('');
    var imgOpts = PHOTOS.map(function (f) {
      return '<option value="' + esc(f.image) + '"' + (f.image === p.image ? ' selected' : '') + '>' + esc(f.chip || f.alt || f.image) + '</option>';
    }).join('');
    return '<details class="acard" data-id="' + esc(p.id) + '">' +
      '<summary>' +
        '<img class="athumb" data-thumb src="/' + esc(p.image) + '" alt="">' +
        '<span class="asum"><b class="aname">' + esc(p.name || '이름 없는 상품') + '</b>' +
        '<span class="ameta"><span class="aprice-preview">' + won(p.price_krw) + '</span> · <span class="astatus ' + statusClass(p.availability) + '">' + statusLabel(p.availability) + '</span></span></span>' +
        '<span class="acaret" aria-hidden="true">편집</span>' +
      '</summary>' +
      '<div class="afields">' +
        '<label class="af">상품명<input data-f="name" type="text" value="' + esc(p.name) + '" maxlength="80" placeholder="예: 청송 꿀사과 5kg"></label>' +
        '<div class="af-row">' +
          '<label class="af">품종<select data-f="variety_key">' + optVariety + '</select></label>' +
          '<label class="af">판매 상태<select data-f="availability">' + statusOpts + '</select></label>' +
        '</div>' +
        '<div class="af-row af-row-3">' +
          '<label class="af">중량 표시<input data-f="weight_label" type="text" value="' + esc(p.weight_label) + '" maxlength="20" placeholder="예: 5kg"></label>' +
          '<label class="af">중량(kg)<input data-f="weight_kg" type="text" inputmode="decimal" value="' + esc(p.weight_kg) + '" placeholder="예: 5"></label>' +
          '<label class="af">판매금액(원)<input data-f="price_krw" type="text" inputmode="numeric" value="' + esc(p.price_krw) + '" placeholder="예: 34000"><small class="hint" data-price-hint>' + won(p.price_krw) + '</small></label>' +
        '</div>' +
        '<div class="af-row">' +
          '<label class="af">등급<input data-f="grade" type="text" value="' + esc(p.grade) + '" maxlength="40" placeholder="예: 특상"></label>' +
          '<label class="af">배지<input data-f="badge" type="text" value="' + esc(p.badge) + '" maxlength="20" placeholder="예: 대표, 인기"></label>' +
        '</div>' +
        '<label class="af">한 줄 설명<input data-f="summary" type="text" value="' + esc(p.summary) + '" maxlength="200" placeholder="상품 카드·상세에 보이는 짧은 소개"></label>' +
        '<div class="af">' +
          '<span class="af-label">대표 이미지</span>' +
          '<div class="aimg-row">' +
            '<img class="apreview" data-preview src="/' + esc(p.image) + '" alt="대표 이미지 미리보기">' +
            '<select data-f="image">' + imgOpts + '</select>' +
          '</div>' +
        '</div>' +
        '<div class="af-actions">' +
          '<span class="asku">SKU ' + esc(p.sku) + ' · ' + esc(p.slug) + '</span>' +
          '<button type="button" class="btn danger sm" data-del>삭제</button>' +
        '</div>' +
      '</div>' +
    '</details>';
  }

  function renderSettings() {
    $('#set-fee').value = String(state.fee_krw);
    $('#set-threshold').value = String(state.free_threshold_krw);
    $('#set-phone').value = state.phone;
    $('#set-kakao').value = state.kakao_url;
    $('#set-notice').value = state.draft_notice;
    $('#hint-fee').textContent = state.fee_krw === 0 ? '0원 (배송비 무료)' : won(state.fee_krw);
    $('#hint-threshold').textContent = won(state.free_threshold_krw) + ' 이상 무료';
  }

  // ---------- 상품 카드 편집 이벤트 ----------
  function onListInput(e) {
    var t = e.target;
    var card = t && t.closest ? t.closest('.acard') : null;
    if (!card) return;
    var p = findProduct(card.getAttribute('data-id'));
    var f = t.getAttribute && t.getAttribute('data-f');
    if (!p || !f) return;

    if (f === 'price_krw') {
      var only = String(t.value).replace(/[^0-9]/g, '');
      if (t.value !== only) t.value = only;
      p.price_krw = toInt(only);
      var hint = $('[data-price-hint]', card); if (hint) hint.textContent = won(p.price_krw);
      var prev = $('.aprice-preview', card); if (prev) prev.textContent = won(p.price_krw);
      return;
    }
    if (f === 'weight_kg') {
      var w = String(t.value).replace(/[^0-9.]/g, '');
      if (t.value !== w) t.value = w;
      p.weight_kg = Number(w) || 0;
      return;
    }
    p[f] = t.value;
    if (f === 'variety_key') {
      var vv = VARIETIES.filter(function (v) { return v.key === t.value; })[0];
      if (vv) p.variety = vv.name;
    } else if (f === 'name') {
      var an = $('.aname', card);
      if (an) an.textContent = t.value || '이름 없는 상품';
    } else if (f === 'availability') {
      var st = $('.astatus', card);
      if (st) { st.className = 'astatus ' + statusClass(t.value); st.textContent = statusLabel(t.value); }
    } else if (f === 'image') {
      var photo = photoByImage(t.value);
      p.image = photo.image;
      p.image_alt = photo.alt || p.name;
      var th = $('[data-thumb]', card); if (th) th.src = '/' + p.image;
      var pv = $('[data-preview]', card); if (pv) { pv.src = '/' + p.image; pv.alt = p.image_alt || '대표 이미지 미리보기'; }
    }
  }

  function onListClick(e) {
    var del = e.target && e.target.closest ? e.target.closest('[data-del]') : null;
    if (!del) return;
    var card = del.closest('.acard');
    var p = card ? findProduct(card.getAttribute('data-id')) : null;
    if (!p) return;
    if (!window.confirm('「' + (p.name || '이 상품') + '」을(를) 목록에서 삭제할까요?\n‘저장하고 사이트에 반영’을 눌러야 사이트에 적용됩니다.')) return;
    state.products = state.products.filter(function (x) { return x.id !== p.id; });
    renderProducts();
    showToast('삭제했습니다. 저장을 누르면 사이트에 반영됩니다.');
  }

  function onAddProduct() {
    var maxN = 0;
    state.products.forEach(function (p) {
      var m = /^apple-(\d+)$/.exec(p.id || '');
      if (m) maxN = Math.max(maxN, Number(m[1]));
    });
    var n = maxN + 1;
    var id = 'apple-' + ('000' + n).slice(-3);
    while (findProduct(id)) { n += 1; id = 'apple-' + ('000' + n).slice(-3); }
    var photo = PHOTOS[0] || { image: 'images/real/orchard_red.jpg', alt: '사과 사진' };
    var firstV = VARIETIES[0] || { key: 'honey', name: '청송 꿀사과' };
    var slug = 'new-' + n;
    while (state.products.some(function (x) { return x.slug === slug; })) { n += 1; slug = 'new-' + n; }
    var p = {
      id: id, sku: 'BG-NEW-' + n, slug: slug,
      name: '새 상품', variety_key: firstV.key, variety: firstV.name,
      weight_kg: 5, weight_label: '5kg', grade: '', price_krw: 0, availability: 'in_stock',
      badge: '', summary: '', description: '',
      image: photo.image, image_alt: photo.alt || '사과 사진'
    };
    state.products.push(p);
    renderProducts();
    var card = $('.acard[data-id="' + id + '"]');
    if (card) {
      card.open = true;
      if (card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      var inp = $('[data-f="name"]', card);
      if (inp) inp.focus();
    }
    showToast('새 상품을 추가했습니다. 내용을 입력하고 저장을 누르세요.');
  }

  // ---------- 기본 설정 입력 ----------
  function bindSettings() {
    var fee = $('#set-fee');
    fee.addEventListener('input', function () {
      var only = String(fee.value).replace(/[^0-9]/g, '');
      if (fee.value !== only) fee.value = only;
      state.fee_krw = toInt(only);
      $('#hint-fee').textContent = state.fee_krw === 0 ? '0원 (배송비 무료)' : won(state.fee_krw);
    });
    var th = $('#set-threshold');
    th.addEventListener('input', function () {
      var only = String(th.value).replace(/[^0-9]/g, '');
      if (th.value !== only) th.value = only;
      state.free_threshold_krw = toInt(only);
      $('#hint-threshold').textContent = won(state.free_threshold_krw) + ' 이상 무료';
    });
    $('#set-phone').addEventListener('input', function () { state.phone = this.value; });
    $('#set-kakao').addEventListener('input', function () { state.kakao_url = this.value; });
    $('#set-notice').addEventListener('input', function () { state.draft_notice = this.value; });
  }

  // ---------- 저장·복원·내려받기·불러오기 ----------
  function buildRuntimeConfig() {
    return {
      v: 1,
      updatedAt: new Date().toISOString(),
      products: state.products.map(cloneProduct),
      shipping: { fee_krw: toInt(state.fee_krw), free_threshold_krw: toInt(state.free_threshold_krw) },
      business: { phone: String(state.phone || '').trim(), phone_tel: digits(state.phone) },
      kakao: { url: String(state.kakao_url || '').trim() },
      draft_notice: String(state.draft_notice || '')
    };
  }

  function validate() {
    if (!state.products.length) return '상품이 하나 이상 있어야 합니다.';
    for (var i = 0; i < state.products.length; i++) {
      if (!String(state.products[i].name || '').trim()) return '상품 이름이 비어 있습니다. (' + (i + 1) + '번째 상품)';
    }
    var phone = String(state.phone || '').trim();
    if (!phone) return '주문 전화번호를 입력해 주세요.';
    if (!/^[0-9+\-() ]+$/.test(phone)) return '주문 전화번호는 숫자와 - 만 입력해 주세요.';
    var ku = String(state.kakao_url || '').trim();
    if (ku && !/^https?:\/\//i.test(ku)) return '카카오톡 문의 링크는 http:// 또는 https:// 로 시작해 주세요.';
    return '';
  }

  function save() {
    var bad = validate();
    if (bad) { showToast(bad); return; }
    var zero = state.products.filter(function (p) { return !(Number(p.price_krw) > 0); });
    if (zero.length && !window.confirm('판매금액이 0원인 상품이 ' + zero.length + '개 있습니다. 그대로 저장할까요?')) return;

    var cfg = buildRuntimeConfig();
    var btn = $('#save-btn');
    var oldLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = '저장 중…';

    fetchJson('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth: authHash, config: cfg })
    }).then(function (res) {
      btn.disabled = false;
      btn.textContent = oldLabel;
      if (res.ok && res.json && res.json.ok) {
        serverShared = true;
        serverUpdatedAt = res.json.updatedAt || cfg.updatedAt;
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
        setBanner();
        showToast('저장했습니다. 사이트 전체에 반영되었습니다.');
        return;
      }
      if (res.status === 401) {
        logout();
        showToast('비밀번호가 확인되지 않았습니다. 다시 로그인해 주세요.');
        return;
      }
      // 서버 저장소를 쓰지 못하는 경우 → 이 브라우저에만 저장
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch (e) {}
      serverShared = false;
      setBanner();
      showToast('서버 저장소에 연결되지 않아 이 브라우저에만 저장했습니다.');
    }).catch(function () {
      btn.disabled = false;
      btn.textContent = oldLabel;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch (e) {}
      serverShared = false;
      setBanner();
      showToast('서버에 연결하지 못해 이 브라우저에만 저장했습니다.');
    });
  }

  function resetDefaults() {
    if (!window.confirm('모든 상품과 설정을 처음 기본값으로 되돌릴까요?\n‘저장하고 사이트에 반영’을 눌러야 실제 사이트에 적용됩니다.')) return;
    state = stateFromConfig(DEFAULT);
    renderAll();
    showToast('기본값으로 되돌렸습니다. 저장을 누르면 반영됩니다.');
  }

  function exportJson() {
    var cfg = buildRuntimeConfig();
    var out;
    if (BASE && BASE.site_name) {
      out = JSON.parse(JSON.stringify(BASE));
      out.products = cfg.products;
      if (!out.shipping) out.shipping = {};
      out.shipping.fee_krw = cfg.shipping.fee_krw;
      out.shipping.free_threshold_krw = cfg.shipping.free_threshold_krw;
      if (!out.business) out.business = {};
      out.business.phone = cfg.business.phone;
      out.business.phone_tel = cfg.business.phone_tel;
      if (!out.kakao) out.kakao = {};
      out.kakao.url = cfg.kakao.url;
      out.draft_notice = cfg.draft_notice;
    } else {
      out = cfg;
    }
    var blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'site_config.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 1500);
    showToast('설정 파일(site_config.json)을 내려받았습니다.');
  }

  function normalizeImport(j) {
    if (!j || typeof j !== 'object' || !Array.isArray(j.products)) throw new Error('bad');
    if (j.site_name) {
      // site_config.json 전체 형식
      return {
        products: j.products,
        shipping: { fee_krw: j.shipping && j.shipping.fee_krw, free_threshold_krw: j.shipping && j.shipping.free_threshold_krw },
        business: { phone: (j.business && j.business.phone) || '', phone_tel: (j.business && j.business.phone_tel) || '' },
        kakao: { url: (j.kakao && j.kakao.url) || '' },
        draft_notice: j.draft_notice == null ? '' : j.draft_notice
      };
    }
    // 관리자 저장 형식
    return {
      products: j.products,
      shipping: j.shipping || (j.fee_krw != null ? { fee_krw: j.fee_krw, free_threshold_krw: j.free_threshold_krw } : undefined),
      business: j.business || (j.phone ? { phone: j.phone, phone_tel: digits(j.phone) } : undefined),
      kakao: j.kakao || (j.kakao_url != null ? { url: j.kakao_url } : undefined),
      draft_notice: j.draft_notice
    };
  }

  function onImportFile(e) {
    var input = e.target;
    var file = input.files && input.files[0];
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var j = JSON.parse(String(fr.result));
        state = stateFromConfig(normalizeImport(j));
        renderAll();
        showToast('설정 파일을 불러왔습니다. 저장을 누르면 반영됩니다.');
      } catch (err) {
        showToast('JSON 파일을 읽지 못했습니다. 설정 파일이 맞는지 확인해 주세요.');
      }
      input.value = '';
    };
    fr.readAsText(file, 'utf-8');
  }

  // ---------- 초기화 ----------
  function init() {
    $('#login-form').addEventListener('submit', onLoginSubmit);
    $('#logout-btn').addEventListener('click', logout);
    $('#product-list').addEventListener('input', onListInput);
    $('#product-list').addEventListener('change', onListInput);
    $('#product-list').addEventListener('click', onListClick);
    $('#add-product').addEventListener('click', onAddProduct);
    $('#save-btn').addEventListener('click', save);
    $('#reset-btn').addEventListener('click', resetDefaults);
    $('#export-btn').addEventListener('click', exportJson);
    $('#import-btn').addEventListener('click', function () { $('#import-file').click(); });
    $('#import-file').addEventListener('change', onImportFile);
    bindSettings();

    var saved = '';
    try { saved = sessionStorage.getItem(SESSION_KEY) || ''; } catch (e) {}
    if (saved && saved === PASS_HASH) {
      authHash = saved;
      enterEditor();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
