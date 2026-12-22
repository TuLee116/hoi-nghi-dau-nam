const $ = s => document.querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
const hhmm = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });

async function api(url, data) {
  const o = data === undefined ? {} : { method: 'POST', headers: { 'X-App': '1' }, body: data instanceof Blob ? data : JSON.stringify(data) };
  try {
    const r = await fetch(url, o);
    return await r.json();
  } catch { return { error: 'Mất kết nối với máy chủ. Kiểm tra wifi rồi thử lại.', offline: true }; }
}

// Trang quản trị mở từ máy khác phải nhập mã PIN; trả về dữ liệu quản trị khi đã có quyền.
async function needAdmin() {
  for (;;) {
    const r = await api('/api/admin');
    if (!r.login) return r;
    await new Promise(done => {
      const f = el('form'); f.style.cssText = 'max-width:340px;margin:18vh auto;padding:24px;background:#fff;color:#17213a;border:1px solid #d5dae4;border-radius:12px;display:grid;gap:12px;position:relative;z-index:9';
      const l = el('label', '', 'Mã PIN của Ban tổ chức'), i = el('input'), m = el('p'), b = el('button', 'main', 'Vào hệ thống');
      l.htmlFor = i.id = 'pin'; i.inputMode = 'numeric'; i.autocomplete = 'off'; m.style.color = '#a82a2a'; m.setAttribute('role', 'alert');
      f.append(l, i, m, b);
      const rest = [...document.body.children]; rest.forEach(x => { x.dataset.h = x.hidden ? 1 : ''; x.hidden = true; });
      document.body.append(f); i.focus();
      f.onsubmit = async e => {
        e.preventDefault();
        const r = await api('/api/login', { pin: i.value.trim() });
        if (r.error) { m.textContent = r.error; i.select(); return; }
        f.remove(); rest.forEach(x => { x.hidden = !!x.dataset.h; }); done();
      };
    });
  }
}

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
    inner.style.width = W * sx + 'px'; inner.style.height = H * sy + 'px';
    for (const [d, i] of all) fontFit(d, i, i.w * sx, i.h * sy, names);
  };
  fit();
  if (box._ro) box._ro.disconnect();
  box._ro = new ResizeObserver(fit); box._ro.observe(phone ? box.parentElement : box);
  return byId;
}
