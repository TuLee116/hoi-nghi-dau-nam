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

// Vẽ sơ đồ; hàng/cột không có ghế (lối đi) được thu hẹp lại.
function drawMap(box, layout, people, { names = true } = {}) {
  const bySeat = new Map(people.filter(p => p.seat).map(p => [p.seat, p])), byId = new Map();
  const cols = Array(layout.cols).fill(.45), rows = Array(layout.rows).fill(.35);
  for (const i of layout.items) {
    if (i.cs === 1 && i.seat) cols[i.c - 1] = 1;
    if (i.rs === 1) rows[i.r - 1] = Math.max(rows[i.r - 1], i.seat ? 1 : .75);
  }
  box.className = 'map'; box.replaceChildren();
  box.style.gridTemplateColumns = cols.map(x => `minmax(0,${x}fr)`).join(' ');
  box.style.gridTemplateRows = rows.map(x => `minmax(0,${x}fr)`).join(' ');
  for (const i of layout.items) {
    const p = i.seat && bySeat.get(i.seat);
    const d = el('div', i.seat ? 'seat' + (p ? (p.at ? ' on' : '') : ' free') : 'lab');
    d.style.gridArea = `${i.r}/${i.c}/span ${i.rs}/span ${i.cs}`;
    if (i.seat) {
      d.dataset.seat = i.seat; d.append(el('b', '', i.seat));
      if (p) { byId.set(p.id, d); if (names) { d.append(el('span', '', p.name)); d.title = `${p.name}${p.dept ? ' - ' + p.dept : ''}`; } }
    } else d.textContent = i.label;
    box.append(d);
  }
  const sumC = cols.reduce((a, b) => a + b), sumR = rows.reduce((a, b) => a + b);
  const fit = () => {
    const w = box.clientWidth / sumC, h = box.clientHeight / sumR;
    if (!w || !h) return;
    const cl = (a, x, b) => Math.max(a, Math.min(x, b)) + 'px';
    box.style.setProperty('--gap', cl(2, Math.min(w, h) * .09, 9));
    box.style.setProperty('--fs-code', names ? cl(8, Math.min(w * .2, h * .25), 30) : cl(8, Math.min(w * .3, h * .45), 24));
    box.style.setProperty('--fs-name', cl(7, Math.min(w * .135, h * .23), 26));
    box.style.setProperty('--fs-lab', cl(9, Math.min(w * .3, h * .36), 30));
  };
  fit();
  if (box._ro) box._ro.disconnect();
  box._ro = new ResizeObserver(fit); box._ro.observe(box);
  return byId;
}
