// Nhắc việc: đồng bộ với máy chủ (khi có).
// App vẫn lưu mọi thứ trong trình duyệt như cũ. Khi trang được mở từ máy chủ Nhắc việc (.NET + SQL Server),
// file này lo thêm một việc: gửi các thay đổi lên máy chủ và nhận về thay đổi từ nơi khác.
//
// Cách làm, nói ngắn:
//  - Mỗi lần app lưu, ta so bản trước với bản sau rồi ghi "việc nào vừa thêm, sửa, xoá" vào một hàng chờ.
//  - Hàng chờ nằm trong bộ nhớ của trình duyệt. Mất mạng hay tắt máy cũng không mất: lần sau gửi tiếp.
//  - Máy chủ đánh số phiên bản (rev) cho dữ liệu. Ta gửi kèm số mình đang biết. Nếu máy chủ có bản mới hơn,
//    nó trả về toàn bộ dữ liệu và ta nhận lấy, nhưng chỉ khi hàng chờ đã trống, để không đè mất cái chưa gửi.
//
//  1. Phần tính toán thuần (có bài kiểm tra trong test.html)
//  2. Sổ ghi trong máy          3. Nói chuyện với máy chủ          4. Bật, tắt, hẹn giờ
(function (root) {
  'use strict';
  const KEY = 'nhac-viec:v1:sync', MAX_OPS = 200, WAITS = [3000, 10000, 30000, 60000];

  /* =====================================================================
     1. Phần tính toán thuần: không đụng mạng, không đụng bộ nhớ
     ===================================================================== */
  const parse = raw => { try { const s = JSON.parse(raw || '{}'); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; } };
  const list = x => (Array.isArray(x) ? x : []);
  const logKey = x => x.id + '|' + x.at;
  // Bản chữ của một việc, bỏ mốc "đã báo" (seen). Mốc này tự đổi mỗi khi app nhắc và được đồng bộ riêng,
  // để một lần chuông kêu ở máy này không bị coi là "vừa sửa việc" và đè lên thay đổi thật ở máy khác.
  const core = t => JSON.stringify(Object.assign({}, t, { seen: 0 }));

  // Sổ đồng bộ. tasks: mã việc -> [loại, số thứ tự]. Loại là add (thêm), put (sửa) hay del (xoá).
  // Số thứ tự tăng dần theo từng thay đổi, để biết thay đổi nào xảy ra sau khi một gói đã được gửi đi.
  const blank = () => ({ db: '', dev: '', rev: 0, n: 0, full: false, tasks: new Map(), seen: new Map(), log: new Map(), set: 0 });
  const size = q => q.tasks.size + q.seen.size + q.log.size + (q.set ? 1 : 0);

  // So hai bản dữ liệu (dạng chữ JSON), trả về những gì đã đổi.
  function diff(prevRaw, nextRaw) {
    const a = parse(prevRaw), b = parse(nextRaw), d = { add: [], put: [], del: [], seen: [], logAdd: [], logDel: [], set: false };
    const at = new Map(list(a.tasks).map(t => [t.id, t])), bt = new Map(list(b.tasks).map(t => [t.id, t]));
    for (const [id, t] of bt) {
      const old = at.get(id);
      if (!old) d.add.push(id);
      else if (core(old) !== core(t)) d.put.push(id);
      else if (old.seen !== t.seen) d.seen.push(id);
    }
    for (const id of at.keys()) if (!bt.has(id)) d.del.push(id);
    const al = new Set(list(a.log).map(logKey)), bl = new Set(list(b.log).map(logKey));
    for (const k of bl) if (!al.has(k)) d.logAdd.push(k);
    for (const k of al) if (!bl.has(k)) d.logDel.push(k);
    const sa = a.settings, sb = b.settings;
    d.set = Boolean(sa && sb) && (sa.allDay !== sb.allDay || sa.lead !== sb.lead);
    return d;
  }
  const empty = d => !d.add.length && !d.put.length && !d.del.length && !d.seen.length && !d.logAdd.length && !d.logDel.length && !d.set;

  // Ghi các thay đổi vào hàng chờ.
  function mark(q, d) {
    const up = () => ++q.n;
    // Thêm (kể cả thêm lại việc vừa xoá): máy chủ sẽ thêm mới, hoặc ghi đè nếu việc vẫn còn ở đó.
    for (const id of d.add) { q.tasks.set(id, ['add', up()]); q.seen.delete(id); }
    // Sửa một việc chưa kịp gửi lần nào thì vẫn là "thêm".
    for (const id of d.put) { const m = q.tasks.get(id); q.tasks.set(id, [m && m[0] === 'add' ? 'add' : 'put', up()]); q.seen.delete(id); }
    // Xoá luôn được ghi lại, kể cả với việc chưa kịp gửi: có thể gói "thêm" đang trên đường tới máy chủ.
    for (const id of d.del) { q.tasks.set(id, ['del', up()]); q.seen.delete(id); }
    // Mốc "đã báo": nếu việc đang chờ gửi cả cụm thì mốc đi kèm luôn, chỉ cần đánh lại số thứ tự.
    for (const id of d.seen) { const m = q.tasks.get(id); if (!m) q.seen.set(id, up()); else if (m[0] !== 'del') m[1] = up(); }
    for (const k of d.logAdd) q.log.set(k, ['add', up()]);
    for (const k of d.logDel) q.log.set(k, ['del', up()]);
    if (d.set) q.set = up();
    return q;
  }
  // Lần đầu gặp một cơ sở dữ liệu: coi mọi việc đang có trong máy là việc mới cần gửi lên.
  const markAll = (q, state) => mark(q, { add: list(state.tasks).map(t => t.id), put: [], del: [], seen: [], logAdd: list(state.log).map(logKey), logDel: [], set: false });

  // Soạn gói gửi đi: lấy tối đa `max` mục có số thứ tự nhỏ nhất. `upto` là số thứ tự lớn nhất đã lấy.
  function build(q, state, max) {
    const tasks = new Map(list(state.tasks).map(t => [t.id, t])), logs = new Map(list(state.log).map(x => [logKey(x), x]));
    const items = [];
    for (const [id, m] of q.tasks) items.push([m[1], 't', id]);
    for (const [id, seq] of q.seen) items.push([seq, 's', id]);
    for (const [k, m] of q.log) items.push([m[1], 'l', k]);
    if (q.set) items.push([q.set, 'c', '']);
    items.sort((x, y) => x[0] - y[0]);
    const take = items.slice(0, max || MAX_OPS), ops = { add: [], put: [], del: [], seen: [], logAdd: [], logDel: [], settings: null };
    let upto = 0;
    for (const [seq, kind, key] of take) {
      upto = seq;
      if (kind === 't') { const m = q.tasks.get(key)[0], t = tasks.get(key); if (m === 'del' || !t) ops.del.push(key); else ops[m].push(t); }
      else if (kind === 's') { const t = tasks.get(key); if (t) ops.seen.push({ id: key, at: t.seen }); }
      else if (kind === 'l') {
        const m = q.log.get(key)[0], x = logs.get(key), i = key.lastIndexOf('|');
        if (m === 'del') ops.logDel.push({ id: key.slice(0, i), at: Number(key.slice(i + 1)) });
        else if (x) ops.logAdd.push({ id: x.id, title: x.title, at: x.at });
      } else if (state.settings) ops.settings = { allDay: state.settings.allDay, lead: state.settings.lead };
    }
    return { ops, upto, count: take.length };
  }
  // Máy chủ đã nhận mọi mục tới số thứ tự `upto`: gạch chúng khỏi hàng chờ.
  // Mục nào người dùng đổi tiếp trong lúc gói đang đi (số thứ tự lớn hơn) thì ở lại, lần sau gửi.
  function settle(q, upto) {
    for (const [id, m] of q.tasks) if (m[1] <= upto) q.tasks.delete(id);
    for (const [id, seq] of q.seen) if (seq <= upto) q.seen.delete(id);
    for (const [k, m] of q.log) if (m[1] <= upto) q.log.delete(k);
    if (q.set && q.set <= upto) q.set = 0;
    return q;
  }

  /* =====================================================================
     2. Sổ ghi trong máy
     ===================================================================== */
  let opts = null, on = false, auto = true, busy = false, timer = 0, error = '', lastOk = 0, fails = 0;
  const store = () => (opts && opts.store) || root.localStorage;
  const KINDS = ['add', 'put', 'del'];
  const pairs = (x, ok) => new Map(list(x).filter(e => Array.isArray(e) && typeof e[0] === 'string' && ok(e[1])));
  const isMark = m => Array.isArray(m) && KINDS.includes(m[0]) && Number.isFinite(m[1]);
  function loadRec() {
    const r = blank();
    try {
      const s = JSON.parse(store().getItem(KEY) || 'null');
      if (s && typeof s === 'object') {
        if (typeof s.db === 'string') r.db = s.db;
        if (typeof s.dev === 'string') r.dev = s.dev;
        if (Number.isFinite(s.rev)) r.rev = s.rev;
        if (Number.isFinite(s.n)) r.n = s.n;
        if (Number.isFinite(s.set)) r.set = s.set;
        r.full = s.full === true;
        r.tasks = pairs(s.tasks, isMark); r.seen = pairs(s.seen, Number.isFinite); r.log = pairs(s.log, isMark);
      }
    } catch (e) { /* sổ hỏng hoặc bộ nhớ bị chặn: coi như chưa có */ }
    return r;
  }
  function saveRec(r) {
    try { store().setItem(KEY, JSON.stringify({ v: 1, db: r.db, dev: r.dev, rev: r.rev, n: r.n, full: r.full, set: r.set, tasks: [...r.tasks], seen: [...r.seen], log: [...r.log] })); return true; } catch (e) { return false; }
  }
  // Mã riêng của trình duyệt này, để máy chủ biết thay đổi nào do chính nó gửi.
  function newId() {
    const a = new Uint8Array(12);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(a); else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return 'd' + [...a].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  /* =====================================================================
     3. Nói chuyện với máy chủ
     ===================================================================== */
  class SyncError extends Error {}
  async function post(body) {
    const doFetch = opts.fetch || root.fetch.bind(root);
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 15000);
    try {
      let res = null, data = null;
      // Dòng x-requested-with là "chữ ký" của app: máy chủ từ chối mọi yêu cầu ghi không có nó.
      try { res = await doFetch(opts.base + 'sync', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'nhac-viec' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'same-origin', signal: ctrl.signal }); }
      catch (e) { throw new SyncError(root.navigator && root.navigator.onLine === false ? 'máy đang không có mạng' : 'không gọi được máy chủ'); }
      try { data = await res.json(); } catch (e) { /* không phải JSON */ }
      if (!res.ok) throw new SyncError(res.status === 503 ? 'máy chủ chưa nối được cơ sở dữ liệu' : 'máy chủ báo lỗi ' + res.status);
      if (!data || typeof data.db !== 'string' || !Number.isFinite(data.rev)) throw new SyncError('máy chủ trả lời không đúng dạng');
      return data;
    } finally { clearTimeout(t); }
  }
  // Nhận bản của máy chủ. Chỉ nhận khi hàng chờ trống: còn thay đổi chưa gửi mà nhận thì sẽ đè mất chúng.
  function take(res) {
    if (size(loadRec()) || !res.data) return false;
    opts.adopt(res.data);   // app lưu bản mới; cái gì máy này còn mới hơn thì app tự báo lại qua saved()
    const rec = loadRec();  // đọc lại, vì saved() có thể vừa ghi thêm vào sổ
    rec.rev = res.rev; rec.full = false;
    saveRec(rec);
    return true;
  }
  // Một lượt gửi và nhận. Trả về true nếu còn việc phải làm tiếp ngay.
  async function once() {
    const rec = loadRec();
    if (!rec.dev) { rec.dev = newId(); saveRec(rec); }
    const pack = build(rec, opts.read(), MAX_OPS);
    const res = await post({ db: rec.db, dev: rec.dev, rev: rec.rev, full: rec.full, ops: pack.ops });

    if (res.reset) {
      // Lần đầu trình duyệt này gặp cơ sở dữ liệu này. Máy chủ chưa ghi gì. Mọi việc đang có trong máy được coi
      // là việc mới: vòng sau gửi lên, máy chủ gộp với cái nó đang có rồi trả về bản đầy đủ.
      const fresh = blank();
      fresh.dev = rec.dev; fresh.db = res.db; fresh.rev = res.rev; fresh.full = true;
      markAll(fresh, opts.read());
      // Máy chủ chưa có cài đặt chung nào (cơ sở dữ liệu mới tinh): lấy cài đặt của máy này làm khởi đầu.
      if (res.data && res.data.settings && !Object.keys(res.data.settings).length) fresh.set = ++fresh.n;
      saveRec(fresh);
      if (size(fresh)) return true;
      take(res);
      return size(loadRec()) > 0;
    }

    const cur = loadRec();   // đọc lại: trong lúc chờ máy chủ, người dùng có thể đã đổi thêm
    if (cur.db !== rec.db) return true;
    settle(cur, pack.upto);
    // Máy chủ bỏ qua vài thay đổi vì nơi khác đã sửa các việc đó trước: báo cho người dùng biết.
    if (res.skipped && res.skipped.length && opts.lost) opts.lost(res.skipped.length);
    if (res.data) { saveRec(cur); if (!take(res)) return true; }   // chưa nhận được thì gửi nốt phần còn chờ, rồi máy chủ trả lại bản đầy đủ
    else if (pack.count || cur.rev !== res.rev) { cur.rev = res.rev; saveRec(cur); }
    return size(loadRec()) > 0;
  }
  async function loop() {
    if (busy) return;
    busy = true;
    try {
      let more = true;
      for (let i = 0; i < 20 && more; i++) more = await once();
      error = ''; fails = 0; lastOk = Date.now();
      if (more && auto) soon(1000);
    } catch (e) {
      error = e instanceof SyncError ? e.message : 'có lỗi khi đồng bộ';
      fails++;
      if (auto) soon(WAITS[Math.min(fails, WAITS.length) - 1]);   // thử lại, mỗi lần chờ lâu hơn một chút
    } finally { busy = false; tell(); }
  }

  /* =====================================================================
     4. Bật, tắt, hẹn giờ
     ===================================================================== */
  const tell = () => { if (opts && opts.changed) opts.changed(); };
  function soon(ms) { clearTimeout(timer); timer = setTimeout(run, ms == null ? 400 : ms); }
  // Nhiều thẻ cùng mở thì mỗi lúc chỉ một thẻ nói chuyện với máy chủ. Thẻ khác chờ rồi thử lại.
  function run() {
    if (!on) return Promise.resolve();
    const locks = root.navigator && root.navigator.locks;
    if (!locks || !auto) return loop();
    return locks.request(KEY, { ifAvailable: true }, lock => (lock ? loop() : soon(1500)));
  }
  // App gọi sau mỗi lần lưu, đưa bản trước và bản sau (dạng chữ JSON).
  function saved(prevRaw, nextRaw) {
    const rec = loadRec();
    if (!rec.db) return;   // trình duyệt này chưa từng nối máy chủ nào: không có gì phải ghi sổ
    const d = diff(prevRaw, nextRaw);
    if (empty(d)) return;
    mark(rec, d); saveRec(rec);
    if (on && auto) soon(400);
    tell();
  }
  // o: { base, read, adopt, changed, lost }. base là địa chỉ API, ví dụ 'api/'. Không có base thì không làm gì.
  // Bài kiểm tra đưa thêm fetch, store giả và auto: false (không hẹn giờ, không nghe sự kiện).
  function start(o) {
    opts = o || {}; on = Boolean(opts.base); auto = opts.auto !== false;
    busy = false; error = ''; fails = 0; lastOk = 0;
    if (!on || !auto) return;
    soon(0);
    root.setInterval(() => { if (root.document.visibilityState === 'visible') run(); }, 30000);   // hỏi máy chủ xem có gì mới
    root.addEventListener('online', () => soon(200));
    root.addEventListener('focus', () => soon(200));
    root.document.addEventListener('visibilitychange', () => { if (root.document.visibilityState === 'visible') soon(200); });
  }
  const status = () => ({ on, pending: on ? size(loadRec()) : 0, error, at: lastOk });

  root.Sync = { KEY, start, saved, status, now: () => soon(0), flush: loop, blank, size, diff, mark, markAll, build, settle };
})(typeof window !== 'undefined' ? window : globalThis);
