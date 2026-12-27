/* 봉걸이 청송사과 — 공용 스크립트
 *   모바일 메뉴 · 품종 필터 · 주문 문의 폼 · 관리자 설정(가격·상품·배송·연락처) 반영
 *   설정 우선순위: 서버 저장값(/api/products) → 이 브라우저(localStorage) → 기본 설정(default-config.js)
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'bonggeori_config_v1';
  var DEFAULT = window.BG_DEFAULT_CONFIG || null;
  var PAGE = (document.body && document.body.getAttribute('data-page')) || '';
  var curCfg = null;
  var VARIETIES = {};
  var STATIC_SLUGS = {};
  var filterKey = 'all';
  var applied = false;

  // ---------- 공통 유틸 ----------
  function arr(list) { return Array.prototype.slice.call(list || []); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function won(n) {
    var x = Math.round(Number(n) || 0);
    var neg = x < 0;
    x = Math.abs(x);
    var s = String(x).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + s + '원';
  }
  function digits(s) { return String(s == null ? '' : s).replace(/[^0-9+]/g, ''); }
  function numOr(v, dflt) { var n = Number(v); return isFinite(n) && n >= 0 ? n : dflt; }
  function setHidden(el, hide) {
    if (!el) return;
    el.classList.toggle('hidden', !!hide);
    if (hide) el.setAttribute('hidden', ''); else el.removeAttribute('hidden');
  }
  function setText(sel, text) { var el = document.querySelector(sel); if (el) el.textContent = text; }
  function showToast(msg) {
    var toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('on');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () { toast.classList.remove('on'); }, 2200);
  }
  function siteName() {
    return (DEFAULT && DEFAULT.siteName) || '봉걸이 청송사과';
  }

  // ---------- 설정 정규화 ----------
  function normalize(raw) {
    var d = DEFAULT || {};
    raw = raw && typeof raw === 'object' ? raw : {};
    var ds = d.shipping || {};
    var db = d.business || {};
    var ship = raw.shipping || {};
    var biz = raw.business || {};
    var dVarieties = arr(d.varieties);
    var firstVar = dVarieties.length ? dVarieties[0].key : 'honey';
    var phone = String(biz.phone != null ? biz.phone : (db.phone || ''));
    var products = arr(raw.products).map(function (p) {
      var vkey = VARIETIES[p.variety_key] ? p.variety_key : firstVar;
      var vv = VARIETIES[vkey];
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
        price_krw: Math.max(0, Math.round(Number(p.price_krw) || 0)),
        availability: (p.availability === 'out_of_stock' || p.availability === 'hidden') ? p.availability : 'in_stock',
        badge: String(p.badge || ''),
        summary: String(p.summary || ''),
        description: String(p.description || ''),
        image: String(p.image || ''),
        image_alt: String(p.image_alt || '')
      };
    });
    return {
      v: 1,
      updatedAt: raw.updatedAt || null,
      products: products,
      shipping: {
        fee_krw: numOr(ship.fee_krw, ds.fee_krw || 0),
        free_threshold_krw: numOr(ship.free_threshold_krw, ds.free_threshold_krw || 0)
      },
      business: {
        phone: phone,
        phone_tel: String(biz.phone_tel || digits(phone))
      },
      kakao: { url: String((raw.kakao && raw.kakao.url) || '') },
      draft_notice: String(raw.draft_notice == null ? (d.draft_notice || '') : raw.draft_notice)
    };
  }

  function readLocal() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function loadConfig(cb) {
    var done = false;
    function finish(cfg) {
      if (done) return;
      done = true;
      cb(cfg);
    }
    try {
      fetch('/api/products', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          if (j && j.ok) {
            if (j.config) { finish(j.config); return; }
            finish(readLocal() || DEFAULT);
            return;
          }
          finish(readLocal() || DEFAULT);
        })
        .catch(function () { finish(readLocal() || DEFAULT); });
    } catch (e) {
      finish(readLocal() || DEFAULT);
    }
    // 네트워크가 오래 멈출 때를 대비한 안전망
    setTimeout(function () { finish(readLocal() || DEFAULT); }, 6000);
  }

  // ---------- 상품 도우미 ----------
  function varietyOf(p) {
    var v = VARIETIES[p.variety_key];
    return { name: (v && v.name) || p.variety || '', color: (v && v.color) || '#8e1b2b' };
  }
  function isHidden(p) { return p.availability === 'hidden'; }
  function isOut(p) { return p.availability === 'out_of_stock'; }
  function visibleProducts() {
    return arr(curCfg.products).filter(function (p) { return !isHidden(p); });
  }
  function shipFeeOf(p) {
    var th = Number(curCfg.shipping.free_threshold_krw) || 0;
    return (Number(p.price_krw) || 0) >= th ? 0 : (Number(curCfg.shipping.fee_krw) || 0);
  }
  function shipLineOf(p) {
    var fee = shipFeeOf(p);
    var th = Number(curCfg.shipping.free_threshold_krw) || 0;
    if (fee === 0) return '무료배송 (' + won(th) + ' 이상)';
    return '배송비 ' + won(fee) + ' · ' + won(th) + ' 이상 무료';
  }
  function productUrl(p) {
    if (STATIC_SLUGS[p.slug]) return '/product/' + encodeURIComponent(p.slug) + '.html';
    return '/product.html?slug=' + encodeURIComponent(p.slug);
  }
  function cardHTML(p) {
    var v = varietyOf(p);
    var free = shipFeeOf(p) === 0;
    var out = isOut(p);
    var url = productUrl(p);
    return '<article class="pcard' + (out ? ' is-soldout' : '') + '" data-variety="' + esc(p.variety_key) +
      '" data-product-id="' + esc(p.id) + '" data-sku="' + esc(p.sku) + '">' +
      '<a class="pimg" href="' + esc(url) + '"><img src="/' + esc(p.image) + '" alt="' + esc(p.image_alt || p.name) + '" loading="lazy">' +
      (p.badge ? '<span class="pbadge">' + esc(p.badge) + '</span>' : '') +
      (out ? '<span class="pbadge soldout">품절</span>' : '') +
      '</a><div class="pbody">' +
      '<span class="pvar" style="color:' + esc(v.color) + '">' + esc(v.name) + '</span>' +
      '<a class="pname" href="' + esc(url) + '">' + esc(p.name) + '</a>' +
      '<span class="pmeta">' + esc(p.weight_label) + ' 상자 · 산지 직송</span>' +
      '<div class="prow"><span class="pprice">' + won(p.price_krw) + '</span>' + (free ? '<span class="pfree">무료배송</span>' : '') + '</div>' +
      '</div></article>';
  }

  // ---------- 공통(연락처·안내) 반영 ----------
  function applyContact() {
    var phone = (curCfg.business && curCfg.business.phone) || '';
    var tel = (curCfg.business && curCfg.business.phone_tel) || digits(phone);
    if (tel) {
      arr(document.querySelectorAll('[data-tel-link]')).forEach(function (a) {
        a.setAttribute('href', 'tel:' + tel);
        if (a.hasAttribute('data-tel-label')) {
          var label = a.getAttribute('data-tel-label');
          a.textContent = (label ? label + ' ' : '') + phone;
        }
      });
    }
    arr(document.querySelectorAll('[data-tel-text]')).forEach(function (el) { el.textContent = phone; });
    var kurl = (curCfg.kakao && curCfg.kakao.url) || '';
    arr(document.querySelectorAll('[data-kakao-link]')).forEach(function (a) {
      if (kurl) {
        a.setAttribute('href', kurl);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener');
      } else if (tel) {
        a.setAttribute('href', 'tel:' + tel);
        a.removeAttribute('target');
        a.removeAttribute('rel');
      }
    });
  }

  function applyNotice() {
    var text = String(curCfg.draft_notice || '');
    var has = text.trim() !== '';
    arr(document.querySelectorAll('[data-notice]')).forEach(function (el) {
      var span = el.querySelector('[data-notice-text]');
      if (span) span.textContent = text;
      setHidden(el, !has);
    });
    arr(document.querySelectorAll('[data-note-products]')).forEach(function (el) {
      var span = el.querySelector('[data-notice-text]');
      if (span) { span.textContent = text; setHidden(span, !has); }
      var ship = el.querySelector('[data-ship-note]');
      if (ship) ship.textContent = '배송비 ' + won(curCfg.shipping.fee_krw) + ', ' + won(curCfg.shipping.free_threshold_krw) + ' 이상 무료입니다.';
      setHidden(el, !has && !ship);
    });
  }

  // ---------- 홈 ----------
  function applyHome() {
    var featWrap = document.getElementById('home-featured');
    if (featWrap) {
      var ids = (featWrap.getAttribute('data-featured-ids') || '').split(',').filter(Boolean);
      var prods = visibleProducts();
      var byId = {};
      prods.forEach(function (p) { byId[p.id] = p; });
      var feat = [], used = {};
      ids.forEach(function (id) {
        if (byId[id] && !used[id]) { feat.push(byId[id]); used[id] = true; }
      });
      prods.forEach(function (p) {
        if (feat.length < 3 && !used[p.id]) { feat.push(p); used[p.id] = true; }
      });
      feat = feat.slice(0, 3);
      featWrap.innerHTML = feat.length ? feat.map(cardHTML).join('') : '<p class="pmeta">지금은 판매 중인 상품이 없습니다.</p>';
    }
    var allWrap = document.getElementById('home-all');
    if (allWrap) {
      var all = visibleProducts();
      allWrap.innerHTML = all.length ? all.map(cardHTML).join('') : '<p class="pmeta">지금은 판매 중인 상품이 없습니다.</p>';
      var cnt = document.getElementById('home-all-count');
      if (cnt) cnt.textContent = String(all.length);
    }
  }

  // ---------- 사과 담기(목록·필터) ----------
  function applyFilter() {
    var wrap = document.getElementById('products-list');
    if (!wrap) return;
    var key = filterKey;
    var shown = 0;
    arr(wrap.querySelectorAll('.pcard')).forEach(function (c) {
      var v = c.getAttribute('data-variety') || '';
      var ok = key === 'all' || v === key;
      c.classList.toggle('hidden', !ok);
      if (ok) shown++;
    });
    arr(wrap.querySelectorAll('[data-group]')).forEach(function (grid) {
      var cards = arr(grid.querySelectorAll('.pcard'));
      var any = cards.some(function (c) { return !c.classList.contains('hidden'); });
      setHidden(grid, cards.length === 0 || !any);
    });
    var cnt = document.getElementById('filter-count');
    if (cnt) cnt.textContent = shown + '개 상품';
  }

  function renderProductsPage() {
    var wrap = document.getElementById('products-list');
    if (!wrap) return;
    var prods = visibleProducts();
    arr(wrap.querySelectorAll('[data-group]')).forEach(function (grid) {
      var key = grid.getAttribute('data-group');
      var list = prods.filter(function (p) { return p.variety_key === key; });
      grid.innerHTML = list.map(cardHTML).join('');
      setHidden(grid, list.length === 0);
    });
    applyFilter();
  }

  // ---------- 상품 상세 (정적 페이지 보정) ----------
  function patchFields(p) {
    var v = varietyOf(p);
    setText('[data-pd-name]', p.name);
    setText('[data-pd-crumb]', p.name);
    setText('[data-pd-vtag]', v.name + ' · ' + p.weight_label);
    setText('[data-pd-summary]', p.summary || '');
    setText('[data-pd-price]', won(p.price_krw));
    setText('[data-pd-weight]', '/' + p.weight_label);
    setText('[data-pd-ship]', shipLineOf(p));
    setText('[data-pd-ship2]', shipLineOf(p));
    setText('[data-pd-variety]', v.name);
    setText('[data-pd-weight-td]', p.weight_label);
    setText('[data-pd-desc]', p.description || p.summary || '');
    var img = document.querySelector('[data-pd-img]');
    if (img) {
      img.setAttribute('src', '/' + p.image);
      img.setAttribute('alt', p.image_alt || p.name);
    }
    document.title = p.name + ' — ' + won(p.price_krw) + ' | ' + siteName();
  }

  function patchProductDetail(p) {
    var stockEl = document.querySelector('[data-pd-stock]');
    var pricebox = document.querySelector('[data-pd-pricebox]');
    var cta = document.querySelector('[data-pd-cta]');
    var primary = document.querySelector('[data-pd-primary]');
    var relSection = document.querySelector('[data-pd-rel-section]');

    if (!p || isHidden(p)) {
      if (p) patchFields(p);
      if (stockEl) {
        stockEl.textContent = p ? '현재 판매하지 않는 상품입니다.' : '판매가 종료된 상품입니다.';
        setHidden(stockEl, false);
      }
      setHidden(pricebox, true);
      setHidden(cta, true);
      setHidden(relSection, true);
      return;
    }
    patchFields(p);
    var out = isOut(p);
    if (stockEl) {
      stockEl.textContent = out ? '품절된 상품입니다. 재입고·주문 문의는 전화나 카카오톡으로 연락 주세요.' : '';
      setHidden(stockEl, !out);
    }
    setHidden(pricebox, false);
    setHidden(cta, false);
    var phone = (curCfg.business && curCfg.business.phone) || '';
    var tel = (curCfg.business && curCfg.business.phone_tel) || digits(phone);
    if (primary) {
      if (out) {
        primary.removeAttribute('href');
        primary.classList.add('is-disabled');
        primary.textContent = '품절';
      } else {
        primary.setAttribute('href', 'tel:' + tel);
        primary.classList.remove('is-disabled');
        primary.textContent = '전화로 주문';
      }
    }
    if (relSection) {
      var grid = relSection.querySelector('[data-pd-rel]');
      var vkey = grid ? grid.getAttribute('data-variety') : p.variety_key;
      var exclude = grid ? grid.getAttribute('data-exclude') : p.id;
      var rel = visibleProducts().filter(function (x) {
        return x.variety_key === vkey && x.id !== exclude;
      }).slice(0, 3);
      if (grid) grid.innerHTML = rel.map(cardHTML).join('');
      setHidden(relSection, rel.length === 0);
    }
  }

  function applyStaticProductPage() {
    var pid = document.body.getAttribute('data-product-id');
    var p = null;
    arr(curCfg.products).forEach(function (x) { if (x.id === pid) p = x; });
    patchProductDetail(p);
  }

  // ---------- 관리자에서 새로 추가한 상품의 동적 상세 페이지 ----------
  function applyDynamicProductPage() {
    var root = document.getElementById('pd-dynamic');
    if (!root) return;
    var slug = '';
    try { slug = new URLSearchParams(location.search).get('slug') || ''; } catch (e) { slug = ''; }
    var p = null;
    arr(curCfg.products).forEach(function (x) { if (x.slug === slug) p = x; });
    if (!p || isHidden(p)) {
      setText('[data-pd-crumb]', p ? '판매 종료' : '상품');
      root.innerHTML = '<div class="box"><h2>' + (p ? '현재 판매하지 않는 상품입니다' : '상품 정보를 찾을 수 없습니다') + '</h2>' +
        '<p>' + (p ? '다른 상품을 둘러보셔도 좋습니다.' : '주소가 바뀌었거나 삭제된 상품입니다.') + '</p>' +
        '<a class="btn primary" href="/products.html">사과 담기로 가기</a></div>';
      document.title = '상품 안내 | ' + siteName();
      return;
    }
    var v = varietyOf(p);
    var out = isOut(p);
    var phone = (curCfg.business && curCfg.business.phone) || '';
    var tel = (curCfg.business && curCfg.business.phone_tel) || digits(phone);
    var kurl = (curCfg.kakao && curCfg.kakao.url) || '';
    var rel = visibleProducts().filter(function (x) {
      return x.variety_key === p.variety_key && x.id !== p.id;
    }).slice(0, 3);
    setText('[data-pd-crumb]', p.name);
    root.innerHTML =
      '<article class="pd">' +
        '<div class="pd-media"><img src="/' + esc(p.image) + '" alt="' + esc(p.image_alt || p.name) + '"></div>' +
        '<div class="pd-info">' +
          '<span class="vtag">' + esc(v.name) + ' · ' + esc(p.weight_label) + '</span>' +
          '<h1>' + esc(p.name) + '</h1>' +
          '<p class="summary">' + esc(p.summary || '') + '</p>' +
          '<div class="pricebox">' +
            '<div class="price">' + won(p.price_krw) + '<small>/' + esc(p.weight_label) + '</small></div>' +
            '<div class="ship">' + esc(shipLineOf(p)) + '</div>' +
          '</div>' +
          (out ? '<div class="stock-note">품절된 상품입니다. 재입고·주문 문의는 전화나 카카오톡으로 연락 주세요.</div>' : '') +
          '<div class="pd-cta">' +
            (out ? '<span class="btn primary is-disabled">품절</span>'
                 : '<a class="btn primary" href="tel:' + esc(tel) + '">전화로 주문</a>') +
            '<a class="btn kakao" href="' + esc(kurl || ('tel:' + tel)) + '"' + (kurl ? ' target="_blank" rel="noopener"' : '') + '>카카오로 주문</a>' +
          '</div>' +
          '<table class="kv">' +
            '<tr><th>품종</th><td>' + esc(v.name) + '</td></tr>' +
            '<tr><th>무게</th><td>' + esc(p.weight_label) + '</td></tr>' +
            '<tr><th>원산지</th><td>경상북도 청송</td></tr>' +
            '<tr><th>주문·문의</th><td>' + esc(phone) + '</td></tr>' +
            '<tr><th>배송</th><td>' + esc(shipLineOf(p)) + '</td></tr>' +
          '</table>' +
          '<div class="pd-desc"><h2>사과 설명</h2><p>' + esc(p.description || p.summary || '') + '</p></div>' +
        '</div>' +
      '</article>' +
      (rel.length ? '<section class="blk"><div class="sec-head"><div><h2>' + esc(v.name) + ' 다른 무게</h2></div>' +
        '<a class="more" href="/products.html">전체 보기 →</a></div><div class="pgrid">' + rel.map(cardHTML).join('') + '</div></section>' : '');
    document.title = p.name + ' — ' + won(p.price_krw) + ' | ' + siteName();
  }

  // ---------- 주문 안내 ----------
  function applyOrderPage() {
    var ship = document.querySelector('[data-order-ship]');
    if (ship) ship.textContent = won(curCfg.shipping.fee_krw) + ' · ' + won(curCfg.shipping.free_threshold_krw) + ' 이상 무료';
    var chips = document.getElementById('order-chips');
    if (chips) {
      chips.innerHTML = visibleProducts().map(function (p) {
        return '<a class="chip ochip' + (isOut(p) ? ' is-out' : '') + '" href="' + esc(productUrl(p)) + '" data-sku="' + esc(p.sku) + '">' +
          esc(p.name) + ' — ' + won(p.price_krw) + (isOut(p) ? ' (품절)' : '') + '</a>';
      }).join('');
    }
  }

  // ---------- 설정 적용 ----------
  function applyConfig(raw) {
    curCfg = normalize(raw);
    applied = true;
    applyContact();
    applyNotice();
    if (PAGE === 'home') applyHome();
    else if (PAGE === 'products') renderProductsPage();
    else if (PAGE === 'product') applyStaticProductPage();
    else if (PAGE === 'product-dynamic') applyDynamicProductPage();
    else if (PAGE === 'order') applyOrderPage();
  }

  // ---------- 기존: 주문 문의 폼 (정적 사이트 — 문의 내용을 만들어 복사/메일로 넘김) ----------
  function initOrderForm() {
    var form = document.getElementById('order-form');
    if (!form) return;
    var sel = form.querySelector('#f-product');
    if (sel) {
      try {
        var p = new URLSearchParams(location.search).get('product');
        if (p) {
          for (var i = 0; i < sel.options.length; i++) {
            if (sel.options[i].value === p) { sel.selectedIndex = i; break; }
          }
        }
      } catch (e) { /* 구형 브라우저 */ }
    }

    var result = document.getElementById('form-result');
    var pre = document.getElementById('form-summary');
    var mailLink = document.getElementById('form-mailto');
    var copyBtn = document.getElementById('form-copy');
    var lastText = '';

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!form.reportValidity()) return;
      var name = form.querySelector('#f-name').value.trim();
      var phone = form.querySelector('#f-phone').value.trim();
      var prodText = sel.options[sel.selectedIndex].textContent;
      var qty = form.querySelector('#f-qty').value.trim();
      var addr = form.querySelector('#f-addr').value.trim();
      var memo = form.querySelector('#f-memo').value.trim();
      var email = form.getAttribute('data-email') || '';
      var site = form.getAttribute('data-site') || '';
      var lines = [
        '[' + site + ' 주문 문의]',
        '주문자: ' + name,
        '연락처: ' + phone,
        '상품: ' + prodText,
        '수량: ' + qty + '개',
        '받으실 주소: ' + (addr || '(입력 안 함)'),
        '문의 내용: ' + (memo || '(없음)')
      ];
      lastText = lines.join('\n');
      pre.textContent = lastText;
      if (mailLink) {
        var href = 'mailto:' + encodeURIComponent(email) + '?subject=' +
          encodeURIComponent('[' + site + '] 주문 문의 - ' + name) +
          '&body=' + encodeURIComponent(lastText);
        mailLink.setAttribute('href', href);
      }
      result.classList.add('on');
      result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      showToast('문의 내용을 만들었습니다.');
    });

    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        if (!lastText) return;
        var done = function () { showToast('문의 내용을 복사했습니다.'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(lastText).then(done, function () { fallbackCopy(lastText, done); });
        } else {
          fallbackCopy(lastText, done);
        }
      });
    }

    function fallbackCopy(text, cb) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); cb(); } catch (e) { showToast('복사에 실패했습니다. 내용을 직접 선택해 복사해 주세요.'); }
      document.body.removeChild(ta);
    }
  }

  // ---------- 초기화 ----------
  function init() {
    var d = DEFAULT || {};
    arr(d.varieties).forEach(function (v) { VARIETIES[v.key] = v; });
    arr(d.staticSlugs).forEach(function (s) { STATIC_SLUGS[s] = true; });

    // 1) 모바일 메뉴 토글
    var btn = document.querySelector('.menu-btn');
    var mnav = document.getElementById('mnav');
    if (btn && mnav) {
      btn.addEventListener('click', function () {
        var open = mnav.classList.toggle('open');
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      mnav.addEventListener('click', function (e) {
        if (e.target && e.target.tagName === 'A') {
          mnav.classList.remove('open');
          btn.setAttribute('aria-expanded', 'false');
        }
      });
    }

    // 2) 품종 필터 (카드를 다시 그려도 최신 카드에 적용되도록 매번 조회)
    var chips = document.querySelectorAll('[data-filter]');
    if (chips.length) {
      arr(chips).forEach(function (chip) {
        chip.addEventListener('click', function () {
          filterKey = chip.getAttribute('data-filter') || 'all';
          arr(chips).forEach(function (c) { c.classList.toggle('on', c === chip); });
          applyFilter();
        });
      });
    }

    // 3) 주문 문의 폼 (기존 페이지 호환)
    initOrderForm();

    // 4) 관리자 설정 반영
    loadConfig(function (cfg) {
      if (applied) return;
      applyConfig(cfg);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
