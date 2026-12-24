// Trạng thái: items (ghế, nhãn, bàn), bg (ảnh nền), who { email: id ghế }.
// Bản vẽ AutoCAD (cad) để ngoài S vì nặng: S chỉ giữ mã và khung, nét nằm trong CADS. m: số đơn vị trên một mét.
const CADS = {};
let S = { items: [], bg: null, cad: null, m: 150, who: {} }, people = [], rev = 0, saved = '';
let mode = 'L', z = 1, sel = new Set(), undo = [], redo = [], arm = null, dom = new Map();
const world = $('#world'), vp = $('#vp'), PAD = 100;
const canon = s => String(s).toUpperCase().replace(/\s+/g, '').replace(/\d+/g, d => String(Number(d)));
const SEAT = /^([A-Z]{1,4}\d{1,3}([-.]\d{1,3})?|\d{1,4})$/;
const pad = n => String(n).padStart(2, '0');
let nid = Date.now(); const newId = () => 'n' + (nid++).toString(36);
const byId = id => S.items.find(i => i.id === id);
const snap = () => JSON.stringify(S);
const sitter = id => { const c = Object.keys(S.who).find(k => S.who[k] === id); return c && people.find(p => p.email === c); };
const PLAN = () => S;
function setPlan(items, who, cad, m) { change(() => { S.items = items; S.who = who; S.cad = cad; S.m = m; sel.clear(); }); rowDefaults(); fitAll(); }
const metre = v => (v / S.m).toFixed(2).replace('.', ',');
const natural = (a, b) => a.seat.localeCompare(b.seat, 'en', { numeric: true });

function msg(t, ok) { $('#msg').textContent = t || ''; $('#msg').className = ok ? 'ok' : ''; if (ok) setTimeout(() => { if ($('#msg').textContent === t) msg(''); }, 4000); }
function prune() { const ids = new Set(S.items.filter(i => i.seat).map(i => i.id)); for (const k in S.who) if (!ids.has(S.who[k])) delete S.who[k]; sel.forEach(id => { if (!byId(id)) sel.delete(id); }); }
// Mọi thay đổi đi qua đây để hoàn tác được.
function change(fn) { const before = snap(); fn(); prune(); if (snap() !== before) { undo.push(before); if (undo.length > 100) undo.shift(); redo = []; } render(); }
function travel(from, to) { if (!from.length) return; to.push(snap()); S = JSON.parse(from.pop()); prune(); render(); }

function worldSize() {
  let w = 1600, h = 900;
  for (const i of S.items) { w = Math.max(w, i.x + i.w + 300); h = Math.max(h, i.y + i.h + 300); }
  if (S.cad) { w = Math.max(w, S.cad.x + S.cad.w + 100); h = Math.max(h, S.cad.y + S.cad.h + 100); }
  if (S.bg) { w = Math.max(w, S.bg.x + S.bg.w + 50); h = Math.max(h, S.bg.y + S.bg.h + 50); }
  world.style.width = w + 'px'; world.style.height = h + 'px'; world.style.transform = `scale(${z})`;
  $('#size').style.width = w * z + 'px'; $('#size').style.height = h * z + 'px'; world.style.setProperty('--g', S.m + 'px'); world.style.setProperty('--l', Math.max(1, 1 / z) + 'px'); rulers();
}
const place = (d, i) => Object.assign(d.style, { left: i.x + 'px', top: i.y + 'px', width: i.w + 'px', height: i.h + 'px' });
let c0 = null;
function render() {
  const count = {}, seatWho = new Map(Object.entries(S.who).map(([c, id]) => [id, people.find(p => p.email === c)]));
  S.items.forEach(i => { if (i.seat) count[canon(i.seat)] = (count[canon(i.seat)] || 0) + 1; });
  world.replaceChildren(); dom.clear(); world.className = mode === 'P' ? 'ppl' : '';
  if (S.bg) { const g = el('img'); g.src = '/api/nen?f=' + S.bg.file; g.alt = ''; g.draggable = false; place(g, S.bg); world.append(g); }
  if (S.cad && CADS[S.cad.id]) { const c = S.cad; if (!c0 || c0.id !== c.id) c0 = { id: c.id, el: cadSvg({ ...c, ...CADS[c.id] }) }; place(c0.el, c); world.append(c0.el); }
  for (const i of S.items) {
    const d = mapItem(i, seatWho.get(i.id)); d.classList.add('it'); d.dataset.id = i.id;
    if (sel.has(i.id)) d.classList.add('sel');
    if (i.seat && count[canon(i.seat)] > 1) d.classList.add('dup');
    place(d, i); fontFit(d, i, i.w, i.h); dom.set(i.id, d); world.append(d);
  }
  if (sel.size === 1 && mode === 'L') dom.get([...sel][0]).append(el('i', 'rz'));
  worldSize(); panel(); list();
  $('#undo').disabled = !undo.length; $('#redo').disabled = !redo.length;
  const seats = S.items.filter(i => i.seat).length;
  $('#st').textContent = `${seats} ghế, đã xếp ${Object.keys(S.who).length}/${people.length} người${snap() === saved ? '' : ', chưa lưu'}`;
}
function panel() {
  const L = [...sel].map(byId), one = L.length === 1 && L[0], seats = L.filter(i => i.seat);
  $('#sel').hidden = !L.length; if (!L.length) return;
  $('#selT').textContent = one ? (one.seat ? `Ghế ${one.seat}` : one.label || KIND[one.k] || 'Nhãn') : `Đang chọn ${L.length} mục`;
  $('#one').hidden = !one; $('#many').hidden = !!one;
  if (one) {
    $('#codeL').firstChild.textContent = one.seat ? 'Mã ghế' : 'Chữ hiển thị'; $('#code').value = one.seat || one.label; $('#w').value = (one.w / S.m).toFixed(2); $('#h').value = (one.h / S.m).toFixed(2); $('#whoL').hidden = !one.seat; $('#codeL').hidden = one.k === 'wall' || one.k === 'col'; $('#turn').hidden = !!one.seat;
    if (one.seat) { const p = sitter(one.id); $('#who').replaceChildren(new Option('(Trống)', ''), ...people.map(x => new Option(`${x.name} (${x.email})${S.who[x.email] && x !== p ? ', đã có ghế' : ''}`, x.email))); $('#who').value = p ? p.email : ''; }
  }
  $('#from').closest('label').hidden = $('#renum').hidden = !seats.length;
}
function list() {
  if (mode !== 'P') return;
  const q = fold($('#q').value), un = $('#un').checked, seat = new Map(S.items.map(i => [i.id, i.seat]));
  const L = people.filter(p => (!un || !S.who[p.email]) && (!q || fold(`${p.name} ${p.email} ${p.dept}`).includes(q)));
  $('#ppl').replaceChildren(...L.map(p => { const b = el('button', 'pn' + (arm === p.email ? ' arm' : ''), p.name); b.dataset.code = p.email; b.append(el('small', '', [p.email, p.dept, S.who[p.email] && 'ghế ' + seat.get(S.who[p.email])].filter(Boolean).join(', '))); return b; }));
  if (!L.length) $('#ppl').append(el('p', 'mut', q ? 'Không tìm thấy.' : 'Tất cả đã có ghế.'));
}

// ---------- thu phóng ----------
function zoom(v, cx = vp.clientWidth / 2, cy = vp.clientHeight / 2) {
  const n = Math.max(.15, Math.min(v, 3)), x = (vp.scrollLeft + cx) / z, y = (vp.scrollTop + cy) / z;
  z = n; worldSize(); vp.scrollLeft = x * z - cx; vp.scrollTop = y * z - cy;
}
function bounds(L = S.cad ? [...S.items, S.cad] : S.items) { return L.length ? { x: Math.min(...L.map(i => i.x)), y: Math.min(...L.map(i => i.y)), r: Math.max(...L.map(i => i.x + i.w)), b: Math.max(...L.map(i => i.y + i.h)) } : { x: PAD, y: PAD, r: PAD, b: PAD - 40 }; }
function fitAll() { const b = bounds(); zoom(Math.min(1.5, vp.clientWidth / (b.r - b.x + 80), vp.clientHeight / (b.b - b.y + 80))); vp.scrollLeft = (b.x - 40) * z; vp.scrollTop = (b.y - 40) * z; }
$('#zi').onclick = () => zoom(z * 1.25); $('#zo').onclick = () => zoom(z / 1.25); $('#zf').onclick = fitAll;
vp.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); const r = vp.getBoundingClientRect(); zoom(z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX - r.left, e.clientY - r.top); }, { passive: false });

// ---------- kéo thả bố trí ----------
const pos = e => { const r = world.getBoundingClientRect(); return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z }; };
// Theo dõi chuột tới khi thả; done(false) nghĩa là thao tác bị hủy.
function track(move, done) {
  const stop = ok => e => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', no); done(ok, e); };
  const up = stop(true), no = stop(false);
  document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', no);
}
world.addEventListener('pointerdown', e => {
  if (e.button) return;
  vp.focus({ preventScroll: true });
  const t = e.target.closest('.it'), i = t && byId(t.dataset.id), a = pos(e);
  if (mode === 'P') { if (i && i.seat) dragPerson(e, sitter(i.id), i); return; }
  e.preventDefault();
  if (S.bg && $('#bgM').checked) {
    const o = { ...S.bg }, before = snap(), im = world.querySelector('img');
    return track(m => { const p = pos(m); S.bg.x = Math.round(o.x + p.x - a.x); S.bg.y = Math.round(o.y + p.y - a.y); place(im, S.bg); }, ok => finish(before, ok));
  }
  if (tool === 'wall') {
    // Kéo để vẽ tường: tự thẳng ngang hoặc dọc, chạm đầu tường khác thì hút vào.
    const T = Math.max(10, Math.round(.2 * S.m)), q = el('div', 'lab k-wall'), ends = S.items.filter(k => k.k === 'wall'), sn = (v, key, len) => { let b = Math.round(v / 5) * 5; for (const k of ends) for (const s of [k[key], k[key] + k[len] - T]) if (Math.abs(s - v) < 10 / z) b = s; return b; };
    const sx = sn(a.x - T / 2, 'x', 'w'), sy = sn(a.y - T / 2, 'y', 'h'); let r = null; world.append(q);
    return track(m => {
      const p = pos(m), ex = sn(p.x - T / 2, 'x', 'w'), ey = sn(p.y - T / 2, 'y', 'h'), hz = Math.abs(ex - sx) >= Math.abs(ey - sy);
      r = hz ? { x: Math.min(sx, ex), y: sy, w: Math.abs(ex - sx) + T, h: T } : { x: sx, y: Math.min(sy, ey), w: T, h: Math.abs(ey - sy) + T }; Object.assign(q.style, { position: 'absolute' }); place(q, r); say(`Tường dài ${metre(Math.max(r.w, r.h))} m`);
    }, ok => { q.remove(); if (ok && r && Math.max(r.w, r.h) > 2 * T) change(() => { S.items.push({ id: newId(), label: '', k: 'wall', ...r, x: Math.max(0, r.x), y: Math.max(0, r.y) }); }); else render(); });
  }
  if (!i) {
    const keep = e.shiftKey ? new Set(sel) : new Set(), q = el('div'); q.id = 'mq'; world.append(q);
    let b = a;
    return track(m => { b = pos(m); Object.assign(q.style, { left: Math.min(a.x, b.x) + 'px', top: Math.min(a.y, b.y) + 'px', width: Math.abs(a.x - b.x) + 'px', height: Math.abs(a.y - b.y) + 'px' }); }, ok => {
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y); sel = keep;
      if (ok && x1 - x0 + y1 - y0 > 6) S.items.forEach(k => { if (k.x < x1 && k.x + k.w > x0 && k.y < y1 && k.y + k.h > y0) sel.add(k.id); });
      render();
    });
  }
  if (e.target.classList.contains('rz')) {
    const o = { ...i }, before = snap();
    return track(m => { const p = pos(m); i.w = Math.max(10, Math.round((o.w + p.x - a.x) / 5) * 5); i.h = Math.max(10, Math.round((o.h + p.y - a.y) / 5) * 5); say(`${metre(i.w)} × ${metre(i.h)} m`); place(t, i); fontFit(t, i, i.w, i.h); }, ok => finish(before, ok));
  }
  // Bấm vào bàn thì chọn cả bàn lẫn ghế quanh bàn.
  const grp = i.round && i.g ? S.items.filter(k => k.g === i.g).map(k => k.id) : [i.id];
  if (e.shiftKey) { const had = sel.has(i.id); grp.forEach(k => (had ? sel.delete(k) : sel.add(k))); return render(); }
  if (!sel.has(i.id)) { sel = new Set(grp); render(); }
  const before = snap(), L = [...sel].map(byId).map(k => ({ k, x: k.x, y: k.y })), me = L.find(o => o.k.id === i.id), rest = S.items.filter(k => !sel.has(k.id));
  let moved = false; const gx = el('div', 'gl'), gy = el('div', 'gl');
  track(m => {
    const p = pos(m); let dx = p.x - a.x, dy = p.y - a.y;
    if (!moved && Math.hypot(dx, dy) * z < 4) return;
    moved = true;
    // Hút theo mép ô khác, không có thì theo bước 5.
    const near = (v, key) => rest.reduce((b, k) => (Math.abs(k[key] - v) < Math.abs(b - v) ? k[key] : b), Infinity);
    const nx = near(me.x + dx, 'x'), ny = near(me.y + dy, 'y'), hx = Math.abs(nx - me.x - dx) < 7 / z, hy = Math.abs(ny - me.y - dy) < 7 / z;
    dx = hx ? nx - me.x : Math.round(dx / 5) * 5; dy = hy ? ny - me.y : Math.round(dy / 5) * 5;
    if (hx) { Object.assign(gx.style, { left: nx - 1 + 'px', top: 0, width: 2 / z + 'px', height: '100%' }); world.append(gx); } else gx.remove();
    if (hy) { Object.assign(gy.style, { top: ny - 1 + 'px', left: 0, height: 2 / z + 'px', width: '100%' }); world.append(gy); } else gy.remove();
    const mx = Math.min(...L.map(o => o.x)), my = Math.min(...L.map(o => o.y)); dx = Math.max(dx, -mx); dy = Math.max(dy, -my);
    L.forEach(o => { o.k.x = o.x + dx; o.k.y = o.y + dy; place(dom.get(o.k.id), o.k); });
    say(`X ${metre(me.k.x)}  Y ${metre(me.k.y)} m`);
  }, ok => { if (!moved && ok && sel.size > 1 && !i.round) sel = new Set([i.id]); finish(before, ok); });
});
function finish(before, ok) { if (!ok) S = JSON.parse(before); else if (snap() !== before) { undo.push(before); redo = []; } render(); }

// ---------- xếp người ----------
function assign(code, id) {
  change(() => {
    const old = S.who[code], other = sitter(id);
    if (other && other.email !== code) { if (old) S.who[other.email] = old; else delete S.who[other.email]; }
    S.who[code] = id;
  });
}
let justDragged = false;
function dragPerson(e, p, seat) {
  if (!p) { if (seat && arm) { const c = arm; arm = null; assign(c, seat.id); } return; }
  if (seat && arm) { const c = arm; arm = null; return assign(c, seat.id); }
  const x = e.clientX, y = e.clientY; let g = null, hit = null; justDragged = false;
  const under = m => { const t = document.elementFromPoint(m.clientX, m.clientY); return t && t.closest('#world .seat, #pP'); };
  track(m => {
    if (!g) { if (Math.hypot(m.clientX - x, m.clientY - y) < 5) return; g = el('div', '', p.name); g.id = 'ghost'; document.body.append(g); }
    g.style.left = m.clientX + 'px'; g.style.top = m.clientY + 'px';
    if (hit) hit.classList.remove('drop'); hit = under(m); if (hit && hit.dataset.id) hit.classList.add('drop');
  }, (ok, m) => {
    if (!g) { if (seat) { arm = p.email; list(); } return; }
    g.remove(); justDragged = true; setTimeout(() => { justDragged = false; }, 0); const t = ok && under(m); if (hit) hit.classList.remove('drop');
    if (t && t.dataset.id) assign(p.email, t.dataset.id); else if (t && seat) change(() => { delete S.who[p.email]; });
  });
}
$('#ppl').addEventListener('pointerdown', e => { const b = e.target.closest('.pn'); if (b && !e.button) dragPerson(e, people.find(p => p.email === b.dataset.code), null); });
$('#ppl').addEventListener('click', e => { const b = e.target.closest('.pn'); if (!b || justDragged) return; arm = arm === b.dataset.code ? null : b.dataset.code; document.querySelectorAll('.pn').forEach(n => n.classList.toggle('arm', n.dataset.code === arm)); });
$('#auto').onclick = () => change(() => { const used = new Set(Object.values(S.who)), free = S.items.filter(i => i.seat && !used.has(i.id)).sort(natural); for (const p of people) if (!S.who[p.email] && free.length) S.who[p.email] = free.shift().id; });
$('#none').onclick = () => { if (confirm('Bỏ ghế của tất cả CBNV? Có thể bấm Hoàn tác.')) change(() => { S.who = {}; }); };
$('#q').oninput = $('#un').onchange = list;

// ---------- thêm ----------
const codes = () => new Set(S.items.filter(i => i.seat).map(i => canon(i.seat)));
function add(L) { change(() => { S.items.push(...L); sel = new Set(L.map(i => i.id)); }); const b = bounds(L); vp.scrollTo({ left: (b.x - 40) * z, top: ((b.y + b.b) / 2) * z - vp.clientHeight / 2 }); }
const rowName = n => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const rowNo = s => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
const len = (id, d) => { const v = Number(String($(id).value).replace(',', '.')); return v > 0 && v < 20 ? v : d; };
const int = (id, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number($(id).value)) || lo));
$('#addR').onclick = () => {
  const R = int('#rR', 1, 60), N = int('#rN', 1, 100), a = $('#rA').value.trim().toUpperCase(), gaps = $('#rG').value.split(/[^\d]+/).map(Number), b = bounds(), have = codes(), L = [];
  const dx = Math.max(46, Math.round(len('#rX', .7) * S.m)), dy = Math.max(30, Math.round(len('#rY', .9) * S.m)), aisle = Math.max(0, len('#rW', 1.2)) * S.m;
  if (!/^[A-Z]{1,3}$/.test(a)) return msg('Hàng đầu tiên phải là chữ cái, ví dụ A.');
  for (let r = 0; r < R; r++) { let x = b.x; for (let n = 1; n <= N; n++) { L.push({ id: newId(), seat: rowName(rowNo(a) + r) + pad(n), x, y: b.b + 40 + r * dy, w: Math.min(100, dx - 6), h: Math.min(50, dy - 6) }); x += gaps.includes(n) ? dx + Math.round(aisle) : dx; } }
  const bad = L.find(i => have.has(canon(i.seat)));
  if (bad) return msg(`Ghế ${bad.seat} đã có trong sơ đồ. Đổi "Hàng đầu tiên" sang chữ cái chưa dùng.`);
  msg(''); add(L); $('#rA').value = rowName(rowNo(a) + R);
};
$('#addT').onclick = () => {
  const T = int('#tT', 1, 60), N = int('#tN', 1, 20), b = bounds(), have = codes(), L = [];
  // Bán kính đủ để các ghế 84x50 không chồng lên nhau.
  const R = Math.max(100, N > 2 ? Math.ceil(49 / Math.sin(Math.PI / N)) : 0), cell = 2 * R + 84 + 50;
  for (let t = 0, no = 1; t < T; no++) {
    if ([...have].some(c => c.startsWith(`BAN${no}-`))) continue;
    const cx = b.x + R + 42 + (t % 4) * cell, cy = b.b + 40 + R + 25 + Math.floor(t / 4) * (2 * R + 90), g = newId(), r = R - 58;
    L.push({ id: newId(), label: `BÀN ${no}`, round: 1, g, x: Math.round(cx - r), y: Math.round(cy - r), w: 2 * r, h: 2 * r });
    for (let n = 0; n < N; n++) { const k = -Math.PI / 2 + n * 2 * Math.PI / N; L.push({ id: newId(), seat: `BAN${no}-${pad(n + 1)}`, g, x: Math.round(cx + R * Math.cos(k) - 42), y: Math.round(cy + R * Math.sin(k) - 25), w: 84, h: 50 }); }
    t++;
  }
  msg(''); add(L);
};
function nextCode(like, have) { const m = /^(.*?)(\d+)$/.exec(like); let n = Number(m[2]); do n++; while (have.has(canon(m[1] + n))); const c = m[1] + String(n).padStart(m[2].length, '0'); have.add(canon(c)); return c; }
document.querySelectorAll('[data-add]').forEach(b => { b.onclick = () => {
  const k = b.dataset.add, kd = b.dataset.k, sz = (b.dataset.s || '').split('x').map(v => Math.round(v * S.m)), x = Math.round((vp.scrollLeft + vp.clientWidth / 2) / z / 5) * 5 - 50, y = Math.round((vp.scrollTop + vp.clientHeight / 2) / z / 5) * 5 - 25, size = k === 'seat' ? [100, 50] : sz.length > 1 ? sz : [180, 50];
  const i = { id: newId(), x: Math.max(0, x), y: Math.max(0, y), w: size[0], h: size[1] };
  if (k === 'seat') i.seat = nextCode('G00', codes()); else { i.label = k; if (kd) i.k = kd; }
  change(() => { S.items.push(i); sel = new Set([i.id]); });
}; });

// ---------- mục đang chọn ----------
const picked = () => [...sel].map(byId);
$('#code').onchange = e => {
  const i = picked()[0], v = e.target.value.trim(); if (!i) return;
  if (i.seat) {
    const c = v.toUpperCase().replace(/\s+/g, '');
    if (!SEAT.test(c)) { msg('Mã ghế gồm chữ không dấu và số, ví dụ A01, VIP01, BAN1-05.'); e.target.value = i.seat; return; }
    if (S.items.some(k => k !== i && k.seat && canon(k.seat) === canon(c))) { msg(`Ghế ${c} đã có trong sơ đồ.`); e.target.value = i.seat; return; }
    msg(''); change(() => { i.seat = c; });
  } else change(() => { i.label = v.slice(0, 80); });
};
for (const k of ['w', 'h']) $('#' + k).onchange = e => { const i = picked()[0]; if (i) change(() => { i[k] = Math.max(10, Math.min(20000, Math.round(+e.target.value * S.m) || i[k])); }); };
$('#turn').onclick = () => { const i = picked()[0]; if (i) change(() => { const cx = i.x + i.w / 2, cy = i.y + i.h / 2; [i.w, i.h] = [i.h, i.w]; i.x = Math.max(0, Math.round(cx - i.w / 2)); i.y = Math.max(0, Math.round(cy - i.h / 2)); i.r = ((i.r || 0) + 1) % 4; }); };
$('#who').onchange = e => { const i = picked()[0], p = i && sitter(i.id); if (!i) return; if (e.target.value) assign(e.target.value, i.id); else if (p) change(() => { delete S.who[p.email]; }); };
document.querySelectorAll('[data-al]').forEach(b => { b.onclick = () => change(() => {
  const L = picked(), k = b.dataset.al;
  if (k === 'y') { const c = L[0].y + L[0].h / 2; L.forEach(i => { i.y = Math.max(0, Math.round(c - i.h / 2)); }); }
  if (k === 'x') { const c = L[0].x + L[0].w / 2; L.forEach(i => { i.x = Math.max(0, Math.round(c - i.w / 2)); }); }
  if (k === 'd' && L.length > 2) { const q = bounds(L), ax = q.r - q.x >= q.b - q.y ? ['x', 'w'] : ['y', 'h']; L.sort((m, n) => m[ax[0]] - n[ax[0]]); const a = L[0][ax[0]], e = L.at(-1)[ax[0]]; L.forEach((i, n) => { i[ax[0]] = Math.round(a + (e - a) * n / (L.length - 1)); }); }
}); });
$('#renum').onclick = () => {
  const m = /^(.*?)(\d+)$/.exec($('#from').value.trim().toUpperCase()); if (!m || !SEAT.test(m[0])) return msg('Nhập mã bắt đầu, ví dụ C01.');
  const L = picked().filter(i => i.seat).sort((a, b) => (Math.abs(a.y - b.y) > 25 ? a.y - b.y : a.x - b.x)), others = new Set(S.items.filter(i => i.seat && !sel.has(i.id)).map(i => canon(i.seat)));
  const N = L.map((_, n) => m[1] + String(+m[2] + n).padStart(m[2].length, '0')), bad = N.find(c => others.has(canon(c)) || !SEAT.test(c));
  if (bad) return msg(`Không đánh số được: ghế ${bad} đã có hoặc không hợp lệ.`);
  msg(''); change(() => L.forEach((i, n) => { i.seat = N[n]; }));
};
const remove = () => sel.size && change(() => { S.items = S.items.filter(i => !sel.has(i.id)); sel.clear(); });
function duplicate() {
  if (!sel.size) return;
  const have = codes(), gs = {}, L = picked(), q = bounds(L);
  add(L.map(i => ({ ...i, id: newId(), y: i.y + q.b - q.y + 6, ...(i.g && { g: gs[i.g] = gs[i.g] || newId() }), ...(i.seat && { seat: nextCode(i.seat, have) }) })));
}
$('#del').onclick = remove; $('#dup').onclick = duplicate;
$('#clear').onclick = () => { if (confirm('Xóa toàn bộ ghế và nhãn trên sơ đồ? Có thể bấm Hoàn tác trước khi rời trang.')) change(() => { S.items = []; S.cad = null; sel.clear(); $('#rA').value = 'A'; }); };

// ---------- kiểu bản vẽ: thước, phòng, tường ----------
const KIND = { wall: 'Tường', col: 'Cột', door: 'Cửa', stage: 'Sân khấu', desk: 'Bàn', screen: 'Màn hình' };
let tool = '';
function setTool(t) { tool = tool === t ? '' : t; $('#tW').setAttribute('aria-pressed', tool === 'wall'); vp.classList.toggle('draw', !!tool); say(tool ? 'Kéo chuột để vẽ tường. Bấm Esc để thôi.' : ''); }
$('#tW').onclick = () => setTool('wall');
const say = t => { $('#hint').textContent = t; };
$('#addP').onclick = () => {
  const b = bounds(S.items.filter(i => i.k !== 'wall')), W = Math.round(len2('#pW', 20) * S.m), H = Math.round(len2('#pH', 15) * S.m), T = Math.max(10, Math.round(.2 * S.m)), has = S.items.some(i => i.k !== 'wall');
  if (has && (W < b.r - b.x || H < b.b - b.y)) return msg(`Phòng nhỏ hơn phần đã bố trí (${metre(b.r - b.x)} × ${metre(b.b - b.y)} m). Nhập kích thước lớn hơn.`);
  let x = has ? Math.round((b.x + b.r - W) / 2) - T : PAD, y = has ? Math.round((b.y + b.b - H) / 2) - T : PAD; msg('');
  change(() => {
    const sx = Math.max(0, PAD / 2 - x), sy = Math.max(0, PAD / 2 - y); for (const i of [...S.items, S.bg, S.cad]) if (i) { i.x += sx; i.y += sy; } x += sx; y += sy;
    for (const [a, c, w, h] of [[x, y, W + 2 * T, T], [x, y + H + T, W + 2 * T, T], [x, y, T, H + 2 * T], [x + W + T, y, T, H + 2 * T]]) S.items.push({ id: newId(), label: '', k: 'wall', x: a, y: c, w, h });
  }); fitAll();
};
const len2 = (id, d) => { const v = Number(String($(id).value).replace(',', '.')); return v > 1 && v < 200 ? v : d; };
function rulers() {
  const step = [.5, 1, 2, 5, 10, 20, 50].find(s => s * S.m * z >= 46) || 100, dpr = devicePixelRatio || 1;
  for (const [id, h] of [['#rh', 1], ['#rv', 0]]) {
    const c = $(id), W = c.clientWidth, H = c.clientHeight, x = c.getContext('2d'); if (!W || !H) continue;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H); x.strokeStyle = '#7d93ae'; x.fillStyle = '#3d5474'; x.font = '600 11px Mont,sans-serif'; x.beginPath();
    const off = h ? vp.scrollLeft : vp.scrollTop, L = h ? W : H, u = step * S.m * z / 5;
    for (let n = Math.floor(off / u); n * u - off < L; n++) { const p = Math.round(n * u - off) + .5, big = n % 5 === 0, t = big ? 9 : 5; if (h) { x.moveTo(p, H); x.lineTo(p, H - t); if (big) x.fillText(String(+(n / 5 * step).toFixed(1)).replace('.', ','), p + 3, 11); } else { x.moveTo(W, p); x.lineTo(W - t, p); if (big) { x.save(); x.translate(10, p - 3); x.rotate(-Math.PI / 2); x.fillText(String(+(n / 5 * step).toFixed(1)).replace('.', ','), 0, 0); x.restore(); } } }
    x.stroke();
  }
}
vp.addEventListener('scroll', rulers, { passive: true }); new ResizeObserver(rulers).observe(vp);
vp.addEventListener('pointermove', e => { const p = pos(e); $('#xy').textContent = `X ${metre(p.x)}   Y ${metre(p.y)} m`; });
// Khoảng cách hàng mặc định theo các hàng đang có, để hàng thêm vào khớp hàng cũ.
function rowDefaults() {
  const seats = S.items.filter(i => i.seat && !i.g), gap = k => { const v = [...new Set(seats.map(i => i[k]))].sort((a, b) => a - b), d = v.slice(1).map((x, n) => x - v[n]).filter(x => x > 20).sort((a, b) => a - b); return d.length ? d[d.length >> 1] / S.m : 0; };
  const f = (id, v, d) => { $(id).value = (v > .2 && v < 3 ? v : d).toFixed(2).replace('.', ','); }; const last = Math.max(-1, ...S.items.filter(i => /^[A-Z]{1,2}\d/.test(i.seat || '')).map(i => rowNo(/^[A-Z]+/.exec(i.seat)[0]))); $('#rA').value = rowName(last + 1);
  f('#rX', gap('x'), .7); f('#rY', gap('y'), .9);
}
$('#cadD').onclick = () => change(() => { S.cad = null; });
$('#undo').onclick = () => travel(undo, redo); $('#redo').onclick = () => travel(redo, undo);
document.addEventListener('keydown', e => {
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox') return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === 's') { e.preventDefault(); return save(); }
  if (c && k === 'z') { e.preventDefault(); return e.shiftKey ? travel(redo, undo) : travel(undo, redo); }
  if (c && k === 'y') { e.preventDefault(); return travel(redo, undo); }
  if (k === 'escape') { if (tool) setTool(tool); arm = null; sel.clear(); return render(); }
  if (mode !== 'L') return;
  if (c && k === 'a') { e.preventDefault(); sel = new Set(S.items.map(i => i.id)); return render(); }
  if (c && k === 'd') { e.preventDefault(); return duplicate(); }
  if (k === 'delete' || k === 'backspace') { e.preventDefault(); return remove(); }
  const d = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (d && sel.size) { e.preventDefault(); const n = e.shiftKey ? 20 : 2; change(() => picked().forEach(i => { i.x = Math.max(0, i.x + d[0] * n); i.y = Math.max(0, i.y + d[1] * n); })); }
});
function setMode(m) { if (tool) setTool(tool); mode = m; sel.clear(); arm = null; $('#pL').hidden = m !== 'L'; $('#pP').hidden = m !== 'P'; $('#mL').setAttribute('aria-pressed', m === 'L'); $('#mP').setAttribute('aria-pressed', m === 'P'); render(); }
$('#mL').onclick = () => setMode('L'); $('#mP').onclick = () => setMode('P');

// ---------- ảnh nền ----------
function bgPanel() { $('#bgC').hidden = !S.bg; if (S.bg) $('#bgW').value = S.bg.w; }
const render0 = render; render = () => { render0(); bgPanel(); $('#cadD').hidden = !S.cad; };
$('#bgA').onclick = () => $('#bgF').click();
$('#bgF').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let im; try { im = await createImageBitmap(f); } catch { return msg('Không đọc được ảnh. Hãy dùng file JPG hoặc PNG; bản vẽ PDF thì chụp màn hình rồi lưu thành ảnh.'); }
  const s = Math.min(1, 2600 / Math.max(im.width, im.height)), c = el('canvas'); c.width = im.width * s; c.height = im.height * s;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  const r = await api('/api/nen', await new Promise(k => c.toBlob(k, 'image/jpeg', .85))); if (r.error) return msg(r.error);
  const b = bounds(), w = Math.max(1200, b.r - b.x); msg('');
  change(() => { S.bg = { file: r.file, x: b.x, y: S.items.length ? b.y : PAD, w: Math.round(w), h: Math.round(w * c.height / c.width) }; }); fitAll();
};
let bgOld = null;
$('#bgW').oninput = e => { bgOld = bgOld || snap(); const w = +e.target.value; S.bg.h = Math.max(10, Math.round(S.bg.h * w / S.bg.w)); S.bg.w = w; place(world.querySelector('img'), S.bg); };
$('#bgW').onchange = () => { finish(bgOld || snap(), true); bgOld = null; };
$('#bgD').onclick = () => change(() => { S.bg = null; $('#bgM').checked = false; });

// ---------- tải, lưu ----------
async function save() {
  const seat = new Map(S.items.map(i => [i.id, i.seat])), seats = Object.fromEntries(Object.entries(S.who).map(([c, id]) => [c, seat.get(id)])), sent = snap();
  $('#save').disabled = true; const r = await api('/api/layout', { rev, items: S.items, bg: S.bg, m: S.m, cad: S.cad && { ...S.cad, ...CADS[S.cad.id] }, seats }); $('#save').disabled = false;
  if (r.login) return msg('Phiên đăng nhập đã hết. Mở trang Quản trị ở tab khác, đăng nhập rồi bấm Lưu lại.');
  if (r.errors) return msg('Chưa lưu được:\n' + r.errors.slice(0, 8).join('\n'));
  if (r.error) return msg(r.error);
  rev = r.rev; saved = sent; render(); msg('Đã lưu. Màn chiếu và điện thoại đã theo sơ đồ mới.', true);
}
$('#save').onclick = save;
window.addEventListener('beforeunload', e => { if (snap() !== saved) e.preventDefault(); });
needAdmin('sodo').then(r => {
  if (!r.people) return msg(r.error);
  people = r.people; rev = r.rev;
  S.items = r.layout.items.map(i => ({ ...i, x: i.x + PAD, y: i.y + PAD }));
  S.bg = r.layout.bg ? { ...r.layout.bg, x: r.layout.bg.x + PAD, y: r.layout.bg.y + PAD } : null;
  if (r.layout.m) S.m = r.layout.m;
  if (r.layout.cad) { const { d, t, ...c } = r.layout.cad; CADS.goc = { d, t }; S.cad = { ...c, id: 'goc', x: c.x + PAD, y: c.y + PAD }; }
  const id = new Map(S.items.filter(i => i.seat).map(i => [i.seat, i.id])); for (const p of people) if (id.has(p.seat)) S.who[p.email] = id.get(p.seat);
  saved = snap(); rowDefaults(); render(); fitAll();
});
