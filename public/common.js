const $ = s => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
const hhmm = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' });

async function api(url, data) {
  const o = data === undefined ? {} : { method: 'POST', headers: { 'X-App': '1' }, body: data instanceof Blob ? data : JSON.stringify(data) };
  try {
    const r = await fetch(url, o);
    return await r.json();
  } catch { return { error: 'Mất kết nối với máy chủ. Kiểm tra mạng rồi thử lại.', offline: true }; }
}

// Link mở sẵn có mã sau dấu #: tự đăng nhập rồi xóa mã khỏi thanh địa chỉ.
async function hashLogin() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.get('ma')) return;
  const r = await api('/api/login', { code: h.get('ma'), name: h.get('ten') || '' });
  if (!r.offline) history.replaceState(null, '', location.pathname);
  if (r.error) alert(r.offline ? r.error : 'Link này không còn dùng được. Xin quản trị link mới.');
}

// Che trang bằng một khung (đăng nhập, đổi mật khẩu, báo chưa có quyền) và trả lại trang khi xong.
function gate(title) {
  const f = el('form', 'login'), m = el('p', 'err'), rest = [...document.body.children];
  m.setAttribute('role', 'alert'); f.append(el('h1', '', title));
  rest.forEach(x => { x.dataset.h = x.hidden ? 1 : ''; x.hidden = true; });
  document.body.append(f); document.body.classList.add('gate');
  return { f, m, close() { f.remove(); document.body.classList.remove('gate'); rest.forEach(x => { x.hidden = !!x.dataset.h; }); },
    field(txt, type, ac) { const l = el('label', '', txt), i = el('input'); i.type = type; i.autocomplete = ac; i.name = ac; l.append(i); f.append(l); return i; } };
}
// Ô email chỉ cần gõ phần trước @; đuôi công ty hiện sẵn bên phải và tự ẩn khi gõ hoặc dán email đầy đủ.
const fullMail = (v, tail) => { v = v.trim(); return v && !v.includes('@') && tail ? `${v}@${tail}` : v; };
function mailBox(i, tail) {
  let w = i.closest('.mailbox'), s; if (!tail) return;
  if (!w) { w = el('span', 'mailbox'); i.replaceWith(w); s = el('span', 'tail'); w.append(i, s); i.addEventListener('input', () => { s.hidden = i.value.includes('@'); }); } else s = w.lastChild;
  s.textContent = '@' + tail; s.hidden = i.value.includes('@');
}
const logout = async () => { await api('/api/dang-xuat', {}); location.reload(); };

function loginForm(admin, tail) {
  return new Promise(done => {
    const g = gate(admin ? 'Đăng nhập quản trị' : 'Đăng nhập điểm danh'), { f, m } = g, seg = el('div', 'seg2'), b = el('button', 'main', 'Vào hệ thống');
    const tA = el('button', '', 'Tài khoản'), tB = el('button', '', admin ? 'Mã quản trị' : 'Mã lễ tân'); tA.type = tB.type = 'button'; seg.append(tA, tB); f.append(seg);
    const mail = g.field('Email', 'text', 'username'), pw = g.field('Mật khẩu', 'password', 'current-password');
    const n = admin ? null : g.field('Họ tên người quét (không bắt buộc)', 'text', 'name'), c = g.field(admin ? 'Mã quản trị' : 'Mã đăng nhập', 'password', 'off');
    const mailL = mail.parentElement; mail.inputMode = 'email'; mail.autocapitalize = 'off'; mail.spellcheck = false;
    if (n) n.value = localStorage.getItem('ten') || '';
    f.append(m, b);
    const pre = new URLSearchParams(location.hash.slice(1)).get('tk'); let own;
    const mode = v => {
      own = v; tA.setAttribute('aria-pressed', v); tB.setAttribute('aria-pressed', !v); m.textContent = '';
      mailL.hidden = pw.parentElement.hidden = !v; mail.required = pw.required = v;
      for (const x of [n, c]) if (x) x.parentElement.hidden = v;
      c.required = !v; (v ? (mail.value ? pw : mail) : c).focus();
    };
    mail.value = pre || localStorage.getItem('tk') || '';
    mailBox(mail, tail);
    tA.onclick = () => mode(true); tB.onclick = () => mode(false); mode(!!mail.value || localStorage.getItem('cach') !== 'ma');
    f.onsubmit = async e => {
      e.preventDefault(); b.disabled = true;
      const r = await api('/api/login', own ? { email: fullMail(mail.value, tail), password: pw.value } : { code: c.value, name: n ? n.value : '' }); b.disabled = false;
      if (r.error) { m.textContent = r.error; (own ? pw : c).select(); return; }
      if (admin && r.role === 'staff') { m.textContent = 'Đây là mã của lễ tân, không mở được trang quản trị.'; return; }
      if (n && !own) localStorage.setItem('ten', n.value.trim());
      localStorage.setItem('cach', own ? 'tk' : 'ma'); if (own) localStorage.setItem('tk', mail.value.trim()); else localStorage.removeItem('tk');
      if (pre) history.replaceState(null, '', location.pathname);
      g.close(); done();
    };
  });
}
// first: lần đầu đăng nhập bằng mật khẩu tạm nên không hỏi lại mật khẩu cũ.
function passwordForm(first) {
  return new Promise(done => {
    const g = gate(first ? 'Đặt mật khẩu của bạn' : 'Đổi mật khẩu'), { f, m } = g;
    if (first) f.append(el('p', 'mut', 'Mật khẩu vừa dùng là mật khẩu tạm. Đặt mật khẩu mới để bắt đầu làm việc.'));
    const old = first ? null : g.field('Mật khẩu hiện tại', 'password', 'current-password'), a = g.field('Mật khẩu mới (ít nhất 8 ký tự)', 'password', 'new-password'), z = g.field('Nhập lại mật khẩu mới', 'password', 'new-password');
    const b = el('button', 'main', 'Lưu mật khẩu'), x = el('button', '', first ? 'Đăng xuất' : 'Quay lại'); x.type = 'button';
    f.append(m, b, x); (old || a).focus();
    x.onclick = () => { if (first) logout(); else { g.close(); done(false); } };
    f.onsubmit = async e => {
      e.preventDefault(); if (a.value !== z.value) { m.textContent = 'Hai lần nhập mật khẩu mới chưa giống nhau.'; return; }
      b.disabled = true; const r = await api('/api/mat-khau', { cu: old ? old.value : '', moi: a.value }); b.disabled = false;
      if (r.error) { m.textContent = r.error; return; }
      g.close(); done(true);
    };
  });
}
function denied(text) {
  const g = gate('Chưa được giao việc này'), a = el('a', 'btn', 'Về trang Tổng quan'), b = el('button', '', 'Đăng nhập tài khoản khác'); a.href = '/'; b.type = 'button'; b.onclick = logout;
  g.f.append(el('p', '', text), a, b); return new Promise(() => {});
}
// Trả về dữ liệu của url khi đã đăng nhập đúng quyền; chưa thì hiện khung phù hợp.
async function needLogin(url) {
  for (;;) {
    const r = await api(url);
    if (r.login) await loginForm(url === '/api/admin', r.mail);
    else if (r.newPw) await passwordForm(true);
    else if (r.denied) await denied(r.error);
    else return r;
  }
}
async function needAdmin(job) {
  const r = await needLogin('/api/admin');
  if (job && !r.me.top && !r.me.jobs.includes(job)) await denied('Tài khoản của bạn chưa được giao phần việc này. Liên hệ người quản trị nếu cần.');
  return r;
}

// Loại vật thể; sơ đồ nạp từ Excel chỉ có chữ nên đoán theo chữ.
const kind = i => i.k || (i.round ? '' : /^(sân khấu|bục)/i.test(i.label) ? 'stage' : /^(bàn lễ tân|lễ tân)/i.test(i.label) ? 'desk' : /^(màn hình|màn led|led)/i.test(i.label) ? 'screen' : '');
const svgEl = (tag, o) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in o) e.setAttribute(k, o[k]); return e; };
// Ký hiệu cửa mở như trên bản vẽ: cánh cửa và cung quay.
function doorSvg(r) { const s = svgEl('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' }); s.append(svgEl('path', { d: 'M4 96V4A92 92 0 0 1 96 96Z', transform: `rotate(${r * 90} 50 50)` })); return s; }
// ---------- tường nhiều điểm ----------
// Đoạn cong giữa hai điểm: b là độ cong (tang của một phần tư góc ở tâm), dương thì cong sang trái hướng đi.
function wallArc(a, b, k, n = 14) {
  const dx = b[0] - a[0], dy = b[1] - a[1], c = Math.hypot(dx, dy); if (!c || !k) return [];
  const nx = dy / c, ny = -dx / c, R = c * (1 + k * k) / (4 * k), s = k * c / 2, x = (a[0] + b[0]) / 2 + nx * (s - R), y = (a[1] + b[1]) / 2 + ny * (s - R), a0 = Math.atan2(a[1] - y, a[0] - x), T = 4 * Math.atan(k), P = [];
  for (let i = 1; i < n; i++) P.push([x + Math.abs(R) * Math.cos(a0 + T * i / n), y + Math.abs(R) * Math.sin(a0 + T * i / n)]);
  return P;
}
function wallPath({ p, c, rr = 0 }) {
  const n = p.length, f = v => +v.toFixed(1), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  // Chỗ bo góc: lùi vào hai phía của điểm, không quá nửa đoạn kề.
  const cut = p.map((v, i) => {
    if (!rr || !c && (i === 0 || i === n - 1)) return null; const a = p[(i - 1 + n) % n], b = p[(i + 1) % n]; if (a[2] || v[2]) return null;
    const la = dist(a, v), lb = dist(b, v); if (la < 2 || lb < 2) return null;
    const ua = [(a[0] - v[0]) / la, (a[1] - v[1]) / la], ub = [(b[0] - v[0]) / lb, (b[1] - v[1]) / lb], g = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1]))); if (g > 3.1 || g < .05) return null;
    const t = Math.min(rr / Math.tan(g / 2), la / 2, lb / 2);
    return { a: [v[0] + ua[0] * t, v[1] + ua[1] * t], b: [v[0] + ub[0] * t, v[1] + ub[1] * t], r: t * Math.tan(g / 2), s: ua[0] * ub[1] - ua[1] * ub[0] < 0 ? 1 : 0 };
  });
  const s0 = cut[0] ? cut[0].b : p[0]; let d = `M${f(s0[0])} ${f(s0[1])}`;
  for (let i = 0; i < (c ? n : n - 1); i++) {
    const j = (i + 1) % n, e = cut[j] ? cut[j].a : p[j], k = p[i][2];
    if (k) { const L = dist(p[i], p[j]), R = L * (1 + k * k) / (4 * Math.abs(k)); d += `A${f(R)} ${f(R)} 0 ${Math.abs(k) > 1 ? 1 : 0} ${k > 0 ? 1 : 0} ${f(e[0])} ${f(e[1])}`; } else d += `L${f(e[0])} ${f(e[1])}`;
    if (cut[j]) d += `A${f(cut[j].r)} ${f(cut[j].r)} 0 0 ${cut[j].s} ${f(cut[j].b[0])} ${f(cut[j].b[1])}`;
  }
  return d + (c ? 'Z' : '');
}
function wallSvg(i) {
  const s = svgEl('svg', { viewBox: `0 0 ${i.w} ${i.h}`, preserveAspectRatio: 'none' }), d = wallPath(i);
  if (i.c) s.append(svgEl('path', { d, class: 'floor' }));
  s.append(svgEl('path', { d, 'stroke-width': i.t }), svgEl('path', { d, 'stroke-width': Math.max(1, i.t * .45), class: 'in' })); return s;
}
// Nét kiến trúc lấy từ bản vẽ AutoCAD.
function cadSvg(c) {
  const s = svgEl('svg', { viewBox: `0 0 ${c.w} ${c.h}`, class: 'cad', preserveAspectRatio: 'none' }); s.append(svgEl('path', { d: c.d }));
  for (const t of c.t || []) { const e = svgEl('text', { x: t.x, y: t.y, 'font-size': t.h, transform: `rotate(${t.r} ${t.x} ${t.y})` }); e.textContent = t.s; s.append(e); }
  return s;
}
// Một ô trên sơ đồ, dùng chung cho màn chiếu, điện thoại và trang thiết kế.
function mapItem(i, p, names = true) {
  const k = !i.seat && kind(i), d = el('div', i.seat ? 'seat' + (p ? (p.at ? ' on' : '') : ' free') : 'lab' + (i.round ? ' round' : k ? ' k-' + k : ''));
  if (i.a) { d.style.transform = `rotate(${i.a}deg)`; if (i.a > 90 && i.a <= 270) d.classList.add('flip'); }
  if (i.seat) {
    d.dataset.seat = i.seat; d.append(el('b', '', i.seat));
    if (p && names) { d.append(el('span', '', p.name)); d.title = `${p.name}${p.dept ? ' - ' + p.dept : ''}`; }
  } else if (k === 'wall' && i.p) { d.classList.add('poly'); d.append(wallSvg(i)); } else if (k === 'door') { d.append(doorSvg(i.r || 0), el('span', '', i.label)); } else if (k !== 'wall' && k !== 'col') d.append(el('span', '', i.label));
  return d;
}
// Cỡ chữ theo kích thước thật của ô (px).
function fontFit(d, i, w, h, names = true) {
  const cl = (a, x, b) => Math.max(a, Math.min(x, b)) + 'px';
  d.style.setProperty('--fs-code', names ? cl(5, Math.min(w * .2, h * .25), 30) : cl(6, Math.min(w * .3, h * .5, w / Math.max(3, (i.seat || '').length) * 1.35), 24));
  d.style.setProperty('--fs-name', cl(5, Math.min(w * .12, h * .235), 26));
  d.style.setProperty('--fs-lab', cl(7, Math.min(h * (i.round ? .22 : .5), w / Math.max(4, (i.label || '').length) * 1.12), 34));
}

function drawMap(box, layout, people, { names = true, phone = false } = {}) {
  const bySeat = new Map(people.filter(p => p.seat).map(p => [p.seat, p])), byId = new Map(), all = [];
  const inner = el('div', 'map'); box.replaceChildren(inner);
  const { w: W, h: H } = layout, seats = layout.items.filter(i => i.seat);
  if (layout.cad) { const c = layout.cad, s = cadSvg(c); Object.assign(s.style, { left: c.x / W * 100 + '%', top: c.y / H * 100 + '%', width: c.w / W * 100 + '%', height: c.h / H * 100 + '%' }); inner.append(s); }
  // Phòng khép kín vẽ trước để mặt sàn nằm dưới ghế.
  const room = i => (i.p && i.c ? 0 : 1), order = [...layout.items].sort((a, b) => room(a) - room(b)); inner.classList.toggle('open', !order.some(i => !room(i)));
  for (const i of order) {
    const p = i.seat && bySeat.get(i.seat), d = mapItem(i, p, names);
    Object.assign(d.style, { left: i.x / W * 100 + '%', top: i.y / H * 100 + '%', width: i.w / W * 100 + '%', height: i.h / H * 100 + '%' });
    if (p) byId.set(p.id, d);
    inner.append(d); all.push([d, i]);
  }
  // Sơ đồ thẳng hàng được kéo giãn cho đầy màn hình; có bàn tròn thì giữ đúng tỷ lệ.
  const round = !!layout.cad || layout.items.some(i => i.round || i.a || i.k === 'wall');
  const fit = () => {
    let sx, sy;
    if (phone) {
      sx = Math.max(box.parentElement.clientWidth / W, Math.max(...seats.map(i => Math.max((i.seat.length > 4 ? 38 : 26) / i.w, round ? 17 / i.h : 0))));
      sy = round ? sx : sx * 2;
    } else {
      const bw = box.clientWidth / W, bh = box.clientHeight / H;
      if (!bw || !bh) return;
      if (round || layout.free) sx = sy = Math.min(bw, bh);
      else { sx = Math.min(bw, bh / .7); sy = Math.min(bh, sx * 1.9); }
    }
    // Hội trường lớn: ô quá nhỏ để đọc tên thì chỉ hiện mã ghế cho rõ.
    const small = names && seats.length && seats[0].w * sx < 88; inner.classList.toggle('small', small);
    inner.style.width = W * sx + 'px'; inner.style.height = H * sy + 'px';
    for (const [d, i] of all) fontFit(d, i, i.w * sx, i.h * sy, names && !small);
  };
  fit();
  if (box._ro) box._ro.disconnect();
  box._ro = new ResizeObserver(fit); box._ro.observe(phone ? box.parentElement : box);
  return byId;
}
