/* 저장소: 항상 기기(localStorage)에 먼저 저장하고, Supabase가 설정되어 있으면 동기화한다. */
(function (root) {
  'use strict';

  const DB_KEY = 'setlist.db';
  const AUTH_KEY = 'setlist.auth';
  const cfg = root.APP_CONFIG || {};
  const enabled = !!(cfg.supabaseUrl && cfg.supabaseKey);
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };

  const db = read(DB_KEY, { songs: {}, setlists: {} });
  let auth = read(AUTH_KEY, null);
  let timer = null;
  let syncing = null;
  let again = false;
  const sharedCache = {};
  const listeners = [];
  const status = { text: enabled ? (auth ? '동기화 대기' : '로그인 필요') : '이 기기에만 저장', error: false };

  const emit = (changed) => listeners.forEach((f) => f(changed));
  const setStatus = (text, error) => { status.text = text; status.error = !!error; emit(false); };

  function persist() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); }
    catch (e) { setStatus('기기 저장 공간 부족: 백업 파일을 내보내세요', true); }
  }

  function save(kind, doc) {
    doc.updatedAt = Date.now();
    db[kind][doc.id] = doc;
    persist();
    schedule();
  }

  function remove(kind, id) {
    const doc = db[kind][id];
    if (!doc) return;
    doc.deleted = true;
    save(kind, doc);
  }

  const list = (kind) => Object.values(db[kind]).filter((d) => !d.deleted);

  function importData(data) {
    let n = 0;
    for (const kind of ['songs', 'setlists']) {
      for (const doc of data[kind] || []) {
        if (!doc || !doc.id) continue;
        const cur = db[kind][doc.id];
        if (!cur || cur.deleted || (doc.updatedAt || 0) > (cur.updatedAt || 0)) {
          if (cur && cur.deleted) doc.updatedAt = Date.now();
          db[kind][doc.id] = doc;
          n++;
        }
      }
    }
    persist();
    schedule();
    return n;
  }

  const exportData = () => ({ songs: list('songs'), setlists: list('setlists') });

  /* ---------- Supabase REST ---------- */
  async function call(path, opts, token) {
    const res = await fetch(cfg.supabaseUrl.replace(/\/$/, '') + path, Object.assign({}, opts, {
      headers: Object.assign({
        apikey: cfg.supabaseKey,
        'Content-Type': 'application/json',
      }, token ? { Authorization: 'Bearer ' + token } : {}, (opts || {}).headers || {}),
    }));
    const text = await res.text();
    const body = text ? JSON.parse(text) : null;
    if (!res.ok) throw new Error((body && (body.message || body.error_description || body.msg)) || res.status);
    return body;
  }

  function setAuth(a) {
    auth = a;
    if (a) localStorage.setItem(AUTH_KEY, JSON.stringify(a));
    else localStorage.removeItem(AUTH_KEY);
  }

  const toAuth = (r) => ({
    token: r.access_token, refresh: r.refresh_token,
    expires: Date.now() + (r.expires_in - 60) * 1000, email: r.user.email, userId: r.user.id,
  });

  async function signIn(email, password) {
    const r = await call('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) });
    setAuth(toAuth(r));
    await sync();
  }

  function signOut() { setAuth(null); setStatus('로그인 필요'); }

  async function token() {
    if (!auth) return null;
    if (Date.now() < auth.expires) return auth.token;
    const r = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: auth.refresh }) });
    setAuth(toAuth(r));
    return auth.token;
  }

  function schedule() {
    if (!enabled || !auth) return;
    clearTimeout(timer);
    timer = setTimeout(sync, 1200);
  }

  /* 문서 단위로 더 최근에 고친 쪽이 이긴다. */
  async function runSync() {
    const t = await token();
    const rows = await call('/rest/v1/docs?select=id,kind,data', {}, t);
    const remote = {};
    let changed = false;
    for (const r of rows) {
      remote[r.id] = r.data;
      const cur = db[r.kind][r.id];
      if (!cur || (r.data.updatedAt || 0) > (cur.updatedAt || 0)) { db[r.kind][r.id] = r.data; changed = true; }
    }
    const push = [];
    for (const kind of ['songs', 'setlists']) {
      for (const doc of Object.values(db[kind])) {
        if (!remote[doc.id] || (doc.updatedAt || 0) > (remote[doc.id].updatedAt || 0)) {
          push.push({ id: doc.id, kind, data: doc, owner: auth.userId });
        }
      }
    }
    if (push.length) {
      await call('/rest/v1/docs?on_conflict=owner,id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(push),
      }, t);
    }
    persist();
    await publishShares(t);
    return changed;
  }

  async function sync() {
    if (!enabled || !auth) return;
    if (syncing) { again = true; return syncing; }
    setStatus('동기화 중…');
    syncing = runSync()
      .then((changed) => { setStatus('동기화 완료'); if (changed) emit(true); })
      .catch((e) => setStatus(navigator.onLine ? '동기화 실패: ' + e.message : '오프라인 (기기에 저장됨)', true))
      .finally(() => { syncing = null; if (again) { again = false; schedule(); } });
    return syncing;
  }

  /* ---------- 공유 (보기 전용) ---------- */
  function sharePayload(sl) {
    const songs = sl.items.map((it) => db.songs[it.songId]).filter((s) => s && !s.deleted)
      .map((s) => Object.assign({}, s, { memo: '', check: '' }));
    return { setlist: sl, songs };
  }

  async function publishShares(t) {
    for (const sl of list('setlists')) {
      if (!sl.shareId) continue;
      const data = sharePayload(sl);
      const sig = JSON.stringify(data);
      if (sharedCache[sl.shareId] === sig) continue;
      await call('/rest/v1/shares?on_conflict=id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify([{ id: sl.shareId, owner: auth.userId, data }]),
      }, t);
      sharedCache[sl.shareId] = sig;
    }
  }

  async function share(sl) {
    if (!sl.shareId) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      sl.shareId = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    save('setlists', sl);
    clearTimeout(timer);
    await publishShares(await token());
    return sl.shareId;
  }

  async function unshare(sl) {
    await call('/rest/v1/shares?id=eq.' + encodeURIComponent(sl.shareId), { method: 'DELETE' }, await token());
    delete sharedCache[sl.shareId];
    sl.shareId = '';
    save('setlists', sl);
  }

  async function fetchShare(id) {
    const key = 'setlist.share.' + id;
    try {
      const data = await call('/rest/v1/rpc/get_share', { method: 'POST', body: JSON.stringify({ p_id: id }) });
      if (!data) { localStorage.removeItem(key); return null; }
      localStorage.setItem(key, JSON.stringify(data));
      return data;
    } catch (e) {
      const cached = read(key, null);
      if (cached) return cached;
      throw e;
    }
  }

  root.Store = {
    db, save, remove, list, importData, exportData, signIn, signOut, sync, share, unshare, fetchShare,
    enabled, status, email: () => auth && auth.email, onChange: (f) => listeners.push(f),
  };
})(window);
