// Nhắc việc: toàn bộ phép tính về ngày giờ, lịch nhắc và dữ liệu.
// File này không đụng tới giao diện, nên kiểm tra tự động được (mở test.html).
//  1. Ngày và giờ        4. Đổi dữ liệu (xong, hoãn, sửa, xoá)
//  2. Việc lặp lại       5. Chữ hiển thị
//  3. Lịch nhắc          6. Dọn dữ liệu, xuất sang Lịch (.ics)
//                        7. Báo cáo tháng
//                        8. Nhập việc từ file lịch
(function (root) {
  'use strict';
  const MIN = 60000, DAY = 86400000;
  const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
  const LEADS = [0, 5, 15, 30, 60, 1440]; // số phút báo trước được chọn
  const LOG_MAX = 300; // nhật ký giữ ngần này lần xong gần nhất (máy chủ cũng chỉ trả về ngần này)
  const WD = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const pad = n => String(n).padStart(2, '0');

  /* ---------- 1. Ngày và giờ ---------- */
  // Ngày luôn ở dạng chữ 'YYYY-MM-DD', giờ ở dạng 'HH:MM', theo giờ của máy đang dùng.
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parts = iso => iso.split('-').map(Number);
  const fromISO = iso => { const [y, m, d] = parts(iso); return new Date(y, m - 1, d); };
  const isISO = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;
  const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const addDays = (iso, n) => { const [y, m, d] = parts(iso); return toISO(new Date(y, m - 1, d + n)); };
  // Số ngày từ a đến b. Tính theo giờ UTC để không lệch khi đổi giờ mùa hè.
  const daysBetween = (a, b) => { const [y1, m1, d1] = parts(a), [y2, m2, d2] = parts(b); return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY); };
  const weekday = iso => fromISO(iso).getDay(); // 0 = Chủ nhật
  const daysIn = (y, m) => new Date(y, m, 0).getDate(); // m: 1 đến 12
  // Ngày + giờ thành một mốc thời gian (số mili giây), để so sánh với "bây giờ".
  const at = (iso, hhmm) => { const [y, m, d] = parts(iso), [h, mi] = hhmm.split(':').map(Number); return new Date(y, m - 1, d, h, mi).getTime(); };
  const clock = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const dayOf = ms => toISO(new Date(ms));
  const addMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  // Các ô của lịch tháng, tuần bắt đầu từ thứ Hai. Có cả vài ngày của tháng trước và tháng sau cho đủ hàng.
  function monthGrid(ym) {
    const [y, m] = ym.split('-').map(Number), first = `${y}-${pad(m)}-01`;
    const lead = (weekday(first) + 6) % 7;
    const cells = Math.ceil((lead + daysIn(y, m)) / 7) * 7;
    return Array.from({ length: cells }, (_, i) => addDays(first, i - lead));
  }

  /* ---------- 2. Việc lặp lại ---------- */
  // Lần lặp ngay sau ngày `iso`. `anchor` là ngày trong tháng người dùng chọn lúc đầu:
  // việc đặt ngày 31 thì tháng 2 rơi vào 28, sang tháng 3 vẫn quay lại 31.
  function step(task, iso) {
    const [y, m, d] = parts(iso), a = task.anchor || d;
    switch (task.repeat) {
      case 'daily': return addDays(iso, 1);
      case 'weekdays': { let n = addDays(iso, 1); while (weekday(n) === 0 || weekday(n) === 6) n = addDays(n, 1); return n; }
      case 'weekly': return addDays(iso, 7);
      case 'monthly': { const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1; return `${ny}-${pad(nm)}-${pad(Math.min(a, daysIn(ny, nm)))}`; }
      case 'yearly': return `${y + 1}-${pad(m)}-${pad(Math.min(a, daysIn(y + 1, m)))}`;
      default: return null;
    }
  }
  // Làm xong một lần thì lần tới là ngày nào: luôn sau hôm nay, những lần đã lỡ thì bỏ qua.
  function nextDate(task, today) {
    let n = step(task, task.date);
    for (let i = 0; n && n <= today && i < 5000; i++) n = step(task, n);
    return n;
  }
  // Việc này có rơi vào ngày `iso` không (tính cả các lần lặp về sau). Dùng để chấm trên lịch tháng.
  function occursOn(task, iso) {
    if (task.done || !task.date || iso < task.date) return false;
    if (iso === task.date) return true;
    const [y, m, d] = parts(iso), base = parts(task.date), a = task.anchor || base[2];
    switch (task.repeat) {
      case 'daily': return true;
      case 'weekdays': return weekday(iso) !== 0 && weekday(iso) !== 6;
      case 'weekly': return daysBetween(task.date, iso) % 7 === 0;
      case 'monthly': return d === Math.min(a, daysIn(y, m));
      case 'yearly': return m === base[1] && d === Math.min(a, daysIn(y, m));
      default: return false;
    }
  }

  /* ---------- 3. Lịch nhắc ---------- */
  // Giờ đến hạn. Việc cả ngày (không chọn giờ) được nhắc vào giờ đặt trong Cài đặt.
  const dueAt = (task, set) => (task.date ? at(task.date, task.time || set.allDay) : null);
  // Các lần nhắc của một việc: báo trước (nếu có), đúng giờ, và báo lại (nếu người dùng hoãn).
  function alerts(task, set) {
    const out = [];
    if (task.done) return out;
    const due = dueAt(task, set);
    if (due !== null) {
      if (task.lead > 0) out.push({ at: due - task.lead * MIN, kind: 'early' });
      out.push({ at: due, kind: 'due' });
    }
    if (task.snooze) out.push({ at: task.snooze, kind: 'snooze' });
    return out;
  }
  // `seen` là mốc "đã báo tới đây". Lần nhắc nào có giờ sau `seen` mà đã tới giờ thì cần báo.
  const pending = (task, now, set) => alerts(task, set).filter(a => a.at <= now && a.at > task.seen);
  // Gom các việc đến giờ nhắc và ghi lại là đã báo. Giao diện nhận danh sách này để báo cho người dùng.
  // `missed`: lẽ ra phải báo từ hơn 2 phút trước (lúc đó app đang đóng hoặc máy đang ngủ).
  function collect(state, now) {
    const hits = [];
    for (const t of state.tasks) {
      const list = pending(t, now, state.settings);
      if (!list.length) continue;
      const last = list.reduce((a, b) => (b.at > a.at ? b : a));
      hits.push({ id: t.id, kind: last.kind, at: last.at, missed: now - last.at > 2 * MIN });
      t.seen = now;
      if (t.snooze && t.snooze <= now) t.snooze = 0;
    }
    return hits;
  }
  // Giờ của lần nhắc sớm nhất còn chờ, để app hẹn giờ thức dậy đúng lúc. Không có thì null.
  function nextAt(state) {
    let best = null;
    for (const t of state.tasks) for (const a of alerts(t, state.settings)) if (a.at > t.seen && (best === null || a.at < best)) best = a.at;
    return best;
  }
  // Việc sắp đến hạn gần nhất, cho thẻ đầu trang.
  function nextUp(state, now) {
    let best = null;
    for (const t of state.tasks) {
      if (t.done || !t.date) continue;
      const due = dueAt(t, state.settings);
      if (due > now && (!best || due < best.at)) best = { task: t, at: due };
    }
    return best;
  }
  // Đã trễ chưa: việc có giờ thì trễ khi qua giờ, việc cả ngày thì trễ khi qua ngày.
  const isLate = (task, now) => !task.done && !!task.date && (task.time ? at(task.date, task.time) < now : task.date < dayOf(now));
  // Thứ tự: theo ngày, trong ngày thì việc cả ngày trước, rồi theo giờ. Việc chưa hẹn ngày nằm cuối.
  const byWhen = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || '') || a.created - b.created;
  // Chia việc vào các nhóm để hiển thị.
  function buckets(tasks, now) {
    const today = dayOf(now), open = tasks.filter(t => !t.done).sort(byWhen);
    return {
      overdue: open.filter(t => t.date && t.date < today),
      today: open.filter(t => t.date === today),
      upcoming: open.filter(t => t.date > today),
      nodate: open.filter(t => !t.date),
      done: tasks.filter(t => t.done).sort((a, b) => b.doneAt - a.doneAt)
    };
  }
  // Mọi lần xong mà app còn nhớ: việc thường đã xong, và các dòng nhật ký
  // (lần xong của việc lặp lại, và việc đã xong mà người dùng đã dọn khỏi danh sách).
  function doneAll(state) {
    const out = state.tasks.filter(t => t.done).map(t => ({ id: t.id, title: t.title, at: t.doneAt, task: true }));
    const had = new Set(out.map(d => d.id + '|' + d.at));
    for (const x of state.log) if (!had.has(x.id + '|' + x.at)) out.push({ id: x.id, title: x.title, at: x.at, task: false });
    return out;
  }
  // Những gì đã làm xong trong ngày `iso`, lần gần nhất đứng trước.
  const doneOn = (state, iso) => doneAll(state).filter(d => dayOf(d.at) === iso).sort((x, y) => y.at - x.at);

  /* ---------- 4. Đổi dữ liệu ---------- */
  // Đánh dấu xong. Việc lặp lại thì không đóng mà dời sang lần kế tiếp, và ghi một dòng vào nhật ký.
  function complete(state, id, now) {
    const t = state.tasks.find(x => x.id === id);
    if (!t || t.done) return null;
    t.snooze = 0; t.seen = Math.max(t.seen, now);
    if (t.date && t.repeat !== 'none') {
      state.log.unshift({ id: t.id, title: t.title, at: now });
      if (state.log.length > LOG_MAX) state.log.length = LOG_MAX;
      t.date = nextDate(t, dayOf(now));
      t.count += 1;
      return { next: t.date };
    }
    t.done = true; t.doneAt = now;
    return { next: null };
  }
  function reopen(state, id) {
    const t = state.tasks.find(x => x.id === id);
    if (t) { t.done = false; t.doneAt = 0; }
  }
  // Hoãn: hẹn báo lại lúc `until`. Hạn của việc không đổi.
  function snooze(state, id, until, now) {
    const t = state.tasks.find(x => x.id === id);
    if (t) { t.snooze = until; t.seen = Math.max(t.seen, now); }
  }
  function remove(state, id) { state.tasks = state.tasks.filter(x => x.id !== id); }
  // Dọn các việc đã xong khỏi danh sách. Mỗi việc để lại một dòng trong nhật ký,
  // nên Báo cáo và Lịch vẫn nhớ là việc đó đã làm. Trả về số việc đã dọn.
  function clearDone(state) {
    const gone = state.tasks.filter(t => t.done);
    if (!gone.length) return 0;
    const had = new Set(state.log.map(x => x.id + '|' + x.at));
    state.tasks = state.tasks.filter(t => !t.done);
    for (const t of gone) if (!had.has(t.id + '|' + t.doneAt)) state.log.push({ id: t.id, title: t.title, at: t.doneAt });
    state.log.sort((a, b) => b.at - a.at);
    if (state.log.length > LOG_MAX) state.log.length = LOG_MAX;
    return gone.length;
  }
  // Sửa một việc. Đổi ngày, giờ hay mức báo trước thì chỉ nhắc các mốc từ bây giờ trở đi.
  function edit(task, f, now) {
    const date = isISO(f.date) ? f.date : '';
    const next = { title: String(f.title).trim().slice(0, 200), note: String(f.note || '').slice(0, 2000), date, time: date && isTime(f.time) ? f.time : '', repeat: date && REPEATS.includes(f.repeat) ? f.repeat : 'none', lead: LEADS.includes(Number(f.lead)) ? Number(f.lead) : 0, star: !!f.star };
    const moved = task.date !== next.date || task.time !== next.time || task.lead !== next.lead;
    if (task.date !== next.date) task.anchor = date ? parts(date)[2] : 0;
    Object.assign(task, next);
    if (moved) { task.seen = now; task.snooze = 0; }
    return task;
  }

  /* ---------- 5. Chữ hiển thị ---------- */
  // "Hôm nay", "Ngày mai", "Hôm qua", còn lại là "Thứ Tư, 23/12" (khác năm thì thêm năm).
  function dayName(iso, today) {
    const n = daysBetween(today, iso), [y, m, d] = parts(iso);
    if (n === 0) return 'Hôm nay';
    if (n === 1) return 'Ngày mai';
    if (n === -1) return 'Hôm qua';
    return `${WD[weekday(iso)]}, ${d}/${m}${y !== parts(today)[0] ? '/' + y : ''}`;
  }
  const longDate = iso => { const [, m, d] = parts(iso); return `${WD[weekday(iso)]}, ${d} tháng ${m}`; };
  // Khoảng thời gian nói bằng lời: 45 phút, 2 giờ 5 phút, 3 ngày.
  function span(ms) {
    const min = Math.max(1, Math.round(Math.abs(ms) / MIN));
    if (min < 60) return `${min} phút`;
    if (min < 1440) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h} giờ ${m} phút` : `${h} giờ`; }
    return `${Math.round(min / 1440)} ngày`;
  }
  function lateText(task, now) {
    const today = dayOf(now);
    return task.date < today ? `trễ ${daysBetween(task.date, today)} ngày` : `trễ ${span(now - at(task.date, task.time))}`;
  }
  function repeatText(task) {
    if (!task.date) return '';
    const [, m, d] = parts(task.date), a = task.anchor || d;
    switch (task.repeat) {
      case 'daily': return 'Hằng ngày';
      case 'weekdays': return 'Thứ Hai đến thứ Sáu';
      case 'weekly': return `${WD[weekday(task.date)]} hằng tuần`;
      case 'monthly': return `Ngày ${a} hằng tháng`;
      case 'yearly': return `${a}/${m} hằng năm`;
      default: return '';
    }
  }
  const LEAD_NAMES = { 0: 'Không báo trước', 5: 'Trước 5 phút', 15: 'Trước 15 phút', 30: 'Trước 30 phút', 60: 'Trước 1 giờ', 1440: 'Trước 1 ngày' };
  const lower = s => (/^(Hôm|Ngày)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  // Câu tóm tắt trong form thêm việc: app sẽ nhắc lúc nào. `warn` = cần người dùng để ý.
  function summary(d, now, set) {
    if (!d.date) return { text: 'Chưa hẹn ngày nên app sẽ không nhắc việc này.', warn: false };
    const today = dayOf(now), due = at(d.date, d.time || set.allDay);
    const times = (d.lead > 0 ? [due - d.lead * MIN, due] : [due]).filter(x => x > now);
    const rep = d.repeat && d.repeat !== 'none' ? ` Lặp lại: ${repeatText({ date: d.date, repeat: d.repeat, anchor: parts(d.date)[2] })}.` : '';
    if (!times.length) {
      const text = !d.time && d.date === today ? `Việc cả ngày được nhắc lúc ${set.allDay}, hôm nay đã qua giờ đó. Muốn được nhắc thì chọn giờ.` : 'Giờ này đã qua nên app không nhắc nữa. Việc sẽ nằm ở mục Quá hạn.';
      return { text: text + rep, warn: true };
    }
    const say = ms => `${clock(ms)} ${lower(dayName(dayOf(ms), today))}`;
    const when = times.length === 2 && dayOf(times[0]) === dayOf(times[1]) ? `${clock(times[0])} và ${say(times[1])}` : times.map(say).join(' và ');
    return { text: `${d.time ? 'Sẽ nhắc lúc' : 'Việc cả ngày, sẽ nhắc lúc'} ${when}.${rep}`, warn: false };
  }
  // Bỏ dấu và viết thường, để gõ "hop" vẫn tìm ra "Họp".
  const plain = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

  /* ---------- 6. Dọn dữ liệu, xuất sang Lịch ---------- */
  const uid = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const defaults = () => ({ v: 1, tasks: [], log: [], settings: { allDay: '08:00', lead: 0, sound: true, asked: false } });
  // Một số nguyên dương hợp lệ, không thì lấy giá trị thay thế `d`. Số lẻ thì bỏ phần lẻ, số quá lớn thì chặn lại
  // ở mốc xa nhất mà kiểu ngày giờ của JavaScript chứa được (máy chủ và cơ sở dữ liệu chỉ nhận số nguyên).
  const FAR = 8.64e15;
  const num = (v, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, FAR) : d; };
  // Đưa một việc về đúng khuôn. Dữ liệu đọc từ máy hay từ file sao lưu đều đi qua đây; sai quá thì trả null.
  function cleanTask(r, now) {
    if (!r || typeof r !== 'object') return null;
    const title = String(r.title || '').trim().slice(0, 200);
    if (!title) return null;
    const date = isISO(r.date) ? r.date : '', done = !!r.done;
    return {
      id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : uid(),
      title, note: String(r.note || '').slice(0, 2000),
      date, time: date && isTime(r.time) ? r.time : '',
      repeat: date && REPEATS.includes(r.repeat) ? r.repeat : 'none',
      anchor: date ? Math.min(31, Math.max(parts(date)[2], Math.floor(num(r.anchor, 0)))) : 0,
      lead: LEADS.includes(Number(r.lead)) ? Number(r.lead) : 0,
      star: !!r.star, done, doneAt: done ? num(r.doneAt, now) : 0,
      snooze: num(r.snooze, 0), seen: Math.min(num(r.seen, now), now),
      created: num(r.created, now), count: Math.min(num(r.count, 0), 1e9)
    };
  }
  function cleanState(raw, now) {
    const s = defaults();
    if (!raw || typeof raw !== 'object') return s;
    const ids = new Set();
    for (const r of Array.isArray(raw.tasks) ? raw.tasks : []) {
      const t = cleanTask(r, now);
      if (!t) continue;
      while (ids.has(t.id)) t.id = uid();
      ids.add(t.id); s.tasks.push(t);
    }
    s.log = (Array.isArray(raw.log) ? raw.log : []).filter(x => x && typeof x.title === 'string' && num(x.at, 0)).slice(0, LOG_MAX).map(x => ({ id: String(x.id || ''), title: x.title.slice(0, 200), at: num(x.at, 0) }));
    const set = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    if (isTime(set.allDay)) s.settings.allDay = set.allDay;
    if (LEADS.includes(Number(set.lead))) s.settings.lead = Number(set.lead);
    if (typeof set.sound === 'boolean') s.settings.sound = set.sound;
    s.settings.asked = !!set.asked;
    return s;
  }

  // File .ics là kiểu file mà Lịch của iPhone, Google và Outlook đều đọc được.
  const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  // Mỗi dòng trong file .ics dài tối đa 75 byte; dòng dài thì xuống dòng và thụt vào 1 dấu cách.
  function fold(line) {
    const out = [];
    let cur = '', size = 0;
    for (const ch of line) {
      const c = ch.codePointAt(0), n = c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
      if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
      cur += ch; size += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  // Khoảng thời gian kiểu .ics: 0 phút là PT0M, 8 giờ là PT8H, trước 15 phút là -PT15M.
  const icsSpan = min => { const a = Math.abs(min), h = Math.floor(a / 60), m = a % 60; return (min < 0 ? '-' : '') + 'PT' + (h ? h + 'H' : '') + (m || !h ? m + 'M' : ''); };
  function icsEvent(t, set, stamp) {
    const day = iso => iso.replace(/-/g, ''), out = ['BEGIN:VEVENT', `UID:${t.id}@nhac-viec`, `DTSTAMP:${new Date(stamp).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`];
    if (t.time) {
      const end = at(t.date, t.time) + 30 * MIN;
      out.push(`DTSTART:${day(t.date)}T${t.time.replace(':', '')}00`, `DTEND:${day(dayOf(end))}T${clock(end).replace(':', '')}00`);
    } else out.push(`DTSTART;VALUE=DATE:${day(t.date)}`, `DTEND;VALUE=DATE:${day(addDays(t.date, 1))}`);
    out.push(`SUMMARY:${icsText(t.title)}`);
    if (t.note) out.push(`DESCRIPTION:${icsText(t.note)}`);
    const a = t.anchor || parts(t.date)[2];
    // Việc hằng tháng đặt ngày 29 đến 31: lấy ngày cuối cùng có thật trong tháng, giống cách app tính.
    const rule = { daily: 'FREQ=DAILY', weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'FREQ=WEEKLY', monthly: a > 28 ? `FREQ=MONTHLY;BYMONTHDAY=${[28, 29, 30, 31].filter(d => d <= a).join(',')};BYSETPOS=-1` : 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' }[t.repeat];
    if (rule) out.push('RRULE:' + rule);
    // Việc cả ngày bắt đầu từ 0 giờ, nên chuông đặt lệch tới giờ nhắc trong Cài đặt.
    const [h, m] = set.allDay.split(':').map(Number), base = t.time ? 0 : h * 60 + m;
    for (const off of t.lead > 0 ? [base - t.lead, base] : [base]) out.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(t.title)}`, `TRIGGER:${icsSpan(off)}`, 'END:VALARM');
    out.push('END:VEVENT');
    return out;
  }
  function ics(tasks, set, stamp) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nhac viec//VI', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    for (const t of tasks) if (t.date && !t.done) lines.push(...icsEvent(t, set, stamp));
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  /* ---------- 7. Báo cáo tháng ---------- */
  const monthOf = ms => dayOf(ms).slice(0, 7); // 'YYYY-MM'
  const dayMonth = iso => { const [, m, d] = parts(iso); return `${d}/${m}`; };
  // Báo cáo của tháng `ym` ('YYYY-MM'): xong bao nhiêu việc, mỗi ngày mấy việc, làm những gì, còn việc nào dang dở.
  // Mỗi lần xong tính là một việc: việc lặp lại làm 20 lần thì tính 20.
  function report(state, ym, now) {
    const [y, m] = ym.split('-').map(Number), last = addMonth(ym, -1);
    const all = doneAll(state), list = all.filter(d => monthOf(d.at) === ym).sort((a, b) => b.at - a.at);
    const days = Array.from({ length: daysIn(y, m) }, (_, i) => ({ iso: `${ym}-${pad(i + 1)}`, n: 0 }));
    for (const d of list) days[new Date(d.at).getDate() - 1].n++;
    // Gom các lần xong cùng tên thành một dòng ("Uống thuốc", 20 lần). Tên và giờ lấy của lần gần nhất.
    // Chỉ bỏ qua chữ hoa chữ thường và dấu cách thừa. Dấu thanh phải giữ: "họp nhóm" và "hộp nhôm" là hai việc khác nhau.
    const byName = new Map();
    for (const d of list) { const k = d.title.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim(), g = byName.get(k); if (g) g.n++; else byName.set(k, { title: d.title, n: 1, at: d.at }); }
    let best = null; // ngày xong nhiều việc nhất; bằng nhau thì lấy ngày gần đây hơn
    for (const d of days) if (d.n && (!best || d.n >= best.n)) best = d;
    const open = state.tasks.filter(t => !t.done && t.date.slice(0, 7) === ym).sort(byWhen);
    const oldest = state.log.reduce((a, x) => Math.min(a, x.at), now);
    return {
      ym, year: y, month: m, current: ym === monthOf(now),
      total: list.length, prev: all.filter(d => monthOf(d.at) === last).length,
      days, active: days.filter(d => d.n).length, best,
      groups: [...byName.values()].sort((a, b) => b.n - a.n || b.at - a.at),
      open, late: open.filter(t => isLate(t, now)).length,
      // Nhật ký chỉ giữ LOG_MAX lần xong gần nhất, nên tháng quá cũ có thể thiếu số liệu.
      partial: state.log.length >= LOG_MAX && ym <= monthOf(oldest)
    };
  }
  // Tháng sớm nhất còn dấu vết (có việc ghi, hẹn hay xong trong tháng đó), để nút "tháng trước" biết dừng ở đâu.
  function firstMonth(state, now) {
    let first = monthOf(now);
    const see = k => { if (k && k < first) first = k; };
    for (const t of state.tasks) { see(monthOf(t.created)); see(t.date.slice(0, 7)); if (t.done) see(monthOf(t.doneAt)); }
    for (const x of state.log) see(monthOf(x.at));
    return first;
  }
  // Mốc trên cùng của trục đứng trong biểu đồ: số tròn, chia đôi ra vẫn là số nguyên, không nhỏ hơn 2.
  const axisTop = max => { const s = max <= 10 ? 2 : max <= 20 ? 4 : max <= 50 ? 10 : max <= 100 ? 20 : 100; return Math.max(2, Math.ceil(max / s) * s); };
  // Bản chữ của báo cáo, để dán vào tin nhắn hay email. `r` là kết quả của report().
  function reportText(r, now) {
    const out = [`Báo cáo tháng ${r.month}/${r.year}${r.current ? ` (tính đến ${dayMonth(dayOf(now))})` : ''}`];
    out.push(r.total ? `Đã xong: ${r.total} việc (${r.active} ngày có việc xong).` : 'Đã xong: chưa có việc nào.');
    if (r.open.length) out.push(`Chưa xong: ${r.open.length} việc${r.late ? `, trong đó ${r.late} việc quá hạn` : ''}.`);
    if (r.groups.length) out.push('', 'ĐÃ XONG', ...r.groups.map(g => `- ${g.title} (${g.n > 1 ? g.n + ' lần' : dayMonth(dayOf(g.at))})`));
    if (r.open.length) out.push('', 'CHƯA XONG', ...r.open.map(t => `- ${t.title} (hẹn ${dayMonth(t.date)}${isLate(t, now) ? ', quá hạn' : ''})`));
    if (r.partial) out.push('', `Ghi chú: app chỉ giữ ${LOG_MAX} lần xong gần nhất, nên tháng này có thể thiếu.`);
    return out.join('\n');
  }

  /* ---------- 8. Nhập việc từ file lịch ---------- */
  // File lịch là một danh sách việc soạn sẵn ở ngoài app, ví dụ lịch học của một tháng:
  //   { "app": "nhac-viec", "kind": "lich", "name": "Lịch học tháng 12/2026",
  //     "tasks": [ { "id": "hoc-b01", "title": "Học buổi 1", "date": "2026-12-24", "note": "..." } ] }
  // Mỗi việc ghi được: id, title, note, date, time, repeat, lead, star. Chỉ title là bắt buộc.
  // Khác file sao lưu: nhập file lịch không thay việc đang có, chỉ thêm vào. Mã (id) của từng việc quyết định:
  //   - mã chưa có trong máy: thêm việc mới;
  //   - mã đã có, việc chưa xong: sửa việc theo file (ví dụ file tháng sau dời ngày một buổi còn nợ);
  //   - mã đã có, việc đã xong (kể cả đã dọn khỏi danh sách): để yên, không thêm lại.
  const PLAN_MAX = 500; // một file lịch nhận tối đa ngần này việc
  const PLAN_KEYS = ['title', 'note', 'date', 'time', 'repeat', 'lead', 'star'];
  const isPlan = o => !!o && typeof o === 'object' && o.app === 'nhac-viec' && o.kind === 'lich' && Array.isArray(o.tasks);
  // Việc không ghi mã thì mã được tính từ chính nội dung của nó. Cùng nội dung thì cùng mã,
  // nên nhập lại file không sinh ra việc trùng.
  function contentId(s) {
    let a = 2166136261, b = 5381;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) ^ c) | 0; }
    return 'f' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }
  // Xem file lịch sẽ đổi gì trong dữ liệu. Hàm này chưa đổi gì: giao diện dùng kết quả để hỏi người dùng trước.
  //   add: các việc sẽ thêm        put: các việc đang có sẽ sửa, dạng { id, from, to }
  //   same: việc đã có y hệt       done: việc đã xong nên để yên
  //   bad: dòng hỏng (không có tên, hoặc trùng mã với một dòng phía trên trong file)
  //   over: số dòng bị bỏ vì file dài quá PLAN_MAX
  function planImport(state, file, now) {
    const f = isPlan(file) ? file : { tasks: [] };
    const out = { name: typeof f.name === 'string' ? f.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '', add: [], put: [], same: 0, done: 0, bad: 0, over: Math.max(0, f.tasks.length - PLAN_MAX) };
    const have = new Map(state.tasks.map(t => [t.id, t])), logged = new Set(state.log.map(x => x.id)), used = new Set(), today = dayOf(now);
    for (const raw of f.tasks.slice(0, PLAN_MAX)) {
      const r = raw && typeof raw === 'object' ? raw : {};
      // Chỉ lấy những gì một file lịch được mang. "Đã xong", "đã báo", số lần xong là chuyện của app, không lấy từ file.
      const t = cleanTask({ title: typeof r.title === 'string' ? r.title : '', note: typeof r.note === 'string' ? r.note : '', date: r.date, time: r.time, repeat: r.repeat, lead: r.lead, star: r.star === true }, now);
      if (!t) { out.bad++; continue; }
      t.id = typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : contentId([t.title, t.date, t.time, t.repeat].join('|'));
      if (used.has(t.id)) { out.bad++; continue; }
      used.add(t.id);
      // Việc lặp lại mà ngày bắt đầu đã qua: tính từ lần lặp gần nhất kể từ hôm nay, để vừa nhập xong không bị "quá hạn".
      if (t.repeat !== 'none' && t.date < today) { t.date = nextDate(t, addDays(today, -1)); t.anchor = Math.max(t.anchor, parts(t.date)[2]); }
      const old = have.get(t.id);
      // Không còn trong danh sách: việc thường mà nhật ký ghi đã xong thì thôi; còn lại (chưa từng có, hoặc đã bị xoá) thì thêm.
      if (!old) { if (t.repeat === 'none' && logged.has(t.id)) out.done++; else out.add.push(t); continue; }
      if (old.done) { out.done++; continue; }
      // Việc lặp lại đang chạy: ngày của nó đã tự dời theo các lần xong. Đừng kéo nó lùi về ngày ghi trong file.
      if (t.repeat !== 'none' && t.repeat === old.repeat && old.date > t.date && occursOn(t, old.date)) { t.date = old.date; t.anchor = old.anchor; }
      if (PLAN_KEYS.every(k => old[k] === t[k])) out.same++; else out.put.push({ id: t.id, from: old, to: t });
    }
    return out;
  }
  // Làm theo kết quả của planImport(). Trả về số việc đã thêm và số việc đã sửa.
  function applyImport(state, plan, now) {
    const have = new Map(state.tasks.map(t => [t.id, t]));
    let add = 0, put = 0;
    for (const t of plan.add) if (!have.has(t.id)) { state.tasks.push(t); have.set(t.id, t); add++; }
    // edit() đặt lại "ngày gốc" theo ngày mới. Việc hằng tháng đặt ngày 31 mà lần tới rơi vào 28/2 thì vẫn phải nhớ số 31.
    for (const p of plan.put) { const t = have.get(p.id); if (t && !t.done) { edit(t, p.to, now); if (t.date) t.anchor = p.to.anchor; put++; } }
    return { add, put };
  }

  root.Logic = {
    MIN, DAY, REPEATS, LEADS, LEAD_NAMES, WD, LOG_MAX,
    toISO, isISO, isTime, addDays, daysBetween, weekday, daysIn, at, clock, dayOf, addMonth, monthGrid,
    step, nextDate, occursOn,
    dueAt, alerts, pending, collect, nextAt, nextUp, isLate, byWhen, buckets, doneAll, doneOn,
    complete, reopen, snooze, remove, clearDone, edit,
    dayName, longDate, span, lateText, repeatText, lower, summary, plain,
    uid, defaults, cleanTask, cleanState, fold, icsSpan, ics,
    report, firstMonth, axisTop, reportText,
    PLAN_MAX, isPlan, planImport, applyImport
  };
})(typeof window !== 'undefined' ? window : globalThis);
