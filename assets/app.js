/* 봉거리 청송사과 — 공용 스크립트 (모바일 메뉴 · 상품 필터 · 주문 문의 폼) */
(function () {
  'use strict';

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

  // 2) 상품 목록 품종 필터
  var chips = document.querySelectorAll('[data-filter]');
  var cards = document.querySelectorAll('[data-variety]');
  if (chips.length && cards.length) {
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        var key = chip.getAttribute('data-filter');
        chips.forEach(function (c) { c.classList.toggle('on', c === chip); });
        var shown = 0;
        cards.forEach(function (card) {
          var v = card.getAttribute('data-variety') || '';
          var ok = key === 'all' || v === key;
          card.classList.toggle('hidden', !ok);
          if (ok) shown++;
        });
        var cnt = document.getElementById('filter-count');
        if (cnt) cnt.textContent = shown + '개 상품';
      });
    });
  }

  // 3) 주문 문의 폼 (정적 사이트 — 서버 전송 없이 문의 내용을 만들어 복사/메일로 넘김)
  var form = document.getElementById('order-form');
  if (form) {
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
    var toast = document.getElementById('toast');
    var lastText = '';

    function showToast(msg) {
      if (!toast) return;
      toast.textContent = msg;
      toast.classList.add('on');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(function () { toast.classList.remove('on'); }, 2200);
    }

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
        '문의 내용: ' + (memo || '(없음)'),
        '',
        '※ 이 사이트는 초안이며 상품 가격·중량은 예시(임시)입니다.'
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
})();
