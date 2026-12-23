// Nhắc việc: phần giao diện. Phép tính nằm ở logic.js, phần hiểu câu và gọi Claude nằm ở chat.js.
//  1. Đồ dùng chung, lưu dữ liệu     5. Hộp nhắc, chuông, thông báo
//  2. Chuyển trang, vẽ lại           6. Trợ lý
//  3. Các trang                      7. Cài đặt, sao lưu
//  4. Form thêm và sửa việc          8. Bắt sự kiện, khởi động
(function () {
  'use strict';
  const L = window.Logic, C = window.Chat, S = window.Sync || null;
  const KEY = 'nhac-viec:v1', OLD = KEY + ':truoc', BROKEN = KEY + ':hong', APP = 'Nhắc việc', BUILD = '4'; // sửa app thì tăng số này, và tăng cả CACHE trong sw.js

  /* =====================================================================
     1. Đồ dùng chung, lưu dữ liệu
     ===================================================================== */
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  // Mọi chữ do người dùng gõ đều đi qua esc() trước khi đưa vào HTML, để không ai chèn được mã lạ.
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const view = $('#view'), dlg = $('#dlg'), ringDlg = $('#ring');
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICON = {
    bell: svg('<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0"/>'),
    repeat: svg('<path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4"/>'),
    send: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
    prev: svg('<path d="M15 5l-7 7 7 7"/>'),
    next: svg('<path d="M9 5l7 7-7 7"/>'),
    down: svg('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>'),
    chart: svg('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
    star: '<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z"/></svg>'
  };

  let state = L.defaults();   // toàn bộ dữ liệu: việc, nhật ký, cài đặt
  let lastRaw = '';           // bản chữ (JSON) của lần lưu gần nhất, để biết có gì đổi không
  let startNote = '';         // lời báo hiện đầu trang khi dữ liệu có chuyện
  let canStore = true;
  let page = 'home';
  let rev = 0;                // tăng 1 sau mỗi lần dữ liệu đổi
  let undo = null;            // { raw, rev }: bản chụp ngay trước thay đổi gần nhất
  // rep: tháng đang xem ở trang Báo cáo; repDay: ngày đang chọn trên biểu đồ; repAll: đã bấm "xem cả danh sách" chưa.
  const ui = { month: '', day: '', filter: 'open', query: '', rep: '', repDay: '', repAll: false };
  const find = id => state.tasks.find(t => t.id === id);

  function read(key) { try { return localStorage.getItem(key); } catch (e) { canStore = false; return null; } }
  function load() {
    const now = Date.now(), raw = read(KEY);
    if (raw) {
      try { state = L.cleanState(JSON.parse(raw), now); lastRaw = raw; return; } catch (e) {
        try { localStorage.setItem(BROKEN, raw); } catch (e2) { /* bộ nhớ đầy */ }
      }
      try {
        const old = read(OLD);
        if (old) { state = L.cleanState(JSON.parse(old), now); startNote = 'Dữ liệu trong máy bị lỗi nên app đã lấy lại bản lưu ngay trước đó. Bạn xem lại giúp mấy việc vừa ghi gần đây.'; return; }
      } catch (e) { /* bản trước cũng hỏng */ }
      startNote = 'Dữ liệu trong máy bị lỗi và không đọc lại được. App bắt đầu lại từ đầu, bản lỗi vẫn được giữ trong máy.';
    }
    state = L.defaults();
    if (!canStore) startNote = 'Trình duyệt đang chặn việc lưu dữ liệu (có thể do chế độ ẩn danh). Việc bạn ghi sẽ mất khi đóng trang.';
  }
  // Ghi xuống máy. Trả về bản chữ trước đó, hoặc null nếu không có gì đổi.
  function write() {
    const raw = JSON.stringify(state), prev = lastRaw;
    if (raw === prev) return null;
    try { if (prev) localStorage.setItem(OLD, prev); localStorage.setItem(KEY, raw); } catch (e) {
      if (canStore) { canStore = false; startNote = 'Không lưu được dữ liệu vào máy (bộ nhớ của trình duyệt đầy hoặc bị chặn). Hãy xuất file sao lưu trong Cài đặt.'; }
    }
    lastRaw = raw;
    return prev;
  }
  function save() { const prev = write(); if (prev !== null && S) S.saved(prev, lastRaw); }
  // Thẻ khác của cùng trình duyệt có thể vừa đổi dữ liệu. Đọc lại nếu bản trong máy khác bản đang cầm.
  function syncFromStorage() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { return false; }
    if (!raw || raw === lastRaw) return false;
    try { state = L.cleanState(JSON.parse(raw), Date.now()); lastRaw = raw; undo = null; return true; } catch (e) { return false; }
  }
  // Mọi thay đổi dữ liệu đều đi qua đây: đọc bản mới nhất, chụp lại để hoàn tác, đổi, lưu, vẽ lại.
  // Trả về true nếu dữ liệu có đổi thật.
  function change(fn, undoable) {
    syncFromStorage();
    const before = JSON.stringify(state);
    fn();
    if (JSON.stringify(state) === before) return false;
    rev++;
    undo = undoable ? { raw: before, rev } : null;
    save(); refresh(); arm();
    return true;
  }
  function undoLast() {
    if (!undo) return;
    const u = undo;
    undo = null;
    syncFromStorage();
    const old = L.cleanState(JSON.parse(u.raw), Date.now());
    // Mốc "đã báo" giữ bản mới hơn, để hoàn tác xong app không báo lại lời nhắc cũ.
    const seen = new Map(state.tasks.map(t => [t.id, t.seen]));
    for (const t of old.tasks) if (seen.has(t.id)) t.seen = Math.max(t.seen, seen.get(t.id));
    state = old; rev++;
    for (const m of talk.msgs) { if (m.rev === u.rev) m.undone = true; if (m.delRev === u.rev) m.delUndone = true; }
    save(); refresh(); arm();
    toast('Đã hoàn tác.');
  }

  let toastTimer = 0;
  function toast(msg, withUndo) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${withUndo && undo ? '<button type="button" data-act="undo">Hoàn tác</button>' : ''}`;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), withUndo && undo ? 7000 : 3600);
  }
  // Hộp hỏi lại trước một việc khó quay lui. Trả về lời hứa (Promise): true nếu người dùng đồng ý.
  let askDone = null, askYes = false;
  // Báo kết quả cho nơi đang chờ hộp hỏi. Gọi thừa cũng không sao: lần sau không còn ai chờ.
  function answerAsk() { if (askDone) { const done = askDone; askDone = null; done(askYes); } }
  function confirmBox(o) {
    return new Promise(done => {
      askDone = done; askYes = false;
      dlg.innerHTML = `<form method="dialog" id="confirm-form"><h2>${esc(o.title)}</h2><p class="dim">${esc(o.text)}</p><div class="actions"><button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary${o.danger ? ' warn' : ''}">${esc(o.yes)}</button></div></form>`;
      dlg.showModal();
    });
  }
  // Đưa một file cho người dùng. Điện thoại: mở bảng Chia sẻ để lưu vào Tệp (app cài trên iPhone không tải file
  // kiểu thường được). Máy tính: tải về. Trả về 'shared', 'saved', hoặc '' nếu người dùng đóng bảng Chia sẻ.
  async function giveFile(name, type, text) {
    const file = new File([text], name, { type });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return ''; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    return 'saved';
  }
  const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Điện thoại và máy tính bảng tạm dừng app web ngay khi nó rời màn hình, nên ở đó app chỉ nhắc được lúc đang hiện.
  const isPhone = () => isIOS() || /Android/i.test(navigator.userAgent);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // iPhone: mở trong Safari thì chưa phải app. Phải thêm vào Màn hình chính, và app ở đó giữ dữ liệu riêng.
  const iosHint = () => (isIOS() && !standalone() ? `<section class="card ask"><span class="ico">${ICON.down}</span><div class="grow"><b>Thêm vào Màn hình chính</b><small>Bấm nút Chia sẻ, chọn Thêm vào Màn hình chính, rồi mở app từ đó. Nên làm trước khi ghi việc: app ở Màn hình chính giữ dữ liệu riêng.</small></div></section>` : '');

  /* =====================================================================
     2. Chuyển trang, vẽ lại
     ===================================================================== */
  const TITLES = { home: 'Hôm nay', cal: 'Lịch', all: 'Tất cả', report: 'Báo cáo', chat: 'Trợ lý', settings: 'Cài đặt' };
  const cols = (cls, ...parts) => `<div class="cols ${cls}">${parts.map(p => `<div class="col">${p}</div>`).join('')}</div>`;
  let lastMin = 0, lastDay = '';

  function go(p) {
    // Mỗi lần mở Báo cáo từ trang khác thì bắt đầu ở tháng này.
    if (p === 'report' && page !== 'report') { ui.rep = L.dayOf(Date.now()).slice(0, 7); ui.repDay = ''; ui.repAll = false; }
    page = p;
    render(); enter();
    if (p === 'chat') {
      window.scrollTo(0, document.documentElement.scrollHeight);
      if (matchMedia('(pointer: fine)').matches) $('#say').focus({ preventScroll: true });
    } else { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
  }
  function enter() {
    view.classList.remove('enter');
    void view.offsetWidth; // buộc trình duyệt tính lại, để hiệu ứng chạy lại từ đầu
    view.classList.add('enter');
    clearTimeout(enter.t);
    enter.t = setTimeout(() => view.classList.remove('enter'), 1200);
  }
  function render() {
    const now = Date.now(), PAGES = { home: homePage, cal: calPage, all: allPage, report: reportPage, chat: chatPage, settings: settingsPage };
    lastMin = Math.floor(now / L.MIN); lastDay = L.dayOf(now);
    $('#title').textContent = TITLES[page];
    for (const b of $$('[data-go]')) { if (b.dataset.go === page) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    document.body.dataset.page = page;
    view.innerHTML = (startNote ? `<p class="note">${esc(startNote)}</p>` : '') + PAGES[page](now);
    if (page === 'chat') paintChat(false);
    badge(now);
  }
  // Vẽ lại sau khi dữ liệu đổi hoặc sang phút mới. Ô đang gõ dở thì không đụng tới.
  function refresh() {
    const now = Date.now(), a = document.activeElement;
    lastMin = Math.floor(now / L.MIN);
    if (ring.cur && ring.cur.id) { const t = find(ring.cur.id); if (!t || t.done) { ring.cur = null; ringShow(); } }
    if (page === 'all' && $('#results')) paintAll();
    else if (page === 'chat' && $('#msgs')) paintChat(false);
    else if (!(a && view.contains(a) && a.matches('input:not([type=checkbox]), select, textarea')) && !keyDraft()) keepFocus(render);
    badge(now);
  }
  // API key đã gõ vào ô nhưng chưa bấm Lưu: đừng vẽ lại trang Cài đặt, kẻo mất chữ vừa gõ.
  const keyDraft = () => page === 'settings' && Boolean(($('#ai-key') || {}).value);
  // Vẽ lại mà không làm bàn phím mất chỗ đang đứng.
  function focusKey(el) {
    if (!el || !view.contains(el)) return '';
    if (el.id) return '#' + el.id;
    const bits = [...el.attributes].filter(a => a.name.startsWith('data-')).map(a => `[${a.name}="${a.value.replace(/["\\]/g, '\\$&')}"]`).join('');
    return bits ? '#view ' + el.tagName.toLowerCase() + bits : '';
  }
  function keepFocus(fn) {
    const key = focusKey(document.activeElement);
    fn();
    const el = key ? $(key) : null;
    if (el && el !== document.activeElement) el.focus({ preventScroll: true });
  }
  // Số việc đang trễ hiện ở tên thẻ trình duyệt và trên biểu tượng app (nếu máy hỗ trợ).
  function badge(now) {
    const n = state.tasks.filter(t => L.isLate(t, now)).length;
    document.title = (n ? `(${n}) ` : '') + APP;
    try { if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch (e) { /* máy không hỗ trợ */ }
  }

  /* =====================================================================
     3. Các trang
     ===================================================================== */
  /* ---------- Một dòng việc ---------- */
  function metaHTML(t, now, o) {
    const today = L.dayOf(now);
    if (t.done) return `Xong ${L.clock(t.doneAt)}, ${esc(L.lower(L.dayName(L.dayOf(t.doneAt), today)))}`;
    const bits = [];
    if (t.date) {
      const day = L.dayName(t.date, today);
      bits.push(o.day === false ? (t.time || 'Cả ngày') : t.time ? `${t.time}, ${L.lower(day)}` : day);
      if (t.repeat !== 'none') bits.push(L.repeatText(t));
      if (t.lead) bits.push('báo ' + L.LEAD_NAMES[t.lead].toLowerCase());
    } else if (o.nodate !== false) bits.push('Chưa hẹn ngày');
    let html = esc(bits.join(' · '));
    const add = s => { html += (html ? ' · ' : '') + s; };
    if (L.isLate(t, now)) add(`<span class="bad">${esc(L.lateText(t, now))}</span>`);
    if (t.snooze > now) add(`báo lại lúc ${L.clock(t.snooze)}${L.dayOf(t.snooze) === today ? '' : ', ' + esc(L.lower(L.dayName(L.dayOf(t.snooze), today)))}`);
    return html;
  }
  function row(t, now, o) {
    o = o || {};
    const m = metaHTML(t, now, o), note = t.note ? t.note.trim().split('\n')[0] : '';
    return `<div class="task${L.isLate(t, now) ? ' is-late' : ''}${t.done ? ' done' : ''}">` +
      `<label class="tick"><input type="checkbox" data-act="done" data-id="${t.id}"${t.done ? ' checked' : ''} aria-label="${t.done ? 'Mở lại' : 'Đánh dấu xong'}: ${esc(t.title)}"></label>` +
      `<button class="body" data-act="edit" data-id="${t.id}"><b>${esc(t.title)}${t.star ? '<span class="sr"> (quan trọng)</span>' : ''}</b>${m ? `<span class="meta">${m}</span>` : ''}${note ? `<span class="meta clip">${esc(note)}</span>` : ''}</button>` +
      (t.star ? ICON.star : '') + '</div>';
  }
  // Một lần đã xong. Việc thường thì bỏ tích để mở lại được. Lần xong của việc lặp lại, và việc đã xong
  // mà người dùng đã dọn khỏi danh sách, thì chỉ còn dòng nhật ký để xem.
  function doneRow(d, now) {
    const t = d.task ? find(d.id) : null;
    if (t) return row(t, now);
    const src = find(d.id), rep = src && src.repeat !== 'none';
    return `<div class="task done"><label class="tick"><input type="checkbox" checked disabled aria-label="Đã xong: ${esc(d.title)}"></label><div class="body"><b>${esc(d.title)}</b><span class="meta">Xong ${L.clock(d.at)}${rep ? ' · việc lặp lại' : ''}</span></div></div>`;
  }
  // Lần lặp sắp tới của một việc, hiện ở trang Lịch. Chưa tới lượt nên không có ô tích.
  const ghostRow = t => `<div class="task"><span class="tick">${ICON.repeat}</span><button class="body" data-act="edit" data-id="${t.id}"><b>${esc(t.title)}</b><span class="meta">${esc([t.time || 'Cả ngày', L.repeatText(t)].join(' · '))}</span></button></div>`;
  // Danh sách có dòng tên ngày chen giữa.
  function grouped(list, now) {
    const today = L.dayOf(now);
    let last = '', html = '';
    for (const t of list) {
      if (t.date !== last) { last = t.date; html += `<p class="day">${esc(L.dayName(t.date, today))}</p>`; }
      html += row(t, now, { day: false });
    }
    return html;
  }

  /* ---------- Hôm nay ---------- */
  function ringSVG(done, total) {
    const len = 2 * Math.PI * 42, label = `${done}/${total}`;
    return `<svg class="ring" viewBox="0 0 100 100" role="img" aria-label="Đã xong ${done} trên ${total} việc hôm nay"><circle cx="50" cy="50" r="42"/><circle class="arc" cx="50" cy="50" r="42" transform="rotate(-90 50 50)" stroke-dasharray="${len.toFixed(1)}" stroke-dashoffset="${(len * (1 - done / total)).toFixed(1)}" style="--len:${len.toFixed(1)}"/><text x="50" y="58"${label.length > 3 ? ' class="long"' : ''}>${label}</text></svg>`;
  }
  // Trên iPhone không mời bật thông báo: app bị tạm dừng ngay khi rời màn hình nên thông báo không kịp hiện.
  const canAskNotify = () => !isIOS() && 'Notification' in window && Notification.permission === 'default' && !state.settings.asked;
  function homePage(now) {
    const today = L.dayOf(now), b = L.buckets(state.tasks, now), done = L.doneOn(state, today);
    const left = b.today.length, total = left + done.length, late = b.overdue.length, hour = new Date(now).getHours();
    const hello = hour < 11 ? 'Chào buổi sáng' : hour < 14 ? 'Chào buổi trưa' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
    let big, sub;
    if (!state.tasks.length) { big = 'Chưa có việc nào'; sub = 'Ghi việc đầu tiên để app nhắc bạn đúng giờ.'; }
    else if (left) { big = `Còn ${left} việc hôm nay`; sub = done.length ? `Đã xong ${done.length} trên ${total} việc.` : 'Chưa xong việc nào.'; }
    else if (total) { big = 'Xong hết việc hôm nay'; sub = `Đã xong ${total} việc.`; }
    else { big = 'Hôm nay chưa có việc'; sub = b.upcoming.length ? `Sắp tới có ${b.upcoming.length} việc.` : 'Thêm việc để app nhắc bạn.'; }
    if (late) sub += ` Có ${late} việc quá hạn.`;
    const up = L.nextUp(state, now), upDay = up ? L.dayOf(up.at) : '';
    const next = up ? `<button class="next" data-act="edit" data-id="${up.task.id}"><span class="when num">${L.clock(up.at)}</span><span class="what"><small>Tiếp theo${upDay === today ? '' : ' · ' + esc(L.lower(L.dayName(upDay, today)))}</small><b>${esc(up.task.title)}</b></span><span class="in">${esc(L.span(up.at - now))} nữa</span></button>` : '';
    const hero = `<section class="card hero"><div class="hero-main"><div><p class="hello">${hello} · ${esc(L.longDate(today))}</p><p class="big">${big}</p><p class="sub">${esc(sub)}</p></div>${total ? ringSVG(done.length, total) : ''}</div>${next}</section>`;
    const ask = canAskNotify() ? `<section class="card ask"><span class="ico">${ICON.bell}</span><div class="grow"><b>Bật thông báo</b><small>Để app nhắc được cả khi bạn đang xem cửa sổ khác.</small></div><div class="actions"><button class="btn" data-act="notify-later">Để sau</button><button class="btn primary" data-act="notify">Bật thông báo</button></div></section>` : '';
    if (!state.tasks.length) {
      return cols('c3', hero + iosHint() + ask,
        '<section class="card empty"><p>Bấm nút dưới đây để ghi việc. Hoặc mở Trợ lý và gõ một câu như “họp nhóm 9h sáng mai”.</p><div class="actions"><button class="btn primary" data-act="add">Thêm việc đầu tiên</button><button class="btn" data-go="chat">Mở Trợ lý</button></div></section>',
        '<section class="card set"><h2>Mẹo nhỏ</h2><ul class="list"><li><b>Gõ nhanh:</b> vào Trợ lý, gõ “mỗi tối 9h uống thuốc”.</li><li><b>Việc lặp lại:</b> khi thêm việc, chọn Hằng ngày, Hằng tuần hay Hằng tháng.</li><li><b>Báo trước:</b> để app nhắc sớm 15 phút hoặc 1 giờ.</li></ul></section>');
    }
    const lateCard = late ? `<section class="card late"><h2>Quá hạn <small>${late} việc</small></h2><div class="tasks">${b.overdue.map(t => row(t, now)).join('')}</div></section>` : '';
    const todayRows = b.today.map(t => row(t, now, { day: false })).join('') + done.map(d => doneRow(d, now)).join('');
    const todayCard = `<section class="card"><h2>Hôm nay${total ? ` <small>${left ? `còn ${left} việc` : 'xong hết'}</small>` : ''}</h2>${todayRows ? `<div class="tasks">${todayRows}</div>` : '<p class="none dim">Hôm nay chưa có việc nào.</p>'}<button class="btn soft wide" data-act="add">Thêm việc</button></section>`;
    const upList = b.upcoming.slice(0, 8);
    const upCard = `<section class="card"><h2>Sắp tới${b.upcoming.length ? ` <small>${b.upcoming.length} việc</small>` : ''}</h2>${upList.length ? `<div class="tasks">${grouped(upList, now)}</div>` : '<p class="none dim">Chưa có việc nào sắp tới.</p>'}${b.upcoming.length > upList.length ? `<button class="link" data-act="see">Xem cả ${b.upcoming.length} việc</button>` : ''}</section>`;
    const noCard = b.nodate.length ? `<section class="card"><h2>Chưa hẹn ngày <small>${b.nodate.length} việc</small></h2><div class="tasks">${b.nodate.slice(0, 6).map(t => row(t, now, { nodate: false })).join('')}</div>${b.nodate.length > 6 ? `<button class="link" data-act="see">Xem cả ${b.nodate.length} việc</button>` : ''}</section>` : '';
    // Lối vào trang Báo cáo. Trên điện thoại, trang này không có chỗ trên thanh dưới đáy.
    const monthDone = L.report(state, today.slice(0, 7), now).total;
    const repCard = `<button class="card ask go" data-go="report"><span class="ico">${ICON.chart}</span><span class="grow"><b>Báo cáo tháng ${Number(today.slice(5, 7))}</b><small>${monthDone ? `Tháng này đã xong ${monthDone} việc.` : 'Xem tháng này bạn đã làm được gì.'}</small></span>${ICON.next}</button>`;
    return cols('c3', hero + iosHint() + ask + lateCard, todayCard, upCard + noCard + repCard);
  }

  /* ---------- Lịch ---------- */
  function calPage(now) {
    const today = L.dayOf(now), [y, m] = ui.month.split('-').map(Number);
    const open = state.tasks.filter(t => !t.done && t.date), byTime = (a, b) => (a.time || '').localeCompare(b.time || '');
    const cells = L.monthGrid(ui.month).map(iso => {
      const list = open.filter(t => L.occursOn(t, iso)).sort(byTime), isLate = t => t.date === iso && L.isLate(t, now);
      const names = list.slice(0, 2).map(t => `<small${isLate(t) ? ' class="late"' : ''}>${t.time ? t.time + ' ' : ''}${esc(t.title)}</small>`).join('') + (list.length > 2 ? `<small class="more">+${list.length - 2} việc</small>` : '');
      const cls = (iso.slice(0, 7) !== ui.month ? 'out' : '') + (iso === today ? ' is-today' : '');
      return `<button data-act="cal-day" data-date="${iso}" class="${cls}" aria-pressed="${iso === ui.day}" aria-label="${esc(L.longDate(iso))}${list.length ? `, ${list.length} việc` : ''}"><span class="n">${Number(iso.slice(8))}</span><span class="dots${list.some(isLate) ? ' late' : ''}">${'<i></i>'.repeat(Math.min(3, list.length))}</span><span class="titles">${names}</span></button>`;
    }).join('');
    const cal = `<section class="card cal"><div class="cal-top"><button class="icon-btn" data-act="cal-move" data-n="-1" aria-label="Tháng trước">${ICON.prev}</button><button class="link" data-act="cal-today" title="Về hôm nay">Tháng ${m}, ${y}</button><button class="icon-btn" data-act="cal-move" data-n="1" aria-label="Tháng sau">${ICON.next}</button></div><div class="cal-head" aria-hidden="true">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(d => `<span>${d}</span>`).join('')}</div><div class="cal-grid">${cells}</div></section>`;
    const list = open.filter(t => L.occursOn(t, ui.day)).sort(byTime), real = list.filter(t => t.date === ui.day), ghost = list.filter(t => t.date !== ui.day);
    const rows = real.map(t => row(t, now, { day: false })).join('') + ghost.map(ghostRow).join('') + L.doneOn(state, ui.day).map(d => doneRow(d, now)).join('');
    const small = [ui.day === today ? 'hôm nay' : '', list.length ? list.length + ' việc' : ''].filter(Boolean).join(' · ');
    const panel = `<section class="card"><h2>${esc(L.longDate(ui.day))} <small>${small}</small></h2>${rows ? `<div class="tasks">${rows}</div>` : '<p class="none dim">Không có việc nào trong ngày này.</p>'}<button class="btn soft wide" data-act="add" data-date="${ui.day}">Thêm việc ngày này</button></section>`;
    return cols('c2 cal-cols', cal, panel);
  }

  /* ---------- Tất cả ---------- */
  const FILTERS = [['open', 'Chưa xong'], ['late', 'Quá hạn'], ['star', 'Quan trọng'], ['repeat', 'Lặp lại'], ['done', 'Đã xong']];
  const EMPTY = { late: 'Không có việc nào quá hạn.', star: 'Chưa có việc nào được đánh dấu quan trọng.', repeat: 'Chưa có việc lặp lại nào.', done: 'Chưa có việc nào xong.' };
  function lists(now) {
    const open = state.tasks.filter(t => !t.done).sort(L.byWhen);
    return { open, late: open.filter(t => L.isLate(t, now)), star: open.filter(t => t.star), repeat: open.filter(t => t.repeat !== 'none'), done: state.tasks.filter(t => t.done).sort((a, b) => b.doneAt - a.doneAt) };
  }
  // Khi đang tìm thì tìm trong mọi việc, nên không nút lọc nào sáng.
  function filtersHTML(now) {
    const all = lists(now), q = ui.query.trim();
    return FILTERS.map(([k, name]) => `<button data-act="filter" data-f="${k}" aria-pressed="${!q && ui.filter === k}">${name} <span class="num">${all[k].length}</span></button>`).join('');
  }
  function resultsHTML(now) {
    const all = lists(now), q = L.plain(ui.query.trim());
    const card = (cls, title, n, body, more) => (n ? `<section class="card${cls}"><h2>${title} <small>${n} việc</small></h2><div class="tasks">${body}</div>${more || ''}</section>` : '');
    if (q) {
      const hit = t => L.plain(t.title + ' ' + t.note).includes(q), found = all.open.filter(hit).concat(all.done.filter(hit));
      return found.length ? card('', 'Kết quả tìm', found.length, found.map(t => row(t, now)).join('')) : `<section class="card empty"><p>Không thấy việc nào có chữ “${esc(ui.query.trim())}”.</p></section>`;
    }
    if (ui.filter === 'open') {
      if (!all.open.length) return `<section class="card empty"><p>${state.tasks.length ? 'Không còn việc nào chưa xong.' : 'Chưa có việc nào.'}</p><div class="actions"><button class="btn primary" data-act="add">Thêm việc</button></div></section>`;
      const b = L.buckets(state.tasks, now);
      return card(' late', 'Quá hạn', b.overdue.length, b.overdue.map(t => row(t, now)).join('')) + card('', 'Hôm nay', b.today.length, b.today.map(t => row(t, now, { day: false })).join('')) +
        card('', 'Sắp tới', b.upcoming.length, grouped(b.upcoming, now)) + card('', 'Chưa hẹn ngày', b.nodate.length, b.nodate.map(t => row(t, now, { nodate: false })).join(''));
    }
    const list = all[ui.filter];
    if (!list.length) return `<section class="card empty"><p>${EMPTY[ui.filter]}</p></section>`;
    return card(ui.filter === 'late' ? ' late' : '', FILTERS.find(f => f[0] === ui.filter)[1], list.length, list.map(t => row(t, now)).join(''), ui.filter === 'done' ? '<button class="link" data-act="clear-done">Dọn các việc đã xong</button>' : '');
  }
  function allPage(now) {
    return cols('c2',
      `<input type="search" id="q" placeholder="Tìm việc" aria-label="Tìm việc" autocomplete="off" enterkeyhint="search" value="${esc(ui.query)}"><div class="filters" id="filters" role="group" aria-label="Lọc việc">${filtersHTML(now)}</div>`,
      `<div class="stacked" id="results">${resultsHTML(now)}</div>`);
  }
  function paintAll() {
    const now = Date.now();
    keepFocus(() => { $('#filters').innerHTML = filtersHTML(now); $('#results').innerHTML = resultsHTML(now); });
  }

  /* ---------- Báo cáo ---------- */
  // Một tháng nhìn lại: xong bao nhiêu việc, mỗi ngày mấy việc, làm những gì, còn việc nào dang dở.
  // Số liệu do L.report() tính từ việc đã xong và nhật ký, nên có máy chủ hay không cũng chạy như nhau.
  const REP_ROWS = 12; // mục "Đã làm được gì" hiện trước ngần này dòng
  // Điện thoại: mở bảng Chia sẻ để gửi báo cáo thẳng vào tin nhắn. Máy tính: chép vào bộ nhớ tạm.
  const canShareText = () => matchMedia('(pointer: coarse)').matches && typeof navigator.share === 'function';
  // Ngày đang chọn trên biểu đồ. Chưa chọn thì lấy hôm nay nếu hôm nay có việc xong, không thì ngày gần nhất có việc xong.
  function repPick(r, today) {
    if (ui.repDay.slice(0, 7) === r.ym) return ui.repDay;
    const busy = r.days.filter(d => d.n);
    return busy.some(d => d.iso === today) ? today : busy.length ? busy[busy.length - 1].iso : '';
  }
  // Biểu đồ cột. Mỗi cột là một nút: bấm vào thì bên dưới hiện các việc của ngày đó.
  function chartHTML(r, sel, today) {
    const top = L.axisTop(r.best ? r.best.n : 0), now = r.current ? Number(today.slice(8)) : 0;
    const bars = r.days.map((d, i) => {
      const day = i + 1, on = d.iso === sel;
      // Số dưới chân cột: ngày 1, các ngày chia hết cho 5, và hôm nay. Số nào đứng sát hôm nay thì nhường chỗ.
      const label = day === now || ((day === 1 || day % 5 === 0) && !(now && Math.abs(day - now) < 3));
      // Chỉ cột đang chọn nằm trong vòng phím Tab; từ đó dùng mũi tên trái, phải để sang cột khác (xem mục 8).
      return `<button data-act="rep-day" data-date="${d.iso}" data-n="${d.n}" aria-pressed="${on}" tabindex="${on ? 0 : -1}"${d.iso > today ? ' disabled' : ''} aria-label="${esc(L.longDate(d.iso))}: ${d.n ? d.n + ' việc đã xong' : 'không có việc nào xong'}">` +
        `<span class="bar">${on && d.n ? `<b>${d.n}</b>` : ''}${d.n ? `<i style="--f:${(d.n / top).toFixed(3)}"></i>` : ''}</span><span class="x${day === now ? ' now' : ''}">${label ? day : ''}</span></button>`;
    }).join('');
    const lines = [top, top / 2, 0].map(v => `<span style="bottom:${v / top * 100}%"><em>${v}</em></span>`).join('');
    return `<div class="chart" role="group" aria-label="Số việc xong theo từng ngày, tháng ${r.month} năm ${r.year}. Dùng mũi tên trái, phải để sang ngày khác."><div class="grid" aria-hidden="true">${lines}</div><div class="bars" style="--n:${r.days.length}">${bars}</div><div class="tip" id="rep-tip" hidden></div></div>`;
  }
  function reportPage(now) {
    const today = L.dayOf(now), r = L.report(state, ui.rep, now), last = Number(L.addMonth(r.ym, -1).slice(5));
    const nav = `<div class="rep-nav"><button class="icon-btn" data-act="rep-move" data-n="-1" aria-label="Tháng trước"${r.ym <= L.firstMonth(state, now) ? ' disabled' : ''}>${ICON.prev}</button><button class="link" data-act="rep-now" title="Về tháng này">Tháng ${r.month}, ${r.year}</button><button class="icon-btn" data-act="rep-move" data-n="1" aria-label="Tháng sau"${r.ym >= today.slice(0, 7) ? ' disabled' : ''}>${ICON.next}</button></div>`;
    let head, sub;
    if (r.total) {
      head = `<p class="rep-num">${r.total}</p><p class="rep-what">việc đã xong</p>`;
      // Chỉ so với tháng trước khi tháng này hơn. Tháng đang dở mà so "ít hơn" thì vừa sai vừa làm nản.
      sub = r.total > r.prev && r.prev ? `Nhiều hơn tháng ${last} là ${r.total - r.prev} việc.` : r.prev ? `Tháng ${last} xong ${r.prev} việc.` : '';
    } else {
      head = '<p class="big">Chưa có việc nào xong</p>';
      sub = r.current ? 'Tích xong một việc là báo cáo có số liệu ngay.' : 'Tháng này không có việc nào được ghi là xong.';
    }
    const tiles = [];
    if (r.total) tiles.push([r.active, 'ngày có việc xong'], [r.best.n, 'nhiều nhất một ngày']);
    if (r.total || r.open.length) tiles.push([r.open.length, 'việc chưa xong']);
    const hero = `<section class="card hero">${nav}<div>${head}${sub ? `<p class="sub">${sub}</p>` : ''}</div>${tiles.length ? `<div class="tiles">${tiles.map(([v, name]) => `<div><b>${v}</b><span>${name}</span></div>`).join('')}</div>` : ''}</section>`;
    const note = r.partial ? `<p class="hint">App chỉ giữ ${L.LOG_MAX} lần xong gần nhất, nên tháng này có thể thiếu số liệu.</p>` : '';

    let chart = '';
    if (r.total) {
      const sel = repPick(r, today), items = sel ? L.doneOn(state, sel) : [];
      const picked = !sel ? '' : `<p class="day">${esc(L.longDate(sel))}${sel === today ? ', hôm nay' : ''} · ${items.length ? items.length + ' việc' : 'không có việc nào xong'}</p>` +
        (items.length ? `<ul class="pairs">${items.map(d => `<li><b>${esc(d.title)}</b><span>${L.clock(d.at)}</span></li>`).join('')}</ul>` : '');
      chart = `<section class="card"><h2>Mỗi ngày xong mấy việc</h2>${chartHTML(r, sel, today)}${picked}</section>`;
    }
    const send = r.total || r.open.length ? `<button class="btn soft wide" data-act="rep-copy">${canShareText() ? 'Gửi báo cáo' : 'Sao chép báo cáo'}</button>` : '';

    const shown = ui.repAll ? r.groups : r.groups.slice(0, REP_ROWS);
    const doneCard = !r.total ? '' : `<section class="card"><h2>Đã làm được gì</h2><ul class="pairs">${shown.map(g => `<li><b>${esc(g.title)}</b><span>${g.n > 1 ? g.n + ' lần' : esc(L.lower(L.dayName(L.dayOf(g.at), today)))}</span></li>`).join('')}</ul>` +
      `${r.groups.length > shown.length ? `<button class="link" data-act="rep-all">Xem cả ${r.groups.length} dòng</button>` : ''}</section>`;
    const openCard = r.open.length
      ? `<section class="card"><h2>Chưa xong <small>${r.open.length} việc${r.late ? `, ${r.late} quá hạn` : ''}</small></h2><div class="tasks">${r.open.map(t => row(t, now)).join('')}</div></section>`
      : r.current && r.total ? '<section class="card"><h2>Chưa xong</h2><p class="none dim">Không còn việc nào của tháng này đang chờ.</p></section>' : '';
    // Thẻ nào không có gì thì bỏ hẳn, để trên màn hình rộng không có cột trống nằm giữa.
    return cols('c3', hero + note + chart + send, ...[doneCard, openCard].filter(Boolean));
  }
  // Chép một đoạn chữ vào bộ nhớ tạm. Trả về true nếu chép được.
  async function copyText(text) {
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* thử cách cũ ở dưới */ }
    const box = document.createElement('textarea');
    box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(box); box.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { /* trình duyệt không cho */ }
    box.remove();
    return ok;
  }
  // Máy không cho app tự chép (trình duyệt cũ, hoặc quyền bị chặn): hiện chữ ra để người dùng tự chọn rồi chép.
  function showText(title, text) {
    dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p class="dim">Máy không cho app tự chép. Bạn chọn hết chữ dưới đây rồi chép, sau đó dán vào tin nhắn hoặc email.</p><textarea id="rep-text" rows="12" readonly aria-label="${esc(title)}">${esc(text)}</textarea><div class="actions"><button type="button" class="btn primary" data-act="close">Đóng</button></div></form>`;
    dlg.showModal();
    const box = $('#rep-text');
    box.focus(); box.select();
  }
  // Ô chữ nhỏ trên biểu đồ: số việc và tên ngày của cột đang được rê chuột tới (hoặc bàn phím đang đứng).
  // Cột đang chọn thì không cần: số của nó đã hiện trên đầu cột, tên ngày hiện ngay dưới biểu đồ.
  function tip(el) {
    const box = $('#rep-tip');
    if (!box) return;
    if (!el || el.disabled || el.getAttribute('aria-pressed') === 'true') { box.hidden = true; return; }
    const n = Number(el.dataset.n), b = document.createElement('b'), s = document.createElement('span');
    b.textContent = n ? `${n} việc` : 'Không có việc xong';
    s.textContent = L.longDate(el.dataset.date);
    box.textContent = ''; box.append(b, s);
    box.hidden = false;
    // Đặt ô chữ ngay trên đầu cột (ngày không có việc thì trên chân cột), giữa cột, không tràn ra ngoài hai mép biểu đồ.
    const host = box.parentElement.getBoundingClientRect(), col = el.getBoundingClientRect();
    const topY = ($('i', el) || $('.x', el)).getBoundingClientRect().top - host.top;
    box.style.left = Math.max(0, Math.min(host.width - box.offsetWidth, col.left - host.left + col.width / 2 - box.offsetWidth / 2)) + 'px';
    box.style.top = (topY - box.offsetHeight - 8) + 'px';
  }

  /* =====================================================================
     4. Form thêm và sửa việc
     ===================================================================== */
  let form = null; // { id }: việc đang sửa, id = null là việc mới
  const REP_NAMES = { none: 'Không lặp lại', daily: 'Hằng ngày', weekdays: 'Thứ Hai đến thứ Sáu', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' };
  function openForm(id, preset) {
    const now = Date.now(), today = L.dayOf(now), t = id ? find(id) : null;
    if (id && !t) return;
    let d;
    if (t) d = { title: t.title, note: t.note, date: t.date, time: t.time, repeat: t.repeat, lead: t.lead, star: t.star };
    else {
      d = { title: '', note: '', date: L.isISO(preset) ? preset : today, time: '', repeat: 'none', lead: state.settings.lead, star: false };
      // Việc mới: gợi ý đầu giờ kế tiếp. Sau 23 giờ thì gợi ý ngày mai.
      if (!preset) { const h = new Date(now).getHours() + 1; if (h <= 23) d.time = pad(h) + ':00'; else d.date = L.addDays(today, 1); }
    }
    const opt = (list, cur, name) => list.map(v => `<option value="${v}"${v === cur ? ' selected' : ''}>${name(v)}</option>`).join('');
    const days = [['today', 'Hôm nay'], ['tomorrow', 'Ngày mai'], ['week', 'Tuần sau'], ['none', 'Không hẹn']].map(([k, n]) => `<button type="button" data-act="f-day" data-day="${k}" aria-pressed="false">${n}</button>`).join('');
    const extra = !t ? '' : (t.done ? '<button type="button" class="btn wide" data-act="reopen">Mở lại việc này</button>' : t.date ? '<button type="button" class="btn wide" data-act="ics-one">Thêm vào Lịch của máy</button>' : '') + '<button type="button" class="del" data-act="delete">Xoá việc này</button>';
    form = { id: t ? t.id : null };
    dlg.innerHTML = `<form method="dialog" id="task-form" novalidate>
      <div class="sheet-top"><button type="button" class="btn" data-act="close">Huỷ</button><h2>${t ? 'Sửa việc' : 'Việc mới'}</h2><button class="btn primary">Lưu</button></div>
      <label class="field"><span>Việc cần làm</span><input id="f-title" type="text" maxlength="200" autocomplete="off" enterkeyhint="done" placeholder="Ví dụ: Gọi cho mẹ" value="${esc(d.title)}"></label>
      <p class="err" id="f-err" role="alert"></p>
      <fieldset class="field"><legend>Ngày</legend><div class="chips" id="f-days">${days}</div><input id="f-date" type="date" aria-label="Chọn ngày khác" value="${d.date}"></fieldset>
      <div class="two">
        <div class="field"><div class="field-top"><label for="f-time">Giờ</label><button type="button" class="link" id="f-allday" data-act="f-allday">Bỏ giờ</button></div><input id="f-time" type="time" value="${d.time}"></div>
        <label class="field"><span>Báo trước</span><select id="f-lead">${opt(L.LEADS, d.lead, v => L.LEAD_NAMES[v])}</select></label>
      </div>
      <label class="field"><span>Lặp lại</span><select id="f-repeat">${opt(L.REPEATS, d.repeat, v => REP_NAMES[v])}</select></label>
      <p class="due" id="f-due" aria-live="polite"></p>
      <label class="switch"><span><b>Quan trọng</b><small>Gắn dấu sao để dễ tìm.</small></span><input id="f-star" type="checkbox"${d.star ? ' checked' : ''}></label>
      <label class="field"><span>Ghi chú</span><textarea id="f-note" rows="2" maxlength="2000" placeholder="Không bắt buộc">${esc(d.note)}</textarea></label>
      ${extra}</form>`;
    dlg.showModal();
    paintForm();
    fitNote();
    if (!t) $('#f-title').focus();
  }
  // Ô ghi chú tự cao theo chữ, để ghi chú nhiều dòng (ví dụ của file lịch học) đọc được ngay, không phải cuộn trong một ô hai dòng.
  // Chiều cao tối đa nằm ở styles.css; quá mức đó thì ô tự có thanh cuộn.
  function fitNote() {
    const el = $('#f-note');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = (el.scrollHeight + el.offsetHeight - el.clientHeight) + 'px';
  }
  function readForm() {
    const date = L.isISO($('#f-date').value) ? $('#f-date').value : '', time = $('#f-time').value;
    return { title: $('#f-title').value.trim(), note: $('#f-note').value, date, time: date && L.isTime(time) ? time : '', repeat: date ? $('#f-repeat').value : 'none', lead: Number($('#f-lead').value), star: $('#f-star').checked };
  }
  // Mỗi lần người dùng đổi gì trong form: tô nút ngày, khoá các ô chưa dùng được, và viết câu "sẽ nhắc lúc nào".
  function paintForm() {
    if (!form || !$('#task-form')) return;
    const f = readForm(), now = Date.now(), today = L.dayOf(now), has = !!f.date, old = form.id ? find(form.id) : null;
    const key = !has ? 'none' : f.date === today ? 'today' : f.date === L.addDays(today, 1) ? 'tomorrow' : f.date === L.addDays(today, 7) ? 'week' : '';
    for (const b of $$('#f-days button')) b.setAttribute('aria-pressed', String(b.dataset.day === key));
    for (const id of ['f-time', 'f-lead', 'f-repeat']) $('#' + id).disabled = !has;
    $('#f-allday').hidden = !f.time;
    const anchor = has ? (old && old.date === f.date && old.anchor ? old.anchor : Number(f.date.slice(8))) : 0;
    for (const o of $('#f-repeat').options) o.textContent = has && ['weekly', 'monthly', 'yearly'].includes(o.value) ? L.repeatText({ date: f.date, repeat: o.value, anchor }) : REP_NAMES[o.value];
    const s = old && old.done ? { text: 'Việc này đã xong nên app không nhắc nữa.', warn: false } : L.summary(f, now, state.settings), due = $('#f-due');
    due.textContent = s.text;
    due.classList.toggle('warn', s.warn);
  }
  function saveForm() {
    const f = readForm(), now = Date.now(), id = form && form.id;
    if (!f.title) { $('#f-err').textContent = 'Hãy gõ tên việc.'; $('#f-title').focus(); return; }
    if (id && !find(id)) { dlg.close(); toast('Việc này đã bị xoá ở nơi khác.'); return; }
    dlg.close();
    if (id) toast('Đã lưu.', change(() => { L.edit(find(id), f, now); }, true));
    else {
      change(() => { const t = L.cleanTask(Object.assign({}, f, { created: now, seen: now }), now); if (t) state.tasks.push(t); }, true);
      toast(f.date ? 'Đã thêm việc.' : 'Đã thêm việc, chưa hẹn ngày.', true);
    }
  }
  const going = new Set(); // việc vừa được tích, đang chờ hiệu ứng gạch tên
  function toggleDone(el) {
    const id = el.dataset.id, t = find(id);
    if (!t) return;
    if (t.done) { toast('Đã mở lại việc.', change(() => L.reopen(state, id), true)); return; }
    if (going.has(id)) { el.checked = true; return; }
    going.add(id);
    const rowEl = el.closest('.task');
    if (rowEl) rowEl.classList.add('going');
    setTimeout(() => { going.delete(id); finishTask(id); }, 320);
  }
  function finishTask(id) {
    const now = Date.now();
    let out = null;
    if (!change(() => { out = L.complete(state, id, now); }, true) || !out) return false;
    clearNote(id);
    toast(out.next ? `Đã xong. Lần tới: ${L.lower(L.dayName(out.next, L.dayOf(now)))}.` : 'Đã xong.', true);
    return true;
  }
  function snoozeTask(id, min) {
    const now = Date.now(), until = now + min * L.MIN;
    if (change(() => L.snooze(state, id, until, now))) toast(`Sẽ báo lại lúc ${L.clock(until)}.`);
  }
  const slug = s => L.plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'viec';

  /* =====================================================================
     5. Hộp nhắc, chuông, thông báo
     App chỉ nhắc được khi đang mở (một thẻ trình duyệt, đang thu nhỏ, hoặc đã cài).
     Cứ tối đa 20 giây app xem một lần, và hẹn giờ thức dậy đúng lúc có lời nhắc kế tiếp.
     ===================================================================== */
  const ring = { queue: [], cur: null }; // hàng chờ các lời nhắc, và lời nhắc đang hiện
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel(KEY) : null; // kênh nói chuyện giữa các thẻ của app
  let timer = 0, audio = null;

  function unlockAudio() {
    // Trình duyệt chỉ cho phát tiếng sau khi người dùng đã chạm hoặc gõ vào trang. iPhone còn tạm dừng tiếng mỗi lần
    // app rời màn hình, nên lần chạm nào app cũng xin chạy lại, kèm một tiếng câm để iPhone mở khoá hẳn.
    try {
      const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
      audio = audio || new A();
      if (audio.state === 'running') return;
      const p = audio.resume(); if (p && p.catch) p.catch(() => {});
      const src = audio.createBufferSource(); src.buffer = audio.createBuffer(1, 1, 22050); src.connect(audio.destination); src.start(0);
    } catch (e) { /* không có tiếng cũng không sao */ }
  }
  // Ba nốt "ting ting ting".
  function ding() {
    const t0 = audio.currentTime + 0.03;
    [880, 1174.66, 1318.5].forEach((hz, i) => {
      const osc = audio.createOscillator(), gain = audio.createGain(), t = t0 + i * 0.17;
      osc.type = 'sine'; osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      osc.connect(gain); gain.connect(audio.destination);
      osc.start(t); osc.stop(t + 0.65);
    });
  }
  // Kêu chuông. Trả về true nếu kêu được ngay.
  function chime() {
    if (!state.settings.sound || !audio) return false;
    try {
      if (audio.state === 'running') { ding(); return true; }
      // Tiếng đang bị tạm dừng: xin chạy lại. Được ngay thì kêu; không thì bỏ qua, để tiếng không dồn lại rồi kêu muộn.
      const asked = Date.now(), p = audio.resume();
      if (p && p.then) p.then(() => { if (audio.state === 'running' && Date.now() - asked < 1500) ding(); }).catch(() => {});
    } catch (e) { /* không có tiếng cũng không sao */ }
    return false;
  }
  // Thông báo của hệ điều hành, hiện được cả khi người dùng đang ở cửa sổ khác.
  async function note(title, body, tag, id) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opt = { body, tag, renotify: true, requireInteraction: true, icon: 'icons/icon-192.png', lang: 'vi', data: { id } };
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg && reg.active) { await reg.showNotification(title, Object.assign({ actions: id ? [{ action: 'done', title: 'Xong' }, { action: 'snooze', title: '10 phút nữa' }] : [] }, opt)); return; }
    } catch (e) { /* thử cách thường ở dưới */ }
    try { const n = new Notification(title, opt); n.onclick = () => { window.focus(); n.close(); }; } catch (e) { /* trình duyệt không cho */ }
  }
  function clearNote(id) {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistration().then(reg => (reg ? reg.getNotifications({ tag: 'viec-' + id }) : [])).then(list => { for (const n of list) n.close(); }).catch(() => {});
  }
  function kindText(r, t, now) {
    const due = L.dueAt(t, state.settings);
    if (r.kind === 'snooze') return 'Báo lại';
    return due !== null && due > now ? `Sắp đến giờ · còn ${L.span(due - now)}` : 'Đến giờ';
  }
  const whenText = (t, now) => (t.date ? [`${t.time || 'Cả ngày'}, ${L.lower(L.dayName(t.date, L.dayOf(now)))}`, L.repeatText(t)].filter(Boolean).join(' · ') : '');
  const missedItems = r => r.list.map(x => ({ t: find(x.id), at: x.at })).filter(x => x.t && !x.t.done);

  function ringHTML(r, now) {
    const more = ring.queue.length ? `<p class="dim small center">Còn ${ring.queue.length} lời nhắc nữa.</p>` : '', today = L.dayOf(now);
    if (r.kind === 'test') return `<form method="dialog"><div class="bell">${ICON.bell}</div><p class="kind">Nhắc thử</p><h2 id="ring-title">Lời nhắc sẽ hiện như thế này</h2><p class="when">${isPhone() ? 'Kèm ba tiếng chuông, nếu máy không để im lặng. Điện thoại chỉ nhắc khi app đang hiện trên màn hình.' : 'Nếu đã bật thông báo và bạn đang ở cửa sổ khác, máy sẽ hiện thêm một thông báo.'}</p><button type="button" class="btn primary wide" data-act="ring-later">Đã rõ</button>${more}</form>`;
    if (r.kind === 'missed') {
      const items = missedItems(r);
      return `<form method="dialog"><div class="bell quiet">${ICON.bell}</div><p class="kind">Lúc app không mở</p><h2 id="ring-title">Bạn đã lỡ ${items.length} lời nhắc</h2><ul class="missed">${items.slice(0, 6).map(x => `<li><b>${esc(x.t.title)}</b><span>${L.clock(x.at)}, ${esc(L.lower(L.dayName(L.dayOf(x.at), today)))}</span></li>`).join('')}</ul>${items.length > 6 ? `<p class="dim small">và ${items.length - 6} việc khác.</p>` : ''}<button type="button" class="btn primary wide" data-act="ring-later">Đã rõ</button>${more}</form>`;
    }
    const t = find(r.id), kind = kindText(r, t, now), when = whenText(t, now);
    const buttons = kind.startsWith('Sắp')
      ? '<button type="button" class="btn primary wide" data-act="ring-later">Đã rõ</button><button type="button" class="link" data-act="ring-done">Việc này xong rồi</button>'
      : '<button type="button" class="btn primary wide" data-act="ring-done">Xong rồi</button><div class="actions"><button type="button" class="btn" data-act="ring-snooze" data-min="10">10 phút nữa</button><button type="button" class="btn" data-act="ring-snooze" data-min="60">1 giờ nữa</button></div><button type="button" class="link" data-act="ring-later">Để sau</button>';
    return `<form method="dialog"><div class="bell">${ICON.bell}</div><p class="kind">${esc(kind)}</p><h2 id="ring-title">${esc(t.title)}</h2>${when ? `<p class="when">${esc(when)}</p>` : ''}${t.note ? `<p class="memo">${esc(t.note)}</p>` : ''}${buttons}${more}</form>`;
  }
  // Hiện lời nhắc kế tiếp trong hàng chờ. Việc đã xong hoặc đã xoá trong lúc chờ thì bỏ qua.
  function ringShow() {
    for (;;) {
      const r = ring.queue.shift();
      if (!r) { ring.cur = null; if (ringDlg.open) ringDlg.close(); return; }
      if (r.kind === 'missed' ? !missedItems(r).length : r.kind !== 'test' && !(find(r.id) && !find(r.id).done)) continue;
      ring.cur = r;
      ringDlg.innerHTML = ringHTML(r, Date.now());
      if (!ringDlg.open) ringDlg.showModal();
      return;
    }
  }
  function dropRing(id) {
    ring.queue = ring.queue.filter(r => r.id !== id);
    if (ring.cur && ring.cur.id === id) { ring.cur = null; ringShow(); }
    else if (ring.cur && ringDlg.open) ringDlg.innerHTML = ringHTML(ring.cur, Date.now());
  }
  // Người dùng đã trả lời một lời nhắc: gỡ thông báo của máy và báo các thẻ khác gỡ theo.
  function told(id) { if (!id) return; clearNote(id); if (bc) bc.postMessage({ type: 'gone', id }); }

  // Nhận các lời nhắc vừa đến giờ (từ L.collect) và báo cho người dùng.
  // other = lời nhắc do thẻ khác phát hiện; rang = thẻ đó đã kêu chuông rồi.
  function announce(hits, now, other, rang) {
    const live = [], missed = [];
    for (const h of hits) {
      const t = find(h.id);
      if (!t || t.done) continue;
      const due = L.dueAt(t, state.settings), ahead = due !== null && due > now;
      // Lỡ từ lâu và đã qua hạn thì gom vào một bảng "đã lỡ". Còn kịp thì báo như thường.
      if (h.kind === 'snooze' || ahead || !h.missed) live.push({ kind: h.kind, id: h.id, at: h.at }); else missed.push({ id: h.id, at: h.at });
    }
    if (!live.length && !missed.length) return false;
    const ids = new Set(live.map(x => x.id));
    ring.queue = ring.queue.filter(r => !ids.has(r.id));
    if (missed.length) ring.queue.push({ kind: 'missed', list: missed });
    ring.queue.push(...live);
    if (ring.cur && ids.has(ring.cur.id)) ring.cur = null;
    if (!ring.cur) ringShow(); else ringDlg.innerHTML = ringHTML(ring.cur, now);
    const away = document.hidden || !document.hasFocus();
    let did = false;
    if (!other || (!rang && !document.hidden)) did = chime();
    if (!other && away) {
      for (const x of live) { const t = find(x.id); note(t.title, [kindText(x, t, now), whenText(t, now)].filter(Boolean).join(' · '), 'viec-' + x.id, x.id); }
      if (missed.length) note(`Bạn đã lỡ ${missed.length} lời nhắc`, missed.slice(0, 3).map(x => find(x.id).title).join(', '), 'viec-lo', '');
    }
    return did;
  }
  // Hẹn lần xem kế tiếp: đúng lúc có lời nhắc, nhưng không quá 20 giây.
  function arm() {
    clearTimeout(timer);
    const next = L.nextAt(state);
    timer = setTimeout(tick, next === null ? 20000 : Math.min(20000, Math.max(250, next - Date.now() + 40)));
  }
  // Nhiều thẻ cùng mở thì chỉ một thẻ được "soát" mỗi lần (dùng khoá của trình duyệt), để không báo trùng.
  function tick() {
    const run = own => {
      const now = Date.now();
      let dirty = syncFromStorage();
      if (own) {
        const hits = L.collect(state, now);
        if (hits.length) { save(); dirty = true; const rang = announce(hits, now, false, false); if (bc) bc.postMessage({ type: 'hits', hits, rang }); }
      }
      if (dirty || (!document.hidden && Math.floor(now / L.MIN) !== lastMin)) refresh();
      arm();
    };
    try {
      if (navigator.locks && navigator.locks.request) { navigator.locks.request(KEY + ':tick', { ifAvailable: true }, async lock => run(Boolean(lock))).catch(() => run(true)); return; }
    } catch (e) { /* trình duyệt cũ: tự soát */ }
    run(true);
  }
  // Người dùng bấm vào thông báo của máy (sw.js chuyển tin về đây).
  function onNote(id, action) {
    syncFromStorage();
    const t = find(id);
    if (!t || t.done) return;
    if (action === 'done') { finishTask(id); dropRing(id); if (bc) bc.postMessage({ type: 'gone', id }); }
    else if (action === 'snooze') { snoozeTask(id, 10); dropRing(id); if (bc) bc.postMessage({ type: 'gone', id }); }
    else if (!(ring.cur && ring.cur.id === id) && !dlg.open) openForm(id);
  }
  async function askNotify() {
    if (!('Notification' in window)) return;
    let p = 'default';
    try { p = await Notification.requestPermission(); } catch (e) { /* trình duyệt cũ */ }
    change(() => { state.settings.asked = true; });
    render();
    toast(p === 'granted' ? 'Đã bật thông báo.' : p === 'denied' ? 'Trình duyệt đã chặn thông báo của trang này.' : 'Chưa bật thông báo. Bạn có thể bật trong Cài đặt.');
  }

  /* =====================================================================
     6. Trợ lý
     Cuộc trò chuyện chỉ nằm trong bộ nhớ: tải lại trang là hết. Việc đã ghi thì vẫn còn.
     ===================================================================== */
  const talk = { msgs: [], busy: false, stop: null };
  const IDEAS = ['Họp nhóm 9h sáng mai', 'Mỗi tối 9h uống thuốc', 'Thứ 6 nộp báo cáo, báo trước 1 giờ'], IDEAS_AI = ['Hôm nay tôi còn việc gì?', 'Dời việc họp sang 3h chiều'];
  const modelName = id => (C.MODELS.some(m => m.id === id) ? C.modelOf(id).name : id);
  // Những gì app đã làm thật theo một câu trả lời, để kể lại cho Claude ở câu sau.
  const did = m => (m.undone ? [] : m.ops || []).concat(m.del === 'done' && !m.delUndone ? m.dels : []).map(o => o.label).join('; ');

  function modeHTML() {
    const cfg = C.loadCfg();
    return cfg.key
      ? `<span><b>${esc(C.modelOf(cfg.model).name)}</b> · key ${esc(C.keyTail(cfg.key))}</span><button class="link" data-act="to-ai">Cài đặt</button>`
      : '<span><b>Chế độ cơ bản:</b> chỉ ghi việc mới.</span><button class="link" data-act="to-ai">Bật Claude</button>';
  }
  function msgHTML(m, i, isNew) {
    const cls = `msg ${m.who}${m.oops ? ' oops' : ''}${m.wait ? ' wait' : ''}${isNew ? ' new' : ''}`;
    if (m.wait) return `<div class="${cls}"><span class="typing" aria-hidden="true"><i></i><i></i><i></i></span><span>Claude đang nghĩ…</span><button class="link" data-act="chat-stop">Dừng</button></div>`;
    if (m.who === 'me') return `<div class="${cls}"><p>${esc(m.text)}</p></div>`;
    const li = list => list.map(o => `<li>${esc(o.label)}</li>`).join('');
    let h = m.text ? `<p>${esc(m.text)}</p>` : '';
    if (m.ops && m.ops.length) h += `<ul class="ops${m.undone ? ' off' : ''}">${li(m.ops)}</ul>`;
    if (m.dels && m.dels.length) {
      // Xoá là việc khó quay lui, nên app luôn hỏi lại rồi mới làm.
      if (m.del === 'ask') h += `<div class="confirm"><b>${m.dels.length > 1 ? `Xoá ${m.dels.length} việc này?` : 'Xoá việc này?'}</b>${m.dels.map(o => `<span>“${esc(o.title)}”</span>`).join('')}<div class="actions"><button class="btn danger" data-act="chat-del" data-i="${i}">Xoá</button><button class="btn" data-act="chat-keep" data-i="${i}">Giữ lại</button></div></div>`;
      else h += `<ul class="ops${m.del === 'done' && !m.delUndone ? '' : ' off'}">${li(m.dels)}</ul>${m.del === 'kept' ? '<p class="dim small">Đã giữ lại, không xoá.</p>' : ''}`;
    }
    if (m.skipped) h += `<p class="dim small">App đã bỏ qua ${m.skipped} đề nghị không dùng được.</p>`;
    const foot = [];
    if (m.cost) foot.push(`<span>${esc(modelName(m.model))} · khoảng ${m.cost.toLocaleString('vi-VN')} đ</span>`);
    if (undo && (undo.rev === m.rev || undo.rev === m.delRev)) foot.push('<button class="link" data-act="undo">Hoàn tác</button>');
    else if (m.undone || m.delUndone) foot.push('<span>Đã hoàn tác.</span>');
    return `<div class="${cls}">${h}${foot.length ? `<div class="foot">${foot.join('')}</div>` : ''}</div>`;
  }
  function msgsHTML(fresh) {
    const hello = C.loadCfg().key
      ? 'Chào bạn. Bạn cứ gõ như đang nhắn tin: thêm việc, hỏi lịch, dời giờ, đánh dấu xong.\nMỗi câu bạn gõ được gửi kèm danh sách việc tới máy chủ của Anthropic để Claude trả lời.'
      : 'Chào bạn. Gõ việc cần nhớ kèm ngày giờ, tôi ghi lại và nhắc bạn đúng lúc.\nVí dụ: họp nhóm 9h sáng mai.';
    return `<div class="msg bot"><p>${esc(hello)}</p></div>` + talk.msgs.map((m, i) => msgHTML(m, i, fresh && i === talk.msgs.length - 1)).join('');
  }
  const ideasHTML = () => (talk.msgs.length ? '' : IDEAS.concat(C.loadCfg().key ? IDEAS_AI : []).map(s => `<button type="button" data-act="idea">${esc(s)}</button>`).join(''));
  function chatPage() {
    return cols('c2',
      `<p class="mode" id="mode"></p><div class="msgs" id="msgs" role="log" aria-live="polite" aria-label="Trò chuyện với trợ lý"></div><div class="chips ideas" id="ideas"></div>`,
      '<section class="card side"><h2>Việc đang có <small id="side-n"></small></h2><div class="tasks" id="side-list"></div></section>') +
      `<form class="composer" id="composer"><input id="say" type="text" enterkeyhint="send" autocomplete="off" maxlength="1000" placeholder="Gõ việc cần nhớ…" aria-label="Nhắn cho trợ lý"><button class="send" aria-label="Gửi">${ICON.send}</button></form>`;
  }
  // Vẽ lại phần trò chuyện, không đụng tới ô đang gõ. fresh = vừa có tin mới, cần cuộn xuống cuối.
  function paintChat(fresh) {
    if (page !== 'chat' || !$('#msgs')) return;
    const now = Date.now(), open = state.tasks.filter(t => !t.done).sort(L.byWhen);
    keepFocus(() => {
      $('#mode').innerHTML = modeHTML();
      $('#msgs').innerHTML = msgsHTML(fresh);
      $('#ideas').innerHTML = ideasHTML();
      $('#side-n').textContent = open.length ? open.length + ' việc' : '';
      $('#side-list').innerHTML = open.length ? open.map(t => row(t, now)).join('') : '<p class="none dim">Chưa có việc nào.</p>';
    });
    $('.composer .send').disabled = talk.busy;
    if (fresh) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  }
  // Nhận câu trả lời (của Claude hoặc của phần hiểu câu trong máy), soát lại rồi mới áp vào dữ liệu.
  function answer(out, res) {
    const now = Date.now();
    syncFromStorage();
    const p = C.plan(state, out.actions, now), safe = p.ops.filter(o => o.type !== 'delete'), dels = p.ops.filter(o => o.type === 'delete');
    const m = { who: 'bot', text: String(out.reply || '').trim(), ops: safe, dels, del: dels.length ? 'ask' : '', skipped: p.skipped, cost: res ? res.cost : 0, model: res ? res.model : '' };
    if (safe.length && change(() => { C.apply(state, safe, now); }, true)) m.rev = rev;
    if (!m.text && !safe.length && !dels.length) m.text = 'Tôi chưa hiểu ý bạn. Bạn nói rõ hơn được không?';
    talk.msgs.push(m);
    paintChat(true);
  }
  async function send(text) {
    text = String(text || '').trim();
    if (!text || talk.busy) return;
    const now = Date.now(), before = talk.msgs.filter(m => !m.wait && !m.oops && m.text).slice(-6).map(m => ({ who: m.who, text: m.who === 'bot' && did(m) ? `${m.text} (App đã làm: ${did(m)})` : m.text }));
    talk.msgs.push({ who: 'me', text });
    if (!C.loadCfg().key) { answer(C.local(text, state, now), null); return; }
    const wait = { who: 'bot', wait: true }, drop = () => { talk.msgs = talk.msgs.filter(m => m !== wait); };
    talk.msgs.push(wait); talk.busy = true; talk.stop = new AbortController();
    paintChat(true);
    try {
      syncFromStorage();
      const res = await C.ask(state, before, text, now, { signal: talk.stop.signal });
      drop(); talk.busy = false;
      answer(res.data, res);
    } catch (e) {
      drop(); talk.busy = false;
      const ai = e instanceof C.AIError;
      talk.msgs.push(ai && e.code === 'stopped' ? { who: 'bot', text: 'Đã dừng. Chưa có gì thay đổi.' } : { who: 'bot', oops: true, text: ai ? e.message : 'Có lỗi khi hỏi Claude. Bạn thử lại nhé.' });
      paintChat(true);
    } finally { talk.busy = false; talk.stop = null; const b = $('.composer .send'); if (b) b.disabled = false; }
  }

  /* =====================================================================
     7. Cài đặt, sao lưu
     ===================================================================== */
  let installEvt = null; // trình duyệt đưa cho khi app cài được vào máy
  function notifyHTML() {
    // iPhone tạm dừng app web ngay khi nó rời màn hình, nên nút bật thông báo ở đó chỉ gây hiểu nhầm: nói thẳng.
    if (isIOS()) return `<p class="state">Trên iPhone, app chỉ nhắc khi đang hiện trên màn hình.</p><p>iPhone tạm dừng app ngay khi bạn khoá máy hoặc sang app khác, nên app không tự hiện thông báo được. Việc không được quên: mở việc đó, bấm Thêm vào Lịch của máy.</p>`;
    if (!('Notification' in window)) return '<p class="state no">Trình duyệt này không có thông báo.</p><p>App vẫn nhắc bằng hộp nhắc và tiếng chuông khi đang mở.</p>';
    const p = Notification.permission;
    if (p === 'granted') return '<p class="state ok">Đã bật trên máy này.</p>';
    if (p === 'denied') return '<p class="state no">Trình duyệt đang chặn thông báo của trang này.</p><p>Muốn bật lại: bấm biểu tượng cạnh địa chỉ web, tìm mục Thông báo và chọn Cho phép.</p>';
    return '<p class="state">Chưa bật.</p><button class="btn primary" data-act="notify">Bật thông báo</button>';
  }
  function aiHTML() {
    const cfg = C.loadCfg(), models = C.MODELS.map(m => `<option value="${m.id}"${m.id === cfg.model ? ' selected' : ''}>${esc(m.name)}</option>`).join('');
    const pick = `<label class="field"><span>Mô hình</span><select id="ai-model">${models}</select></label><p id="ai-hint">${esc(C.modelOf(cfg.model).hint)}</p>`;
    const notes = '<ul class="list"><li><b>Key chỉ nằm trong trình duyệt của máy này.</b> Nó không vào file sao lưu.</li><li>Ở chế độ Claude, mỗi câu bạn gõ được gửi kèm danh sách việc tới máy chủ của Anthropic.</li><li>Nên tạo một key riêng cho app này và đặt hạn mức chi trong Claude Console. Mất máy thì vào đó xoá key.</li><li>Mỗi câu tốn một khoản nhỏ. App ghi số tiền ước tính dưới từng câu trả lời.</li></ul>';
    if (cfg.key) return `<section class="card set" id="ai"><h2>Trợ lý</h2><p class="state ok">Đang dùng Claude · key ${esc(C.keyTail(cfg.key))}</p>${pick}${notes}<button class="btn danger" data-act="ai-clear">Xoá key khỏi máy này</button></section>`;
    const sib = C.siblingKey();
    return `<section class="card set" id="ai"><h2>Trợ lý</h2><p><b>Cơ bản</b> (đang dùng): miễn phí, chạy ngay trong máy, chỉ hiểu câu thêm việc.</p><p><b>Claude</b>: hiểu câu tự nhiên, hỏi lịch, sửa và xoá bằng lời. Cần API key của riêng bạn và tính tiền theo lượng dùng.</p>` +
      `<form id="ai-form" class="set" novalidate><label class="field"><span>API key của Claude</span><input id="ai-key" class="secret" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="sk-ant-…"></label>${pick}<p class="err" id="ai-err" role="alert"></p><button class="btn primary">Lưu key và bật Claude</button></form>` +
      (sib ? `<button class="btn" data-act="ai-sibling">Dùng key đã lưu ở Sổ chi tiêu (${esc(C.keyTail(sib))})</button>` : '') + notes + '</section>';
  }
  // Đang nối máy chủ: việc gì đổi ở đây cũng tới máy chủ và các máy khác đang dùng chung.
  const shared = () => Boolean(S && S.status().on);
  function syncHTML() {
    const st = S ? S.status() : { on: false };
    if (!st.on) return '<p>Dữ liệu nằm trong trình duyệt của máy này. Điện thoại và máy tính chưa tự đồng bộ với nhau, nên thỉnh thoảng bạn hãy xuất file sao lưu.</p>';
    const text = st.error ? `Chưa gửi được lên máy chủ (${st.error}). App sẽ tự thử lại.` : st.pending ? `Đang chờ gửi ${st.pending} thay đổi lên máy chủ.` : 'Đã khớp với máy chủ.';
    return `<p>Dữ liệu được lưu ở máy chủ (cơ sở dữ liệu SQL Server). Trình duyệt này giữ thêm một bản để dùng khi mất kết nối.</p><p class="state ${st.error ? 'no' : st.pending ? '' : 'ok'}">${esc(text)}</p>`;
  }
  function settingsPage() {
    const set = state.settings, done = state.tasks.filter(t => t.done).length;
    const noti = `<section class="card set"><h2>Thông báo</h2>${notifyHTML()}<label class="switch"><span><b>Tiếng chuông</b><small>Kêu ba tiếng ngắn khi đến giờ.</small></span><input type="checkbox" data-set="sound"${set.sound ? ' checked' : ''}></label><button class="btn" data-act="test">Thử nhắc sau 5 giây</button></section>`;
    // Điện thoại khác máy tính ở chỗ này, nên nói riêng cho từng loại máy để không hứa quá.
    const rules = isPhone()
      ? '<li><b>Đang hiện trên màn hình thì nhắc:</b> bằng hộp nhắc và tiếng chuông. Máy để im lặng thì không có tiếng.</li><li><b>Khoá máy hoặc sang app khác thì không nhắc:</b> điện thoại tạm dừng app. Lần mở sau, app báo lại những lời nhắc đã lỡ.</li>'
      : '<li><b>Đang mở thì nhắc:</b> trong một thẻ trình duyệt, đang thu nhỏ, hay đã cài như một ứng dụng đều được. Khi chạy nền, lời nhắc có thể chậm khoảng một phút.</li><li><b>Đóng hẳn thì không nhắc:</b> lần mở sau, app báo lại những lời nhắc đã lỡ.</li>';
    const when = `<section class="card set"><h2>App nhắc khi nào?</h2><ul class="list">${rules}<li><b>Việc không được quên:</b> mở việc đó, bấm Thêm vào Lịch của máy. Lịch của điện thoại nhắc được cả khi app đóng.</li></ul></section>`;
    const def = `<section class="card set"><h2>Mặc định</h2><label class="field"><span>Giờ nhắc của việc cả ngày</span><input type="time" data-set="allDay" value="${set.allDay}"></label><label class="field"><span>Báo trước cho việc mới</span><select data-set="lead">${L.LEADS.map(n => `<option value="${n}"${n === set.lead ? ' selected' : ''}>${L.LEAD_NAMES[n]}</option>`).join('')}</select></label></section>`;
    const data = `<section class="card set" id="data"><h2>Dữ liệu</h2><div class="set" id="sync">${syncHTML()}</div><div class="actions"><button class="btn" data-act="export">Xuất file sao lưu</button><button class="btn" data-act="import">Nhập từ file</button></div><p><b>Nhập từ file</b> nhận hai loại. File sao lưu: thay toàn bộ việc đang có. File lịch (ví dụ lịch học một tháng): chỉ thêm việc mới.</p><button class="btn wide" data-act="ics-all">Đưa các việc sang Lịch của máy</button><button class="btn wide" data-act="clear-done"${done ? '' : ' disabled'}>Dọn ${done} việc đã xong</button><button class="del" data-act="wipe">Xoá hết việc</button></section>`;
    const install = installEvt ? `<section class="card ask"><span class="ico">${ICON.down}</span><div class="grow"><b>Cài vào máy</b><small>Mở nhanh như một ứng dụng, có cửa sổ riêng.</small></div><div class="actions"><button class="btn primary" data-act="install">Cài Nhắc việc</button></div></section>` : '';
    return cols('c3', noti + when, aiHTML(), def + data + install + iosHint() + `<p class="ver">${APP} · bản ${BUILD}</p>`);
  }
  function setSetting(el) {
    const k = el.dataset.set;
    change(() => {
      if (k === 'sound') state.settings.sound = el.checked;
      else if (k === 'allDay' && L.isTime(el.value)) state.settings.allDay = el.value;
      else if (k === 'lead' && L.LEADS.includes(Number(el.value))) state.settings.lead = Number(el.value);
    });
    if (k === 'sound' && el.checked) { unlockAudio(); chime(); }
  }
  function saveKey(key) {
    const err = C.checkKey(key), box = $('#ai-err');
    if (err) { if (box) box.textContent = err; else toast(err); return; }
    const model = $('#ai-model') ? $('#ai-model').value : C.MODELS[0].id;
    if (!C.saveCfg({ key: key.trim(), model, noFallback: false })) { toast('Không lưu được key vào máy này.'); return; }
    render();
    toast('Đã lưu key. Trợ lý Claude đã bật.');
  }
  async function importFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    let obj = null;
    // Vài trình soạn thảo ghi một ký tự vô hình (BOM) ở đầu file. Bỏ nó đi kẻo JSON.parse báo lỗi.
    try { if (file.size > 5e6) throw new Error('lớn quá'); obj = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); } catch (e) { toast('File này không đọc được. Hãy chọn file sao lưu hoặc file lịch của Nhắc việc.'); return; }
    // Hai loại file đi chung một nút. File lịch chỉ thêm việc; file sao lưu thay toàn bộ. App tự nhận ra loại nào.
    if (L.isPlan(obj)) { importPlan(obj); return; }
    const data = obj && obj.app === 'nhac-viec' && obj.data && Array.isArray(obj.data.tasks) ? obj.data : null;
    if (!data) { toast('Đây không phải file sao lưu hay file lịch của Nhắc việc.'); return; }
    const now = Date.now(), next = L.cleanState(data, now), have = state.tasks.length;
    if (!await confirmBox({ title: 'Nhập từ file sao lưu?', text: `File có ${next.tasks.length} việc.${have ? ` ${have} việc đang có trong máy sẽ được thay bằng dữ liệu trong file${shared() ? ', ở cả máy chủ và các máy khác đang dùng chung' : ''}.` : ''}`, yes: 'Nhập', danger: have > 0 })) return;
    // Lời nhắc cũ trong file coi như đã báo, để nhập xong app không báo dồn một loạt.
    change(() => { for (const t of next.tasks) t.seen = now; next.settings.asked = state.settings.asked; state = next; }, true);
    render();
    toast(`Đã nhập ${next.tasks.length} việc.`, true);
  }
  // Hộp xem trước khi nhập file lịch: sẽ thêm việc nào, sửa việc nào. Trả về lời hứa giống confirmBox().
  function planBox(p, now) {
    const today = L.dayOf(now), a = p.add.length, u = p.put.length;
    const when = t => (!t.date ? 'Chưa hẹn ngày' : t.repeat !== 'none' ? [L.repeatText(t), t.time].filter(Boolean).join(', ') : t.time ? `${t.time}, ${L.lower(L.dayName(t.date, today))}` : L.dayName(t.date, today));
    const li = (t, side) => `<li><b>${esc(t.title)}</b><span>${esc(side)}</span></li>`;
    const moved = x => x.from.date !== x.to.date || x.from.time !== x.to.time || x.from.repeat !== x.to.repeat;
    // Xếp theo ngày cho dễ soát, dù trong file các việc nằm theo thứ tự nào. Việc mới đứng trước, việc được sửa đứng sau.
    const rows = p.add.slice().sort(L.byWhen).map(t => li(t, when(t))).join('') + p.put.slice().sort((x, y) => L.byWhen(x.to, y.to)).map(x => li(x.to, moved(x) ? 'dời sang ' + L.lower(when(x.to)) : 'sửa nội dung')).join('');
    const skip = [p.done ? `${p.done} việc đã xong` : '', p.same ? `${p.same} việc đã có sẵn` : '', p.bad ? `${p.bad} dòng lỗi` : '', p.over ? `${p.over} dòng cuối vì file dài quá ${L.PLAN_MAX} việc` : ''].filter(Boolean).join(', ');
    const what = (a ? `Thêm ${a} việc mới. ` : '') + (u ? `Sửa ${u} việc đang có theo file. ` : '') + 'Các việc khác trong máy giữ nguyên.' + (skip ? ` Bỏ qua: ${skip}.` : '');
    const yes = a && u ? `Thêm ${a}, sửa ${u} việc` : a ? `Thêm ${a} việc` : `Sửa ${u} việc`;
    return new Promise(done => {
      askDone = done; askYes = false;
      dlg.innerHTML = `<form method="dialog" id="confirm-form"><h2>${esc(p.name || 'File lịch')}</h2><p class="dim">${esc(what)}</p><ul class="pairs plan" tabindex="0" aria-label="Các việc sẽ thêm hoặc sửa">${rows}</ul><div class="actions"><button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary">${yes}</button></div></form>`;
      dlg.showModal();
    });
  }
  // Nhập file lịch (ví dụ lịch học một tháng): chỉ thêm việc, không thay việc đang có. Luật nằm ở logic.js, mục 8.
  async function importPlan(obj) {
    syncFromStorage();
    const p = L.planImport(state, obj, Date.now());
    if (!p.add.length && !p.put.length) { toast(p.same || p.done ? 'Các việc trong file này đã có trong máy rồi. Không có gì mới để thêm.' : 'File lịch này không có việc nào đọc được.'); return; }
    if (!await planBox(p, Date.now())) return;
    // Tính lại ngay lúc ghi: trong lúc hộp hỏi đang mở, dữ liệu có thể đã đổi (thẻ khác, hoặc máy chủ gửi bản mới về).
    let got = { add: 0, put: 0 };
    change(() => { const now = Date.now(); got = L.applyImport(state, L.planImport(state, obj, now), now); }, true);
    if (!got.add && !got.put) { toast('Không có gì mới để thêm.'); return; }
    ACT.see(); // sang trang Tất cả, mục Chưa xong, để thấy ngay các việc vừa vào
    toast(got.add && got.put ? `Đã thêm ${got.add} việc, sửa ${got.put} việc.` : got.add ? `Đã thêm ${got.add} việc.` : `Đã sửa ${got.put} việc theo file.`, true);
  }
  // Có máy chủ: sync.js lo gửi và nhận. Khi máy chủ có bản mới hơn thì app nhận về ở đây.
  function adoptRemote(data) {
    syncFromStorage();
    const now = Date.now(), mine = state;
    const next = L.cleanState({ tasks: data.tasks, log: data.log, settings: Object.assign({}, mine.settings, data.settings) }, now);
    next.settings.sound = mine.settings.sound; next.settings.asked = mine.settings.asked; // hai mục này là của riêng từng máy
    const pure = JSON.stringify(next), seen = new Map(mine.tasks.map(t => [t.id, t.seen]));
    for (const t of next.tasks) if (seen.has(t.id)) t.seen = Math.max(t.seen, seen.get(t.id));
    state = next; undo = null; rev++;
    write();
    S.saved(pure, lastRaw); // máy này đã báo xa hơn máy chủ biết thì gửi phần chênh lên
    refresh(); arm();
  }

  /* =====================================================================
     8. Bắt sự kiện, khởi động
     Mọi nút đều mang data-act (làm gì) hoặc data-go (sang trang nào). Chỉ cần một chỗ nghe bấm cho cả trang.
     ===================================================================== */
  const ACT = {
    add: el => openForm(null, el.dataset.date || ''),
    edit: el => openForm(el.dataset.id),
    close: () => dlg.close(),
    undo: undoLast,
    notify: askNotify,
    'notify-later': () => change(() => { state.settings.asked = true; }),
    see: () => { ui.filter = 'open'; ui.query = ''; go('all'); },
    filter: el => { ui.filter = el.dataset.f; ui.query = ''; $('#q').value = ''; paintAll(); },
    'cal-day': el => { ui.day = el.dataset.date; ui.month = ui.day.slice(0, 7); keepFocus(render); },
    'cal-move': el => { ui.month = L.addMonth(ui.month, Number(el.dataset.n)); keepFocus(render); },
    'cal-today': () => { ui.day = L.dayOf(Date.now()); ui.month = ui.day.slice(0, 7); keepFocus(render); },
    'f-day': el => { const k = el.dataset.day; $('#f-date').value = k === 'none' ? '' : L.addDays(L.dayOf(Date.now()), k === 'today' ? 0 : k === 'tomorrow' ? 1 : 7); paintForm(); },
    'f-allday': () => { $('#f-time').value = ''; paintForm(); },
    delete: () => { const id = form && form.id; if (!id) return; dlg.close(); change(() => L.remove(state, id), true); dropRing(id); told(id); toast('Đã xoá việc.', true); },
    reopen: () => { const id = form && form.id; if (!id) return; dlg.close(); toast('Đã mở lại việc.', change(() => L.reopen(state, id), true)); },
    'ics-one': async () => {
      const t = form && form.id ? find(form.id) : null;
      if (!t || !t.date) { toast('Việc này chưa có ngày. Hãy chọn ngày và bấm Lưu trước.'); return; }
      const how = await giveFile(`nhac-viec-${slug(t.title)}.ics`, 'text/calendar', L.ics([t], state.settings, Date.now()));
      if (how) toast('Mở file vừa nhận để thêm việc vào Lịch.');
    },
    'ring-done': () => { const r = ring.cur; if (!r) return; ring.cur = null; finishTask(r.id); told(r.id); ringShow(); },
    'ring-snooze': el => { const r = ring.cur; if (!r) return; ring.cur = null; snoozeTask(r.id, Number(el.dataset.min)); told(r.id); ringShow(); },
    'ring-later': () => { const r = ring.cur; ring.cur = null; if (r) told(r.id); ringShow(); },
    idea: el => { const box = $('#say'); box.value = el.textContent; box.focus(); },
    'chat-stop': () => { if (talk.stop) talk.stop.abort(); },
    'chat-del': el => { const m = talk.msgs[Number(el.dataset.i)]; if (!m || m.del !== 'ask') return; const now = Date.now(); m.del = 'done'; if (change(() => { C.apply(state, m.dels, now); }, true)) m.delRev = rev; for (const o of m.dels) { dropRing(o.id); told(o.id); } paintChat(false); },
    'chat-keep': el => { const m = talk.msgs[Number(el.dataset.i)]; if (m && m.del === 'ask') { m.del = 'kept'; paintChat(false); } },
    'to-ai': () => { go('settings'); const el = $('#ai'); if (el) el.scrollIntoView({ block: 'start' }); },
    test: () => {
      unlockAudio();
      toast(isPhone() ? 'Sẽ nhắc thử sau 5 giây. Hãy để app mở trên màn hình.' : 'Sẽ nhắc thử sau 5 giây. Bạn có thể chuyển sang cửa sổ khác để xem thông báo.');
      setTimeout(() => {
        ring.queue.push({ kind: 'test' });
        if (!ring.cur) ringShow();
        chime();
        if (document.hidden || !document.hasFocus()) note('Nhắc thử', 'Lời nhắc của Nhắc việc sẽ hiện như thế này.', 'viec-thu', '');
      }, 5000);
    },
    export: async () => {
      const how = await giveFile(`nhac-viec-${L.dayOf(Date.now())}.json`, 'application/json', JSON.stringify({ app: 'nhac-viec', v: 1, exported: new Date().toISOString(), data: state }, null, 1));
      if (how) toast('Đã xuất file sao lưu. Hãy cất nó ở nơi an toàn.');
    },
    import: () => $('#file').click(),
    'ics-all': async () => {
      const list = state.tasks.filter(t => t.date && !t.done);
      if (!list.length) { toast('Chưa có việc nào có ngày để đưa sang Lịch.'); return; }
      const how = await giveFile('nhac-viec.ics', 'text/calendar', L.ics(list, state.settings, Date.now()));
      if (how) toast(`Đã xuất ${list.length} việc. Mở file vừa nhận để thêm vào Lịch.`);
    },
    // Dọn việc đã xong khỏi danh sách. Nhật ký vẫn giữ, nên Báo cáo và Lịch không mất số liệu.
    'clear-done': () => { let n = 0; if (change(() => { n = L.clearDone(state); }, true) && n) { if (page === 'settings') render(); toast(`Đã dọn ${n} việc đã xong. Báo cáo vẫn nhớ.`, true); } },
    'rep-move': el => {
      ui.rep = L.addMonth(ui.rep, Number(el.dataset.n)); ui.repDay = ''; ui.repAll = false;
      keepFocus(render);
      // Tới tháng đầu hoặc tháng cuối thì nút vừa bấm bị khoá: đưa bàn phím về tên tháng, đừng để mất chỗ đứng.
      if (!view.contains(document.activeElement)) { const b = $('[data-act="rep-now"]'); if (b) b.focus({ preventScroll: true }); }
    },
    'rep-now': () => { ui.rep = L.dayOf(Date.now()).slice(0, 7); ui.repDay = ''; ui.repAll = false; keepFocus(render); },
    'rep-day': el => { ui.repDay = el.dataset.date; keepFocus(render); },
    'rep-all': () => { ui.repAll = true; keepFocus(render); },
    'rep-copy': async () => {
      const now = Date.now(), r = L.report(state, ui.rep, now), text = L.reportText(r, now);
      if (canShareText()) {
        try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; /* máy không chia sẻ được: chép vậy */ }
      }
      if (await copyText(text)) toast('Đã chép báo cáo. Dán vào tin nhắn hoặc email là xong.');
      else showText(`Báo cáo tháng ${r.month}/${r.year}`, text);
    },
    wipe: async () => {
      if (!state.tasks.length && !state.log.length) { toast('Chưa có việc nào để xoá.'); return; }
      if (!await confirmBox({ title: 'Xoá hết việc?', text: `Cả ${state.tasks.length} việc và nhật ký các lần đã xong sẽ bị xoá khỏi máy này${shared() ? ', khỏi máy chủ và khỏi các máy khác đang dùng chung' : ''}. Cài đặt và API key được giữ lại.`, yes: 'Xoá hết', danger: true })) return;
      change(() => { state.tasks = []; state.log = []; }, true);
      ring.queue = []; if (ring.cur) { ring.cur = null; ringShow(); }
      render();
      toast('Đã xoá hết việc.', true);
    },
    install: async () => { if (!installEvt) return; const e = installEvt; installEvt = null; try { await e.prompt(); } catch (err) { /* người dùng đóng hộp cài */ } if (page === 'settings') render(); },
    'ai-sibling': () => { const key = C.siblingKey(); if (key) saveKey(key); },
    'ai-clear': () => { C.clearCfg(); render(); toast('Đã xoá key khỏi máy này. Trợ lý về chế độ cơ bản.'); }
  };
  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-go], [data-act]');
    if (!el || el.matches('input')) return; // ô tích được xử lý ở sự kiện change bên dưới
    if (el.dataset.go) { if (dlg.open) dlg.close(); go(el.dataset.go); return; }
    const fn = ACT[el.dataset.act];
    if (fn) fn(el, ev);
  });
  document.addEventListener('change', ev => {
    const el = ev.target;
    if (el.dataset.act === 'done') toggleDone(el);
    else if (el.dataset.set) setSetting(el);
    else if (el.id === 'file') importFile(el);
    else if (el.id === 'ai-model') {
      const cfg = C.loadCfg();
      if (cfg.key) C.saveCfg({ key: cfg.key, model: el.value, noFallback: false });
      $('#ai-hint').textContent = C.modelOf(el.value).hint;
    }
    if (el.closest('#task-form')) paintForm();
  });
  document.addEventListener('input', ev => {
    const el = ev.target;
    if (el.id === 'q') { ui.query = el.value; paintAll(); }
    else if (el.closest('#task-form')) { if (el.id === 'f-title') $('#f-err').textContent = ''; if (el.id === 'f-note') fitNote(); paintForm(); }
    else if (el.id === 'ai-key') $('#ai-err').textContent = '';
  });
  document.addEventListener('submit', ev => {
    const id = ev.target.id;
    if (!['task-form', 'confirm-form', 'composer', 'ai-form'].includes(id)) return;
    ev.preventDefault();
    if (id === 'task-form') saveForm();
    // Trả lời ngay tại đây, không chờ sự kiện "close": trình duyệt chỉ phát sự kiện đó ở khung hình kế tiếp,
    // nên khi trang đang bị che thì lời đồng ý sẽ treo mãi.
    else if (id === 'confirm-form') { askYes = true; dlg.close(); answerAsk(); }
    else if (id === 'ai-form') saveKey($('#ai-key').value);
    else { const box = $('#say'), text = box.value; if (talk.busy || !text.trim()) return; box.value = ''; send(text); }
  });
  dlg.addEventListener('close', () => {
    if (dlg.open) return; // đã kịp mở lại cho việc khác thì để yên
    dlg.innerHTML = ''; form = null;
    answerAsk(); // đóng bằng nút Huỷ, phím Esc hay bấm ra ngoài: coi như không đồng ý
  });
  // Biểu đồ ở trang Báo cáo: rê chuột tới cột nào, hoặc đưa bàn phím tới cột nào, thì hiện ô chữ của cột đó.
  // Chạm bằng ngón tay thì không cần: chạm là chọn luôn cột, và số liệu hiện ngay dưới biểu đồ.
  const barOf = el => (el && el.closest ? el.closest('.bars button') : null);
  const byKeyboard = el => { try { return el.matches(':focus-visible'); } catch (e) { return true; } }; // trình duyệt cũ không hiểu :focus-visible
  view.addEventListener('pointerover', ev => { if (ev.pointerType === 'mouse') tip(barOf(ev.target)); });
  view.addEventListener('pointerout', ev => { const b = barOf(ev.target); if (b && !b.contains(ev.relatedTarget)) tip(null); });
  view.addEventListener('focusin', ev => { const b = barOf(ev.target); if (b && byKeyboard(b)) tip(b); });
  view.addEventListener('focusout', ev => { if (barOf(ev.target)) tip(null); });
  window.addEventListener('resize', () => tip(null)); // cửa sổ đổi cỡ thì cột đổi chỗ, ô chữ cũ không còn đúng vị trí
  // Đang đứng ở một cột: mũi tên trái, phải đưa bàn phím sang cột bên cạnh; Enter hoặc phím cách để chọn cột đó.
  view.addEventListener('keydown', ev => {
    const b = barOf(ev.target), step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (!b || !step || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const list = $$('.bars button:not(:disabled)'), to = list[list.indexOf(b) + step];
    ev.preventDefault();
    if (to) to.focus();
  });
  // Phím Esc ở hộp nhắc nghĩa là "để sau", không làm mất các lời nhắc còn chờ.
  ringDlg.addEventListener('cancel', ev => { ev.preventDefault(); ACT['ring-later'](); });
  // Phím tắt trên máy tính: N để thêm việc, / để tìm.
  document.addEventListener('keydown', ev => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || dlg.open || ringDlg.open) return;
    if (ev.target.matches && ev.target.matches('input, textarea, select, [contenteditable]')) return;
    if (ev.key === 'n' || ev.key === 'N') { ev.preventDefault(); openForm(null); }
    else if (ev.key === '/') { ev.preventDefault(); if (page !== 'all') go('all'); $('#q').focus(); }
  });
  // Mở khoá tiếng chuông. Trên iPhone, lúc ngón tay vừa chạm xuống chưa được tính là "người dùng đã bấm";
  // phải là lúc nhấc tay lên (touchend, click). Vì vậy nghe cả mấy sự kiện này.
  for (const name of ['pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(name, unlockAudio, { passive: true, capture: true });
  window.addEventListener('storage', ev => { if (ev.key === KEY && ev.newValue && syncFromStorage()) { refresh(); arm(); } });
  // Quay lại app (mở lại thẻ, bật máy sau khi ngủ): soát ngay, không chờ đủ 20 giây.
  const wake = () => { if (!document.hidden) tick(); };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('pageshow', wake);
  window.addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); installEvt = ev; if (page === 'settings') refresh(); });
  window.addEventListener('appinstalled', () => { installEvt = null; if (page === 'settings') refresh(); });
  if (bc) bc.onmessage = ev => {
    const m = ev.data || {};
    if (m.type === 'hits' && Array.isArray(m.hits)) { syncFromStorage(); announce(m.hits, Date.now(), true, m.rang === true); refresh(); arm(); }
    else if (m.type === 'gone') dropRing(m.id);
  };
  // Địa chỉ có đuôi #add (từ lối tắt của app) hoặc #nhac=... (bấm vào thông báo khi app đang đóng).
  function fromHash() {
    const h = location.hash;
    if (!h) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* mở từ file thì thôi */ }
    const m = /^#nhac=(open|done|snooze):([\w-]{1,40})$/.exec(h);
    if (h === '#add') openForm(null); else if (m) onNote(m[2], m[1]);
  }

  load();
  ui.day = L.dayOf(Date.now()); ui.month = ui.day.slice(0, 7);
  render(); enter();
  tick();
  fromHash();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', ev => { const m = ev.data || {}; if (m.type === 'nhac' && typeof m.id === 'string') onNote(m.id, m.action); });
  }
  // Có máy chủ không? Máy chủ .NET tự điền địa chỉ API vào thẻ meta này. Mở app ở nơi khác thì thẻ để trống.
  const api = (($('meta[name="nhac-viec-may-chu"]') || {}).content || '').trim();
  if (S && api) S.start({
    base: api,
    read: () => { syncFromStorage(); return state; },
    adopt: adoptRemote,
    // Tình trạng đồng bộ đổi: chỉ sửa đúng mấy dòng chữ đó trong Cài đặt, không vẽ lại cả trang.
    changed: () => { const box = $('#sync'); if (!box) return; const html = syncHTML(); if (box.innerHTML !== html) box.innerHTML = html; },
    lost: n => toast(`${n} thay đổi ở máy này không được nhận, vì nơi khác đã sửa trước. App đã lấy bản mới nhất.`)
  });
})();
