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

// Trả về dữ liệu của url khi đã đăng nhập đúng quyền; chưa thì hiện ô đăng nhập.
async function needLogin(url) {
  for (;;) {
    const r = await api(url);
    if (!r.login) return r;
    const admin = url === '/api/admin';
    await new Promise(done => {
      const f = el('form', 'login'), t = el('h1', '', admin ? 'Đăng nhập quản trị' : 'Đăng nhập điểm danh'), m = el('p'), b = el('button', 'main', 'Vào hệ thống');
      const field = (txt, id, type, ac) => { const l = el('label', '', txt), i = el('input'); i.id = id; i.type = type; i.autocomplete = ac; l.append(i); f.append(l); return i; };
      f.append(t);
      const n = admin ? null : field('Họ tên người quét (không bắt buộc)', 'lgn', 'text', 'name'), c = field(admin ? 'Mã quản trị' : 'Mã đăng nhập', 'lgc', 'password', 'current-password');
      if (n) n.value = localStorage.getItem('ten') || '';
      m.className = 'err'; m.setAttribute('role', 'alert'); f.append(m, b);
      const rest = [...document.body.children]; rest.forEach(x => { x.dataset.h = x.hidden ? 1 : ''; x.hidden = true; });
      document.body.append(f); document.body.classList.add('gate'); c.focus();
      f.onsubmit = async e => {
        e.preventDefault(); b.disabled = true;
        const r = await api('/api/login', { code: c.value, name: n ? n.value : '' }); b.disabled = false;
        if (r.error) { m.textContent = r.error; c.select(); return; }
        if (admin && r.role !== 'admin') { m.textContent = 'Đây là mã của người quét, không mở được trang quản trị.'; return; }
        if (n) localStorage.setItem('ten', n.value.trim());
        f.remove(); document.body.classList.remove('gate'); rest.forEach(x => { x.hidden = !!x.dataset.h; }); done();
      };
    });
  }
}
const needAdmin = () => needLogin('/api/admin');

// Một ô trên sơ đồ, dùng chung cho màn chiếu, điện thoại và trang thiết kế.
function mapItem(i, p, names = true) {
  const d = el('div', i.seat ? 'seat' + (p ? (p.at ? ' on' : '') : ' free') : 'lab' + (i.round ? ' round' : ''));
  if (i.seat) {
    d.dataset.seat = i.seat; d.append(el('b', '', i.seat));
    if (p && names) { d.append(el('span', '', p.name)); d.title = `${p.name}${p.dept ? ' - ' + p.dept : ''}`; }
  } else d.textContent = i.label;
  return d;
}
// Cỡ chữ theo kích thước thật của ô (px).
function fontFit(d, i, w, h, names = true) {
  const cl = (a, x, b) => Math.max(a, Math.min(x, b)) + 'px';
  d.style.setProperty('--fs-code', names ? cl(5, Math.min(w * .2, h * .25), 30) : cl(6, Math.min(w * .3, h * .5, w / Math.max(3, (i.seat || '').length) * 1.35), 24));
  d.style.setProperty('--fs-name', cl(5, Math.min(w * .135, h * .235), 26));
  d.style.setProperty('--fs-lab', cl(7, Math.min(h * (i.round ? .22 : .5), w / Math.max(4, (i.label || '').length) * 1.35), 34));
}

function drawMap(box, layout, people, { names = true, phone = false } = {}) {
  const bySeat = new Map(people.filter(p => p.seat).map(p => [p.seat, p])), byId = new Map(), all = [];
  const inner = el('div', 'map'); box.replaceChildren(inner);
  const { w: W, h: H } = layout, seats = layout.items.filter(i => i.seat);
  for (const i of layout.items) {
    const p = i.seat && bySeat.get(i.seat), d = mapItem(i, p, names);
    Object.assign(d.style, { left: i.x / W * 100 + '%', top: i.y / H * 100 + '%', width: i.w / W * 100 + '%', height: i.h / H * 100 + '%' });
    if (p) byId.set(p.id, d);
    inner.append(d); all.push([d, i]);
  }
  // Sơ đồ thẳng hàng được kéo giãn cho đầy màn hình; có bàn tròn thì giữ đúng tỷ lệ.
  const round = layout.items.some(i => i.round);
  const fit = () => {
    let sx, sy;
    if (phone) {
      sx = Math.max(box.parentElement.clientWidth / W, Math.max(...seats.map(i => (i.seat.length > 4 ? 38 : 26) / i.w)));
      sy = round ? sx : sx * 2;
    } else {
      const bw = box.clientWidth / W, bh = box.clientHeight / H;
      if (!bw || !bh) return;
      if (round || layout.free) sx = sy = Math.min(bw, bh);
      else { sx = Math.min(bw, bh / .7); sy = Math.min(bh, sx * 1.9); }
    }
    // Hội trường lớn: ô quá nhỏ để đọc tên thì chỉ hiện mã ghế cho rõ.
    const small = names && seats.length && seats[0].w * sx < 62; inner.classList.toggle('small', small);
    inner.style.width = W * sx + 'px'; inner.style.height = H * sy + 'px';
    for (const [d, i] of all) fontFit(d, i, i.w * sx, i.h * sy, names && !small);
  };
  fit();
  if (box._ro) box._ro.disconnect();
  box._ro = new ResizeObserver(fit); box._ro.observe(phone ? box.parentElement : box);
  return byId;
}
