/* 화면: 곡 목록, 곡 편집, 셋리스트, 공유 보기, 설정 */
(function () {
  'use strict';
  const C = window.Core;
  const S = window.Store;
  const app = document.getElementById('app');
  const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
    .flatMap((k) => [k + ' major', k + ' minor']).concat(['C# minor', 'G# minor']);
  const INSTRUMENTS = ['보컬', 'MTR', '피아노', '기타', '베이스', '드럼', '멜로디혼', '건반', '코러스'];
  const LABELS = ['intro', 'verse 1', 'verse 2', 'pre-chorus', 'chorus 1', 'chorus 2', 'bridge', 'interlude', 'reprise', 'outro'];

  let prompter = null;
  let query = '';
  let openArr = null;  // 송폼 편집이 열려 있는 셋리스트 항목
  let blocks = null;   // 지금 화면의 송폼 편집 대상

  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const route = () => location.hash.replace(/^#\/?/, '').split('/');
  const attr = (o) => Object.entries(o).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  const safeUrl = (u) => /^https?:\/\//i.test(u || '') ? u : '';

  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  const shell = (tab, body) => `
    <header>
      <nav>
        <a href="#/songs" class="${tab === 'songs' ? 'on' : ''}">곡</a>
        <a href="#/sets" class="${tab === 'sets' ? 'on' : ''}">셋리스트</a>
        <a href="#/settings" class="${tab === 'settings' ? 'on' : ''}">설정</a>
      </nav>
      <span id="sync" class="${S.status.error ? 'err' : ''}">${esc(S.status.text)}</span>
    </header>
    <main>${body}</main>`;

  const songsSorted = () => S.list('songs').sort((a, b) => (a.order || 999) - (b.order || 999) || a.title.localeCompare(b.title));

  /* ---------- 곡 목록 ---------- */
  function snippet(s) {
    if (!query.trim()) return '';
    const word = query.toLowerCase().split(/\s+/).filter(Boolean)[0];
    const fields = [s.summary, (s.keywords || []).join(', '), s.memo, ...s.sections.flatMap((x) => C.lines(x.text))];
    const hit = fields.find((f) => String(f || '').toLowerCase().includes(word));
    return hit ? `<div class="snip">${esc(hit)}</div>` : '';
  }

  function songRows() {
    const found = songsSorted().filter((s) => C.matches(C.songText(s), query));
    if (!found.length) {
      return `<p class="empty">${S.list('songs').length ? '검색 결과가 없습니다.' : '곡이 없습니다. 새 곡을 추가하거나 설정에서 파일을 가져오세요.'}</p>`;
    }
    return found.map((s) => `
      <a class="card" href="#/song/${s.id}">
        <div class="row"><b>${esc(s.title || '(제목 없음)')}</b>${s.check ? '<span class="tag warn">확인 필요</span>' : ''}
          ${s.sections.some((x) => x.text.trim()) ? '' : '<span class="tag">가사 없음</span>'}</div>
        <div class="dim">${esc(s.artist)}</div>
        <div class="dim">${esc(s.arrKey || s.origKey || '조성 –')} · ♩=${esc(s.arrBpm || s.origBpm || '–')}</div>
        ${snippet(s)}
      </a>`).join('');
  }

  function viewSongs() {
    return shell('songs', `
      <div class="row">
        <input id="q" type="search" placeholder="제목, 가수, 가사, 키워드, 조성, 메모…" value="${esc(query)}">
        <button class="primary" ${attr({ act: 'newSong' })}>＋ 새 곡</button>
      </div>
      <div id="results">${songRows()}</div>`);
  }

  /* ---------- 송폼 블록 편집기 ---------- */
  function blockEditor() {
    const list = blocks.get();
    return `
      <div class="blocks">
        ${list.map((b, i) => `
          <div class="block" ${attr({ i })}>
            <div class="row">
              <span class="num">${i + 1}</span>
              <input class="label" list="labels" value="${esc(b.label)}" ${attr({ b: 'label' })}>
              <label class="bars">마디 <input type="number" min="1" inputmode="numeric" value="${esc(b.bars || '')}" placeholder="${C.barsOf({ text: b.text })}" ${attr({ b: 'bars' })}></label>
            </div>
            <textarea rows="${Math.max(2, b.text.split('\n').length)}" ${attr({ b: 'text' })} placeholder="가사 (연주 구간은 비워두세요)">${esc(b.text)}</textarea>
            <div class="row tools">
              <button ${attr({ act: 'bUp' })} aria-label="위로">↑</button>
              <button ${attr({ act: 'bDown' })} aria-label="아래로">↓</button>
              <button ${attr({ act: 'bCopy' })}>복제(reprise)</button>
              <button ${attr({ act: 'bSplit' })} title="커서가 있는 줄부터 뒤를 새 블록으로">나누기</button>
              <button ${attr({ act: 'bMerge' })}>아래와 합치기</button>
              <button class="danger" ${attr({ act: 'bDel' })}>삭제</button>
            </div>
          </div>`).join('') || '<p class="empty">송폼 블록이 없습니다.</p>'}
        <button ${attr({ act: 'bAdd' })}>＋ 블록 추가</button>
        <datalist id="labels">${LABELS.map((l) => `<option value="${l}">`).join('')}</datalist>
      </div>`;
  }

  /* ---------- 곡 편집 ---------- */
  function field(label, key, value, extra) {
    return `<label class="field"><span>${label}</span><input value="${esc(value)}" ${attr({ f: key })} ${extra || ''}></label>`;
  }

  function viewSong(id) {
    const s = S.db.songs[id];
    if (!s || s.deleted) return shell('songs', '<p class="empty">곡을 찾을 수 없습니다.</p>');
    blocks = { get: () => s.sections, set: (v) => { s.sections = v; }, save: () => S.save('songs', s) };
    const url = safeUrl(s.youtube);
    return shell('songs', `
      <a href="#/songs">← 곡 목록</a>
      <div data-song="${s.id}">
        ${s.check ? `<div class="notice">확인 필요: ${esc(s.check)} <button ${attr({ act: 'checked' })}>확인했음</button></div>` : ''}
        <div class="grid">
          ${field('곡목 이름', 'title', s.title)}
          ${field('가수 이름', 'artist', s.artist)}
          ${field('원 템포 (BPM)', 'origBpm', s.origBpm, 'inputmode="numeric"')}
          ${field('편곡 템포 *', 'arrBpm', s.arrBpm, 'inputmode="numeric"')}
          ${field('원 조성', 'origKey', s.origKey, 'list="keys"')}
          ${field('편곡 조성 *', 'arrKey', s.arrKey, 'list="keys"')}
          ${field('한 마디 박자 수', 'beats', s.beats, 'inputmode="numeric"')}
          ${field('참고영상 (YouTube URL)', 'youtube', s.youtube, 'type="url"')}
        </div>
        ${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener">▶ 참고영상 열기</a></p>` : ''}
        <datalist id="keys">${[...new Set(KEYS)].map((k) => `<option value="${k}">`).join('')}</datalist>

        <label class="field"><span>핵심내용 (한 문장)</span><textarea rows="2" ${attr({ f: 'summary' })}>${esc(s.summary)}</textarea></label>
        <div class="grid three">
          ${[0, 1, 2].map((i) => `<label class="field"><span>키워드 ${i + 1}</span><input value="${esc(s.keywords[i] || '')}" ${attr({ k: i })}></label>`).join('')}
        </div>

        <h3>연주구성 *</h3>
        ${s.instruments.map((ins, i) => `
          <div class="row ins" ${attr({ n: i })}>
            <input list="instruments" value="${esc(ins.name)}" placeholder="악기/파트" ${attr({ ins: 'name' })}>
            <input value="${esc(ins.note || '')}" placeholder="비고 (직접연주 등)" ${attr({ ins: 'note' })}>
            <button class="danger" ${attr({ act: 'insDel' })} aria-label="삭제">✕</button>
          </div>`).join('')}
        <button ${attr({ act: 'insAdd' })}>＋ 항목 추가</button>
        <datalist id="instruments">${INSTRUMENTS.map((l) => `<option value="${l}">`).join('')}</datalist>

        <label class="field"><span>메모 *</span><textarea rows="3" ${attr({ f: 'memo' })}>${esc(s.memo)}</textarea></label>

        <h3>가사 · 송폼 (원본)</h3>
        <details ${s.sections.length ? '' : 'open'}>
          <summary>가사 통째로 붙여넣기</summary>
          <textarea id="paste" rows="8" placeholder="[verse 1]&#10;…&#10;&#10;[chorus]&#10;…"></textarea>
          <button ${attr({ act: 'paste' })}>송폼으로 나누기</button>
        </details>
        ${blockEditor()}
        <hr>
        <button class="danger" ${attr({ act: 'delSong' })}>이 곡 삭제</button>
      </div>`);
  }

  /* ---------- 셋리스트 ---------- */
  function setRows() {
    const found = S.list('setlists').filter((sl) => C.matches(C.setlistText(sl, S.db.songs), query))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return found.map((sl) => `
      <a class="card" href="#/set/${sl.id}">
        <div class="row"><b>${esc(sl.name)}</b>${sl.shareId ? '<span class="tag">공유 중</span>' : ''}</div>
        <div class="dim">${esc(sl.date)} · ${sl.items.length}곡</div>
      </a>`).join('') || '<p class="empty">셋리스트가 없습니다.</p>';
  }

  function viewSets() {
    return shell('sets', `
      <div class="row">
        <input id="q" type="search" placeholder="셋리스트 이름, 곡, 멘트…" value="${esc(query)}">
        <button class="primary" ${attr({ act: 'newSet' })}>＋ 새 셋리스트</button>
      </div>
      <div id="results">${setRows()}</div>`);
  }

  function viewSet(id) {
    const sl = S.db.setlists[id];
    if (!sl || sl.deleted) return shell('sets', '<p class="empty">셋리스트를 찾을 수 없습니다.</p>');
    blocks = null;
    const rows = sl.items.map((it, n) => {
      const s = S.db.songs[it.songId];
      const gone = !s || s.deleted;
      const open = openArr === n && !gone;
      if (open) {
        blocks = {
          get: () => it.sections || s.sections,
          set: (v) => { it.sections = v; },
          // 원본을 건드리기 전에 이 셋리스트 전용 사본을 만든다.
          own: () => { if (!it.sections) it.sections = C.clone(s.sections); },
          save: () => S.save('setlists', sl),
        };
      }
      const form = gone ? '' : (it.sections || s.sections).map((x) => x.label).join(' → ');
      return `
        <li class="item" ${attr({ n })}>
          <label class="field ment"><span>🎙 ${n === 0 ? '첫 곡 앞 멘트' : '곡 사이 멘트'}</span>
            <textarea rows="${it.ment ? Math.min(6, it.ment.split('\n').length + 1) : 1}" ${attr({ ment: n })}>${esc(it.ment)}</textarea></label>
          ${!gone && s.keywords.some(Boolean) ? `<div class="dim small">참고: ${esc(s.summary)} (${esc(s.keywords.filter(Boolean).join(', '))})</div>` : ''}
          <div class="song">
            <span class="handle" ${attr({ drag: n })} aria-label="끌어서 순서 변경">☰</span>
            <div class="grow">
              <b>${n + 1}. ${gone ? '(삭제된 곡)' : `<a href="#/song/${s.id}">${esc(s.title)}</a>`}</b>
              <div class="dim">${gone ? '' : `${esc(s.artist)} · ${esc(s.arrKey || s.origKey || '–')} · ♩=${esc(s.arrBpm || s.origBpm || '–')}`}</div>
              <div class="dim small">${esc(form)}${it.sections ? ' <span class="tag">편집됨</span>' : ''}</div>
            </div>
            <div class="row tools">
              <button ${attr({ act: 'up' })} aria-label="위로">↑</button>
              <button ${attr({ act: 'down' })} aria-label="아래로">↓</button>
              <button ${attr({ act: 'arr' })}>${open ? '닫기' : '송폼 편집'}</button>
              <button class="danger" ${attr({ act: 'drop' })} aria-label="빼기">✕</button>
            </div>
          </div>
          ${open ? `<div class="arr">
              <p class="dim small">여기서 바꾸는 내용은 이 셋리스트에만 적용됩니다.</p>
              ${it.sections ? `<button ${attr({ act: 'resetArr' })}>원본 송폼으로 되돌리기</button>` : ''}
              ${blockEditor()}
            </div>` : ''}
        </li>`;
    }).join('');

    return shell('sets', `
      <a href="#/sets">← 셋리스트 목록</a>
      <div data-set="${sl.id}">
        <div class="grid">
          <label class="field"><span>이름</span><input value="${esc(sl.name)}" ${attr({ s: 'name' })}></label>
          <label class="field"><span>날짜</span><input type="date" value="${esc(sl.date)}" ${attr({ s: 'date' })}></label>
        </div>
        <div class="row">
          <a class="button primary" href="#/play/${sl.id}">▶ 프롬프터 시작</a>
          <button ${attr({ act: 'share' })}>${sl.shareId ? '공유 링크 복사' : '공유하기'}</button>
          ${sl.shareId ? `<button ${attr({ act: 'unshare' })}>공유 끄기</button>` : ''}
        </div>
        <ol class="items">${rows}</ol>
        <label class="field ment"><span>🎙 마무리 멘트</span><textarea rows="2" ${attr({ s: 'closingMent' })}>${esc(sl.closingMent)}</textarea></label>
        <details class="picker" ${sl.items.length ? '' : 'open'}>
          <summary>＋ 곡 추가</summary>
          <input id="pick" type="search" placeholder="곡 검색">
          <div id="picks">${songsSorted().map((s) => `
            <label class="pick" data-text="${esc(C.songText(s))}"><input type="checkbox" value="${s.id}">
              <span>${esc(s.title)} <span class="dim">${esc(s.artist)}</span></span></label>`).join('')}</div>
          <button class="primary" ${attr({ act: 'addSongs' })}>선택한 곡 추가</button>
        </details>
        <hr>
        <button ${attr({ act: 'dupSet' })}>셋리스트 복사</button>
        <button class="danger" ${attr({ act: 'delSet' })}>셋리스트 삭제</button>
      </div>`);
  }

  /* ---------- 공유 보기 ---------- */
  async function viewShare(token, play) {
    app.innerHTML = '<main><p class="empty">불러오는 중…</p></main>';
    let data = null;
    try { data = await S.fetchShare(token); } catch (e) { /* 아래에서 안내 */ }
    if (route()[0] !== 'share' || route()[1] !== token) return;
    if (!data) { app.innerHTML = '<main><p class="empty">공유가 꺼졌거나 불러올 수 없습니다.</p></main>'; return; }
    const sl = data.setlist;
    const songs = Object.fromEntries(data.songs.map((s) => [s.id, s]));
    if (play) {
      prompter = window.Prompter.open(sl, songs, () => { location.hash = '#/share/' + token; });
      return;
    }
    app.innerHTML = `<main>
      <h2>${esc(sl.name)}</h2><p class="dim">${esc(sl.date)}</p>
      <a class="button primary" href="#/share/${esc(token)}/play">▶ 프롬프터로 보기</a>
      <ol class="items">${sl.items.filter((it) => songs[it.songId]).map((it) => {
        const s = songs[it.songId];
        const secs = it.sections || s.sections;
        return `<li class="item">${it.ment ? `<p class="mentview">🎙 ${esc(it.ment)}</p>` : ''}
          <details><summary><b>${esc(s.title)}</b> <span class="dim">${esc(s.artist)} · ${esc(s.arrKey || s.origKey)} · ♩=${esc(s.arrBpm || s.origBpm)}</span></summary>
            <p class="dim">${esc(s.instruments.map((i) => i.name + (i.note ? `(${i.note})` : '')).join(', '))}</p>
            ${safeUrl(s.youtube) ? `<p><a href="${esc(s.youtube)}" target="_blank" rel="noopener">▶ 참고영상</a></p>` : ''}
            ${secs.map((x) => `<h4>${esc(x.label)}</h4><pre>${esc(x.text)}</pre>`).join('')}
          </details></li>`;
      }).join('')}</ol>
      ${sl.closingMent ? `<p class="mentview">🎙 ${esc(sl.closingMent)}</p>` : ''}
    </main>`;
  }

  /* ---------- 설정 ---------- */
  function viewSettings() {
    const sync = !S.enabled
      ? '<p>온라인 동기화가 아직 설정되지 않았습니다. 설정 방법은 README.md를 보세요. 지금은 이 기기에만 저장됩니다.</p>'
      : S.email()
        ? `<p>${esc(S.email())} 로 로그인됨</p><button ${attr({ act: 'syncNow' })}>지금 동기화</button> <button ${attr({ act: 'signOut' })}>로그아웃</button>`
        : `<form id="login"><label class="field"><span>이메일</span><input name="email" type="email" autocomplete="username" required></label>
             <label class="field"><span>비밀번호</span><input name="password" type="password" autocomplete="current-password" required></label>
             <button class="primary">로그인</button></form>`;
    return shell('settings', `
      <h3>동기화</h3>${sync}
      <h3>백업 / 가져오기</h3>
      <p class="dim">가사가 담긴 파일이니 공개된 곳에 올리지 마세요.</p>
      <button ${attr({ act: 'export' })}>백업 파일 내보내기</button>
      <label class="button">파일 가져오기<input id="import" type="file" accept=".json,application/json" hidden></label>`);
  }

  /* ---------- 라우팅 ---------- */
  function render() {
    const [page, id, sub] = route();
    if (prompter) { prompter.close(); prompter = null; }
    if (page === 'share') { viewShare(id, sub === 'play'); return; }
    if (page === 'play') {
      const sl = S.db.setlists[id];
      if (sl) { prompter = window.Prompter.open(sl, S.db.songs, () => { location.hash = '#/set/' + id; }); return; }
    }
    const y = window.scrollY;
    blocks = null;
    app.innerHTML = page === 'song' ? viewSong(id)
      : page === 'sets' ? viewSets()
      : page === 'set' ? viewSet(id)
      : page === 'settings' ? viewSettings()
      : viewSongs();
    window.scrollTo(0, y);
  }

  /* ---------- 이벤트 ---------- */
  const current = () => {
    const song = app.querySelector('[data-song]');
    const set = app.querySelector('[data-set]');
    return { song: song && S.db.songs[song.dataset.song], set: set && S.db.setlists[set.dataset.set] };
  };

  function moveItem(sl, from, to) {
    if (to < 0 || to >= sl.items.length || from === to) return;
    const openItem = openArr == null ? null : sl.items[openArr];
    sl.items.splice(to, 0, sl.items.splice(from, 1)[0]);
    openArr = openItem ? sl.items.indexOf(openItem) : null;
    S.save('setlists', sl);
    render();
  }

  function blockAction(act, i, el) {
    const textarea = el.closest('.block') && el.closest('.block').querySelector('textarea');
    const cursor = textarea ? textarea.selectionStart : 0;
    if (blocks.own) blocks.own();
    const list = blocks.get();
    const b = list[i];
    if (act === 'bAdd') list.push(C.newSection('verse', ''));
    else if (act === 'bUp' && i > 0) list.splice(i - 1, 0, list.splice(i, 1)[0]);
    else if (act === 'bDown' && i < list.length - 1) list.splice(i + 1, 0, list.splice(i, 1)[0]);
    else if (act === 'bCopy') list.splice(i + 1, 0, Object.assign(C.clone(b), { id: C.uid() }));
    else if (act === 'bDel') { if (!confirm(`'${b.label}' 블록을 삭제할까요?`)) return; list.splice(i, 1); }
    else if (act === 'bSplit') {
      const two = C.splitSection(b, cursor);
      if (!two) { toast('두 줄 이상이어야 나눌 수 있습니다.'); return; }
      list.splice(i, 1, ...two);
    } else if (act === 'bMerge') {
      const n = list[i + 1];
      if (!n) { toast('아래에 블록이 없습니다.'); return; }
      const bars = b.bars || n.bars ? C.barsOf(b) + C.barsOf(n) : null;
      list.splice(i, 2, C.newSection(b.label.replace(/ \(1\/2\)$/, ''), [b.text, n.text].filter(Boolean).join('\n'), bars));
    }
    blocks.save();
    render();
  }

  app.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    const { song, set } = current();
    const itemEl = el.closest('.item');
    const n = itemEl ? Number(itemEl.dataset.n) : -1;
    const blockEl = el.closest('.block');

    if (act[0] === 'b' && blocks) { blockAction(act, blockEl ? Number(blockEl.dataset.i) : -1, el); return; }

    if (act === 'newSong') {
      const s = C.newSong({ order: S.list('songs').length + 1 });
      S.save('songs', s);
      location.hash = '#/song/' + s.id;
    } else if (act === 'newSet') {
      const sl = C.newSetlist();
      S.save('setlists', sl);
      openArr = null;
      location.hash = '#/set/' + sl.id;
    } else if (act === 'checked') { song.check = ''; S.save('songs', song); render(); }
    else if (act === 'insAdd') { song.instruments.push({ name: '', note: '' }); S.save('songs', song); render(); }
    else if (act === 'insDel') { song.instruments.splice(Number(el.closest('.ins').dataset.n), 1); S.save('songs', song); render(); }
    else if (act === 'paste') {
      const parsed = C.parseLyrics(document.getElementById('paste').value);
      if (!parsed.length) { toast('붙여넣은 가사가 없습니다.'); return; }
      if (song.sections.length && !confirm('지금 있는 원본 송폼을 붙여넣은 가사로 바꿀까요?')) return;
      song.sections = parsed;
      S.save('songs', song);
      render();
    } else if (act === 'delSong') {
      if (!confirm(`'${song.title}' 곡을 삭제할까요?`)) return;
      S.remove('songs', song.id);
      location.hash = '#/songs';
    } else if (act === 'up') moveItem(set, n, n - 1);
    else if (act === 'down') moveItem(set, n, n + 1);
    else if (act === 'arr') { openArr = openArr === n ? null : n; render(); }
    else if (act === 'drop') {
      if (!confirm('이 곡을 셋리스트에서 뺄까요? (멘트와 송폼 편집도 함께 지워집니다)')) return;
      set.items.splice(n, 1); openArr = null; S.save('setlists', set); render();
    } else if (act === 'resetArr') {
      if (!confirm('편집한 송폼을 버리고 원본으로 되돌릴까요?')) return;
      set.items[n].sections = null; S.save('setlists', set); render();
    } else if (act === 'addSongs') {
      const ids = [...app.querySelectorAll('#picks input:checked')].map((c) => c.value);
      if (!ids.length) { toast('추가할 곡을 선택하세요.'); return; }
      ids.forEach((songId) => set.items.push({ id: C.uid(), songId, ment: '', sections: null }));
      S.save('setlists', set);
      render();
    } else if (act === 'dupSet') {
      const copy = Object.assign(C.clone(set), { id: C.uid(), name: set.name + ' (복사)', shareId: '' });
      S.save('setlists', copy);
      openArr = null;
      location.hash = '#/set/' + copy.id;
    } else if (act === 'delSet') {
      if (!confirm(`'${set.name}' 셋리스트를 삭제할까요?`)) return;
      try { if (set.shareId) await S.unshare(set); }
      catch (err) { toast('공유를 끄지 못해 삭제하지 않았습니다: ' + err.message); return; }
      S.remove('setlists', set.id);
      location.hash = '#/sets';
    } else if (act === 'share') {
      if (!S.enabled || !S.email()) { toast('공유하려면 설정에서 온라인 동기화에 로그인하세요.'); return; }
      try {
        const link = location.origin + location.pathname + '#/share/' + await S.share(set);
        render();
        try { await navigator.clipboard.writeText(link); toast('공유 링크를 복사했습니다.'); }
        catch (err) { prompt('이 링크를 복사하세요', link); }
      } catch (err) { toast('공유 실패: ' + err.message); }
    } else if (act === 'unshare') {
      try { await S.unshare(set); render(); toast('공유를 껐습니다.'); }
      catch (err) { toast('실패: ' + err.message); }
    } else if (act === 'syncNow') S.sync();
    else if (act === 'signOut') { S.signOut(); render(); }
    else if (act === 'export') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(S.exportData(), null, 2)], { type: 'application/json' }));
      a.download = 'setlist-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });

  app.addEventListener('input', (e) => {
    const t = e.target;
    const d = t.dataset;
    const { song, set } = current();
    if (t.id === 'q') {
      query = t.value;
      document.getElementById('results').innerHTML = route()[0] === 'sets' ? setRows() : songRows();
    } else if (t.id === 'pick') {
      app.querySelectorAll('.pick').forEach((p) => { p.hidden = !C.matches(p.dataset.text, t.value); });
    } else if (d.b && blocks) {
      const i = Number(t.closest('.block').dataset.i);
      if (blocks.own) blocks.own();
      blocks.get()[i][d.b] = d.b === 'bars' ? (Number(t.value) || null) : t.value;
      blocks.save();
    } else if (d.f) { song[d.f] = t.value; S.save('songs', song); }
    else if (d.k != null) { song.keywords[Number(d.k)] = t.value; S.save('songs', song); }
    else if (d.ins) { song.instruments[Number(t.closest('.ins').dataset.n)][d.ins] = t.value; S.save('songs', song); }
    else if (d.ment != null) { set.items[Number(d.ment)].ment = t.value; S.save('setlists', set); }
    else if (d.s) { set[d.s] = t.value; S.save('setlists', set); }
  });

  app.addEventListener('change', async (e) => {
    if (e.target.id !== 'import' || !e.target.files[0]) return;
    try {
      const n = S.importData(JSON.parse(await e.target.files[0].text()));
      toast(n + '개 항목을 가져왔습니다.');
    } catch (err) { toast('가져오기 실패: 올바른 백업 파일이 아닙니다.'); }
    e.target.value = '';
  });

  app.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.id !== 'login') return;
    try { await S.signIn(e.target.email.value, e.target.password.value); render(); }
    catch (err) { toast('로그인 실패: ' + err.message); }
  });

  /* 손잡이를 끌어 곡 순서 바꾸기 (마우스·터치 공통) */
  app.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('[data-drag]');
    if (!h) return;
    e.preventDefault();
    const from = Number(h.dataset.drag);
    const item = h.closest('.item');
    let to = from;
    item.classList.add('dragging');
    const move = (ev) => {
      const others = [...app.querySelectorAll('.items > .item')];
      to = others.findIndex((o) => ev.clientY < o.getBoundingClientRect().bottom);
      if (to < 0) to = others.length - 1;
      others.forEach((o, i) => o.classList.toggle('target', i === to && i !== from));
      if (ev.clientY < 80) window.scrollBy(0, -12);
      if (ev.clientY > window.innerHeight - 80) window.scrollBy(0, 12);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      app.querySelectorAll('.item').forEach((o) => o.classList.remove('dragging', 'target'));
      moveItem(current().set, from, to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });

  S.onChange((changed) => {
    const badge = document.getElementById('sync');
    if (badge) { badge.textContent = S.status.text; badge.className = S.status.error ? 'err' : ''; }
    // 입력 중이거나 공연 중에는 화면을 다시 그리지 않는다.
    const busy = prompter || /INPUT|TEXTAREA/.test(document.activeElement.tagName) || route()[0] === 'share';
    if (changed && !busy) render();
  });

  window.addEventListener('hashchange', () => {
    if (route()[0] !== 'set') openArr = null;
    query = route()[0] === 'song' || route()[0] === 'set' ? query : '';
    window.scrollTo(0, 0);
    render();
  });
  window.addEventListener('online', () => S.sync());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') S.sync(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
  render();
  S.sync();
})();
