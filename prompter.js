/* 공연용 프롬프터 */
(function (root) {
  'use strict';
  const C = root.Core;
  const Rec = root.SpeechRecognition || root.webkitSpeechRecognition;
  const PREF = 'setlist.prompter';

  function open(setlist, songs, onExit) {
    const pref = Object.assign({ scale: 1, lead: 2, perPage: 4, auto: true }, JSON.parse(localStorage.getItem(PREF) || '{}'));
    const savePref = () => localStorage.setItem(PREF, JSON.stringify(pref));
    let { slides, items } = C.buildSlides(setlist, songs, pref.perPage);
    let pos = 0;
    let boundary = 0;      // 현재 페이지 가사가 끝나는 시각(ms)
    let duration = 0;
    let paused = false;
    let raf = 0;
    let wake = null;
    let rec = null;
    let mic = false;
    let heardFrom = 0;     // 이미 페이지 넘김에 사용한 인식 결과 위치
    let lastMicFlip = 0;

    const el = document.createElement('div');
    el.className = 'prompter';
    el.innerHTML = `
      <div class="p-top">
        <button data-p="exit" aria-label="나가기">✕</button>
        <span class="p-info"></span>
        <button data-p="auto"></button>
        <button data-p="pause" aria-label="일시정지">⏸</button>
        <button data-p="mic">🎤 끔</button>
        <button data-p="opts" aria-label="설정">⚙︎</button>
      </div>
      <div class="p-opts" hidden>
        <label>글자 크기 <button data-p="smaller">−</button><button data-p="bigger">＋</button></label>
        <label>미리 넘김(박) <select data-o="lead">${[0, 1, 2, 3, 4, 6, 8].map((n) => `<option>${n}</option>`).join('')}</select></label>
        <label>한 화면 줄 수 <select data-o="perPage">${[2, 3, 4, 5, 6, 8].map((n) => `<option>${n}</option>`).join('')}</select></label>
      </div>
      <div class="p-bar"><i></i></div>
      <div class="p-stage"><div class="p-text"></div></div>
      <div class="p-next"></div>
      <div class="p-heard"></div>
      <div class="p-chips"></div>
      <nav class="p-nav">
        <button data-p="prevSong"></button>
        <div class="p-now"></div>
        <button data-p="nextSong"></button>
      </nav>`;
    document.body.appendChild(el);
    document.body.classList.add('playing');
    const $ = (s) => el.querySelector(s);
    $('[data-o="lead"]').value = pref.lead;
    $('[data-o="perPage"]').value = pref.perPage;

    const songOf = (sl) => sl && sl.songId ? songs[sl.songId] : null;
    const bpmOf = (s) => Number(s.arrBpm) || Number(s.origBpm) || 0;
    const beatMs = (s) => 60000 / (bpmOf(s) || 80);
    const slideMs = (sl) => sl.bars * (Number(songOf(sl).beats) || 4) * beatMs(songOf(sl));
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    function fit() {
      const stage = $('.p-stage'), text = $('.p-text');
      let lo = 14, hi = 110;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        text.style.fontSize = mid + 'px';
        if (text.scrollHeight <= stage.clientHeight && text.scrollWidth <= stage.clientWidth) lo = mid;
        else hi = mid - 1;
      }
      // 단어가 어색하게 잘리지 않도록 상한을 두고, 사용자 배율을 곱한다.
      text.style.fontSize = Math.min(lo, 72) * pref.scale + 'px';
    }

    function preview(sl) {
      if (!sl) return '';
      const s = songOf(sl);
      if (sl.type === 'ment') return '다음 ▸ 멘트';
      if (sl.type === 'title') return '다음 ▸ ' + s.title;
      if (sl.type === 'lyric') return '다음 ▸ [' + sl.label + '] ' + (sl.lines[0] || '');
      return '';
    }

    function render() {
      const sl = slides[pos];
      const s = songOf(sl);
      const text = $('.p-text');
      text.className = 'p-text ' + sl.type;
      if (sl.type === 'ment') text.innerHTML = `<small>멘트</small><p>${esc(sl.text)}</p>`;
      else if (sl.type === 'title') {
        const key = s.arrKey || s.origKey;
        text.innerHTML = `<h1>${esc(s.title)}</h1><p>${esc(s.artist)}</p>
          <p class="dim">${esc(key)}${bpmOf(s) ? ' · ♩=' + bpmOf(s) : ' · 템포 미입력(80으로 진행)'}</p>
          <p class="dim">${esc(s.instruments.map((i) => i.name).join(', '))}</p>
          <p class="hint">노래가 시작될 때 화면을 탭하세요</p>`;
      } else if (sl.type === 'lyric') {
        text.innerHTML = `<small>${esc(sl.label)}${sl.pages > 1 ? ` ${sl.page}/${sl.pages}` : ''}</small>` +
          (sl.lines.length ? sl.lines.map((l) => `<p>${esc(l)}</p>`).join('') : '<p class="dim">♪ 연주</p>');
      } else text.innerHTML = '<h1>끝</h1><p class="dim">수고하셨습니다</p>';

      $('.p-info').textContent = s ? `${sl.item + 1}/${items.length} · ${s.arrKey || s.origKey} · ${bpmOf(s) || '?'}` : '';
      $('.p-next').textContent = preview(slides[pos + 1]);
      $('[data-p="auto"]').textContent = pref.auto ? '자동 켬' : '자동 끔';
      $('[data-p="auto"]').classList.toggle('on', pref.auto);
      $('[data-p="pause"]').textContent = paused ? '▶' : '⏸';

      // 하단 내비게이션: 이전 곡 / 지금 / 다음 곡
      const cur = sl.item;
      const prevIdx = cur - 1;
      const nextIdx = sl.type === 'ment' ? cur : cur + 1;
      const name = (i) => items[i] ? songs[items[i].songId].title : '';
      $('[data-p="prevSong"]').innerHTML = `<small>이전 곡</small><b>${esc(name(prevIdx) || '—')}</b>`;
      $('[data-p="nextSong"]').innerHTML = `<small>다음 곡</small><b>${esc(name(nextIdx) || '—')}</b>`;
      $('[data-p="prevSong"]').dataset.to = prevIdx;
      $('[data-p="nextSong"]').dataset.to = nextIdx;
      $('.p-now').innerHTML = sl.type === 'ment'
        ? `<small>지금</small><b>멘트${name(cur) ? ' (→ ' + esc(name(cur)) + ' 앞)' : ' (마무리)'}</b>`
        : `<small>지금${s ? ' ' + (cur + 1) + '번' : ''}</small><b>${esc(s ? s.title : '끝')}</b>`;

      // 송폼 점프 버튼
      const chips = [];
      slides.forEach((x, i) => {
        if (x.type === 'lyric' && x.item === sl.item && x.page === 1) {
          const on = sl.type === 'lyric' && sl.sec === x.sec;
          chips.push(`<button data-p="jump" data-i="${i}" class="${on ? 'on' : ''}">${esc(x.label)}</button>`);
        }
      });
      $('.p-chips').innerHTML = chips.join('');
      const active = $('.p-chips .on');
      if (active) $('.p-chips').scrollLeft = active.offsetLeft - $('.p-chips').clientWidth / 3;
      fit();
      syncLang();
    }

    /* 페이지 이동 */
    function go(i) {
      const from = slides[pos];
      pos = Math.max(0, Math.min(slides.length - 1, i));
      const sl = slides[pos];
      paused = false;
      boundary = 0;
      if (sl.type === 'lyric') {
        duration = slideMs(sl);
        const lead = from.type === 'lyric' && from.songId === sl.songId ? pref.lead * beatMs(songOf(sl)) : 0;
        const now = performance.now();
        // 미리 넘긴 만큼(lead)은 앞 페이지의 남은 시간이므로 더해 준다.
        boundary = now + lead + duration;
      }
      render();
    }

    const next = () => go(pos + 1);

    function tick() {
      raf = requestAnimationFrame(tick);
      const sl = slides[pos];
      const bar = $('.p-bar i');
      if (!pref.auto || paused || !boundary || sl.type !== 'lyric') { if (!paused) bar.style.width = '0'; return; }
      const after = slides[pos + 1];
      const sameSong = after && after.type === 'lyric' && after.songId === sl.songId;
      const lead = sameSong ? Math.min(pref.lead * beatMs(songOf(sl)), duration * 0.6) : 0;
      const left = boundary - lead - performance.now();
      bar.style.width = Math.max(0, Math.min(100, 100 * (1 - left / Math.max(1, duration - lead)))) + '%';
      // 곡의 마지막 페이지에서는 멈춘다(노래 중에 다음 곡으로 넘어가지 않도록).
      if (left <= 0 && sameSong) {
        const prevEnd = boundary;
        next();
        // 화면 갱신 지연이 쌓이지 않도록 앞 페이지의 예정 끝 시각에 이어 붙인다.
        if (boundary) boundary = prevEnd + duration;
      }
    }

    /* ---------- 음성 인식 ---------- */
    const langFor = () => {
      for (let i = pos; i < slides.length; i++) {
        if (slides[i].type === 'lyric' && slides[i].lines.length) return /[가-힣]/.test(slides[i].lines.join('')) ? 'ko-KR' : 'en-US';
      }
      return 'en-US';
    };

    function syncLang() {
      if (rec && mic && rec.lang !== langFor()) rec.abort(); // onend에서 새 언어로 다시 시작
    }

    function listen() {
      if (!mic) return;
      rec = new Rec();
      rec.lang = langFor();
      rec.continuous = true;
      rec.interimResults = true;
      heardFrom = 0;
      rec.onresult = (e) => {
        const all = Array.from(e.results, (r) => r[0].transcript).join(' ');
        const heard = C.units(all).slice(heardFrom).join(' ');
        $('.p-heard').textContent = '🎤 ' + all.slice(-40);
        const sl = slides[pos];
        const after = slides[pos + 1];
        if (sl.type !== 'lyric' || !sl.lines.length || !after || after.songId !== sl.songId) return;
        if (Date.now() - lastMicFlip < 2500) return;
        if (C.heardLineEnd(heard, sl.lines[sl.lines.length - 1])) {
          heardFrom = C.units(all).length;
          lastMicFlip = Date.now();
          next();
        }
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') {
          setMic(false);
          $('.p-heard').textContent = '마이크를 쓸 수 없습니다. Safari의 마이크 권한과 받아쓰기 설정을 확인하세요.';
        }
      };
      rec.onend = () => { if (mic) setTimeout(listen, 250); };
      try { rec.start(); } catch (e) { /* 이미 시작됨 */ }
    }

    function setMic(on) {
      if (on && !Rec) { $('.p-heard').textContent = '이 브라우저는 음성 인식을 지원하지 않습니다.'; return; }
      mic = on;
      $('[data-p="mic"]').textContent = on ? '🎤 켬' : '🎤 끔';
      $('[data-p="mic"]').classList.toggle('on', on);
      if (on) listen();
      else { if (rec) rec.abort(); rec = null; $('.p-heard').textContent = ''; }
    }

    /* ---------- 조작 ---------- */
    let pausedLeft = 0;
    function togglePause() {
      paused = !paused;
      if (paused) pausedLeft = boundary - performance.now();
      else if (boundary) boundary = performance.now() + pausedLeft;
      $('[data-p="pause"]').textContent = paused ? '▶' : '⏸';
    }

    function jumpSong(i) {
      const at = slides.findIndex((x) => x.item === i);
      if (at >= 0 && items[i]) go(at);
    }

    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-p]');
      if (!b) {
        if (e.target.closest('.p-stage')) {
          const x = e.clientX / window.innerWidth;
          if (x < 0.25) go(pos - 1); else next();
        }
        return;
      }
      b.blur();
      const act = b.dataset.p;
      if (act === 'exit') close(true);
      else if (act === 'auto') { pref.auto = !pref.auto; savePref(); go(pos); }
      else if (act === 'pause') togglePause();
      else if (act === 'mic') setMic(!mic);
      else if (act === 'opts') { $('.p-opts').hidden = !$('.p-opts').hidden; fit(); }
      else if (act === 'smaller' || act === 'bigger') {
        pref.scale = Math.max(0.5, Math.min(1.8, pref.scale + (act === 'bigger' ? 0.1 : -0.1))); savePref(); fit();
      } else if (act === 'jump') go(Number(b.dataset.i));
      else if (act === 'prevSong' || act === 'nextSong') jumpSong(Number(b.dataset.to));
    });

    el.addEventListener('change', (e) => {
      const o = e.target.dataset.o;
      if (!o) return;
      pref[o] = Number(e.target.value);
      savePref();
      e.target.blur();
      if (o === 'perPage') {
        const sl = slides[pos];
        ({ slides, items } = C.buildSlides(setlist, songs, pref.perPage));
        const at = slides.findIndex((x) => x.item === sl.item && x.type === sl.type && x.sec === sl.sec);
        go(Math.max(0, at));
      }
    });

    /* 블루투스 페달은 보통 화살표/PageUp/PageDown 키를 보낸다. */
    function onKey(e) {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); next(); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(pos - 1); }
      else if (e.key === 'Escape') close(true);
    }

    async function keepAwake() {
      try { wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
    }
    const onVisible = () => { if (document.visibilityState === 'visible') keepAwake(); };

    function close(exit) {
      setMic(false);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', fit);
      document.removeEventListener('visibilitychange', onVisible);
      if (wake) wake.release().catch(() => {});
      el.remove();
      document.body.classList.remove('playing');
      if (exit) onExit();
    }

    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', fit);
    document.addEventListener('visibilitychange', onVisible);
    keepAwake();
    render();
    tick();
    return { close: () => close(false) };
  }

  root.Prompter = { open };
})(window);
