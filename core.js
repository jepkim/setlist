/* 화면과 무관한 순수 로직: 가사 파싱, 검색, 프롬프터 페이지 구성, 음성 매칭 */
(function (root) {
  'use strict';

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const lines = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);

  function newSection(label, text, bars) {
    return { id: uid(), label: label || 'Verse', text: text || '', bars: bars || null };
  }

  function newSong(init) {
    return Object.assign({
      id: uid(), title: '', artist: '', origBpm: '', arrBpm: '', origKey: '', arrKey: '',
      beats: 4, summary: '', keywords: ['', '', ''], instruments: [], youtube: '',
      memo: '', check: '', sections: [], updatedAt: Date.now(), deleted: false,
    }, init || {});
  }

  function newSetlist(init) {
    return Object.assign({
      id: uid(), name: '새 셋리스트', date: '', items: [], closingMent: '',
      shareId: '', updatedAt: Date.now(), deleted: false,
    }, init || {});
  }

  /* "[verse 1]" 표시를 기준으로 나눈다. 표시가 없으면 빈 줄 기준. */
  function parseLyrics(raw) {
    const src = String(raw || '').replace(/\r/g, '');
    const hasMarker = /^\s*\[[^\]]+\]\s*$/m.test(src);
    if (!hasMarker) {
      return src.split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean)
        .map((c, i) => newSection('Part ' + (i + 1), c));
    }
    const out = [];
    let cur = null;
    for (const line of src.split('\n')) {
      const m = line.match(/^\s*\[([^\]]+)\]\s*$/);
      if (m) { cur = newSection(m[1].trim(), ''); out.push(cur); continue; }
      if (!cur) { if (!line.trim()) continue; cur = newSection('Part 1', ''); out.push(cur); }
      cur.text += line + '\n';
    }
    out.forEach((s) => { s.text = s.text.trim(); });
    return out;
  }

  const barsOf = (sec) => Number(sec.bars) > 0 ? Number(sec.bars) : (lines(sec.text).length * 2 || 4);

  /* cursor가 있는 줄의 앞에서 둘로 나눈다. 애매하면 절반. */
  function splitSection(sec, cursor) {
    const all = String(sec.text || '').split('\n');
    let at = String(sec.text || '').slice(0, cursor || 0).split('\n').length - 1;
    if (at <= 0 || at >= all.length) at = Math.ceil(all.length / 2);
    if (at >= all.length) return null;
    const a = all.slice(0, at).join('\n').trim();
    const b = all.slice(at).join('\n').trim();
    if (!a || !b) return null;
    const total = barsOf(sec);
    const aBars = Math.max(1, Math.round(total * lines(a).length / (lines(a).length + lines(b).length)));
    const keep = Number(sec.bars) > 0;
    return [
      newSection(sec.label + ' (1/2)', a, keep ? aBars : null),
      newSection(sec.label + ' (2/2)', b, keep ? Math.max(1, total - aBars) : null),
    ];
  }

  function songText(s) {
    return [
      s.title, s.artist, s.origKey, s.arrKey, s.origBpm, s.arrBpm, s.summary,
      (s.keywords || []).join(' '), (s.instruments || []).map((i) => i.name + ' ' + (i.note || '')).join(' '),
      s.youtube, s.memo, s.check, (s.sections || []).map((x) => x.label + ' ' + x.text).join(' '),
    ].join(' \n ').toLowerCase();
  }

  function setlistText(sl, songs) {
    return [sl.name, sl.date, sl.closingMent].concat(sl.items.map((it) => {
      const s = songs[it.songId] || {};
      return [s.title, s.artist, it.ment, (it.sections || []).map((x) => x.label + ' ' + x.text).join(' ')].join(' ');
    })).join(' \n ').toLowerCase();
  }

  /* 띄어 쓴 모든 단어가 들어 있어야 일치 */
  const matches = (haystack, query) => query.toLowerCase().split(/\s+/).filter(Boolean)
    .every((w) => haystack.includes(w));

  function buildSlides(setlist, songs, perPage, full) {
    const slides = [];
    const items = setlist.items.filter((it) => songs[it.songId] && !songs[it.songId].deleted);
    items.forEach((it, i) => {
      const s = songs[it.songId];
      const base = { item: i, songId: s.id };
      if ((it.ment || '').trim()) slides.push(Object.assign({ type: 'ment', text: it.ment.trim() }, base));
      const secs = it.sections || s.sections || [];
      // 곡 전체 보기: 한 곡이 한 화면(스크롤)
      if (full && secs.length) {
        slides.push(Object.assign({ type: 'song', sections: secs.map((x) => ({ label: x.label, lines: lines(x.text) })) }, base));
        return;
      }
      slides.push(Object.assign({ type: 'title' }, base));
      secs.forEach((sec, si) => {
        const ls = lines(sec.text);
        const pages = Math.max(1, Math.ceil(ls.length / perPage));
        const size = Math.ceil(ls.length / pages) || 1;
        for (let p = 0; p < pages; p++) {
          const part = ls.slice(p * size, (p + 1) * size);
          slides.push(Object.assign({
            type: 'lyric', sec: si, label: sec.label, page: p + 1, pages, lines: part,
            bars: ls.length ? barsOf(sec) * part.length / ls.length : barsOf(sec),
          }, base));
        }
      });
    });
    if ((setlist.closingMent || '').trim()) {
      slides.push({ type: 'ment', item: items.length, songId: null, text: setlist.closingMent.trim() });
    }
    slides.push({ type: 'end', item: items.length, songId: null });
    return { slides, items };
  }

  /* 음성 매칭 단위: 한글은 글자, 그 외는 단어 */
  function units(text) {
    const t = String(text || '').toLowerCase().replace(/['’]/g, '');
    return t.match(/[가-힣]|[a-z0-9]+/g) || [];
  }

  function lcs(a, b) {
    const row = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      let diag = 0;
      for (let j = 1; j <= b.length; j++) {
        const up = row[j];
        row[j] = a[i - 1] === b[j - 1] ? diag + 1 : Math.max(row[j], row[j - 1]);
        diag = up;
      }
    }
    return row[b.length];
  }

  /* 들린 말의 끝부분에 현재 페이지 마지막 줄의 끝부분이 있는가 */
  function heardLineEnd(heard, line) {
    const tail = units(line).slice(-6);
    if (tail.length < 2) return false;
    const recent = units(heard).slice(-(tail.length + 3));
    const need = tail.length <= 3 ? tail.length : Math.ceil(tail.length * 0.6);
    return lcs(tail, recent) >= need && recent.slice(-4).includes(tail[tail.length - 1]);
  }

  root.Core = {
    uid, clone, lines, newSection, newSong, newSetlist, parseLyrics, barsOf, splitSection,
    songText, setlistText, matches, buildSlides, units, heardLineEnd,
  };
})(window);
