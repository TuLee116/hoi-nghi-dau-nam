// Hộp thoại nhập bản vẽ AutoCAD: chọn hình nào là ghế, lớp nào giữ lại, rồi dựng thành sơ đồ.
const PER_M = { 1: 39.3701, 2: 3.28084, 4: 1000, 5: 100, 6: 1 };
let C = null; // { m: dữ liệu bản vẽ, on: lớp đang hiện, pick: nhóm là ghế, rot, per: đơn vị vẽ trên một mét }
let cadJob = null;
const mid = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
const span = i => Math.max(i.w, i.h);

function openCad(f) {
  if (!/\.(dwg|dxf)$/i.test(f.name)) return msg('Hãy chọn file .dwg hoặc .dxf.');
  if (f.size > 60e6) return msg('Bản vẽ lớn hơn 60 MB. Hãy tách riêng mặt bằng hội trường (lệnh WBLOCK) rồi thử lại.');
  const d = $('#cad'); $('#cadName').textContent = f.name; $('#cadBusy').hidden = false; $('#cadBusy').textContent = 'Đang đọc bản vẽ…'; $('#cadUi').hidden = $('#cadGo').hidden = true; d.showModal();
  const w = new Worker('/cad-doc.js', { type: 'module' }), end = t => { clearTimeout(limit); w.terminate(); cadJob = null; if (t) $('#cadBusy').textContent = t; };
  const limit = setTimeout(() => end('Bản vẽ quá nặng, đọc hơn 90 giây chưa xong. Hãy tách riêng mặt bằng hội trường (lệnh WBLOCK) rồi thử lại.'), 90000);
  cadJob = () => end();
  w.onerror = () => end('Trình duyệt này không chạy được bộ đọc AutoCAD. Hãy dùng Chrome hoặc Edge bản mới.');
  w.onmessage = e => { if (e.data.error) return end(e.data.error); end(); startCad(e.data); };
  f.arrayBuffer().then(buf => w.postMessage({ buf, dxf: /dxf$/i.test(f.name) }, [buf]));
}
function startCad(m) {
  if (!m.prims.length) { $('#cadBusy').textContent = 'Bản vẽ không có nét nào trong Model.'; return; }
  const size = g => mid(g.items.map(span));
  let per = PER_M[m.unit];
  // Bản vẽ không ghi đơn vị, hoặc ghi sai: chọn đơn vị để ghế rộng khoảng 0,35 đến 1,1 m.
  const fits = (g, p) => size(g) / p > .3 && size(g) / p < 1.2, best = m.groups.find(g => g.hint);
  if (!per || best && !fits(best, per)) per = [1000, 100, 1, 39.3701].find(p => (best ? fits(best, p) : m.groups.some(g => g.items.length > 15 && fits(g, p)))) || per || 1000;
  const ok = m.groups.filter(g => fits(g, per)), pick = ok.find(g => g.hint) || ok.sort((a, b) => b.items.length - a.items.length)[0];
  C = { m, per, pick: new Set(pick ? [m.groups.indexOf(pick)] : []), on: new Set(m.layers.map((_, i) => i).filter(i => !m.layers[i].off && !/^defpoints$|dim|kich\s*thuoc|kích thước|hatch/i.test(m.layers[i].name))), rot: 0 };
  C.rot = autoTurn(); $('#cadBusy').hidden = true; $('#cadUi').hidden = $('#cadGo').hidden = false; $('#cadUnit').value = String(per); cadPanel(); cadDraw();
}
const cadSeats = () => { const L = []; for (const g of C.pick) L.push(...C.m.groups[g].items); return L; };
const turn = (x, y) => [[x, -y], [y, x], [-x, y], [-y, -x]][C.rot]; // trục Y của AutoCAD hướng lên
// Có chữ "sân khấu" thì xoay để sân khấu nằm phía trên.
function autoTurn() {
  const t = C.m.texts.find(t => /s[aâ]n\s*kh[aấ]u|stage/i.test(t.s)), S = cadSeats(); if (!t || !S.length) return 0;
  const dx = t.x - S.reduce((a, s) => a + s.x, 0) / S.length, dy = t.y - S.reduce((a, s) => a + s.y, 0) / S.length;
  return Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 0 : 2) : dx > 0 ? 3 : 1;
}
function cadPanel() {
  $('#cadG').replaceChildren(...C.m.groups.slice(0, 14).map((g, i) => {
    const l = el('label', 'ck'), c = el('input'), s = mid(g.items.map(span)) / C.per; c.type = 'checkbox'; c.checked = C.pick.has(i);
    c.onchange = () => { c.checked ? C.pick.add(i) : C.pick.delete(i); cadDraw(); };
    l.append(c, el('span', '', `${g.name} (${g.items.length} hình, cỡ ${s < 10 ? s.toFixed(2).replace('.', ',') : Math.round(s)} m)`)); return l;
  }));
  if (!C.m.groups.length) $('#cadG').append(el('p', 'mut', 'Không thấy hình nào lặp lại. Bản vẽ vẫn dùng làm nền được, ghế thì thêm bằng "Thêm dãy ghế".'));
  $('#cadL').replaceChildren(...C.m.layers.map((x, i) => ({ x, i })).filter(o => o.x.n).sort((a, b) => b.x.n - a.x.n).slice(0, 60).map(({ x, i }) => {
    const l = el('label', 'ck'), c = el('input'); c.type = 'checkbox'; c.checked = C.on.has(i); c.onchange = () => { c.checked ? C.on.add(i) : C.on.delete(i); cadDraw(); };
    l.append(c, el('span', '', x.name)); return l;
  }));
}
// Dựng sơ đồ: ghế, nhãn, và nét kiến trúc quanh khu ghế.
function buildCad() {
  const raw = cadSeats(), seen = new Set(), S = [];
  for (const s of raw) { const [x, y] = turn(s.x / C.per, s.y / C.per), k = Math.round(x * 5) + ',' + Math.round(y * 5); if (!seen.has(k)) { seen.add(k); S.push({ x, y, s }); } }
  const near = S.map((a, i) => { let d = Infinity; for (let j = 0; j < S.length; j++) if (j !== i) d = Math.min(d, Math.hypot(S[j].x - a.x, S[j].y - a.y)); return d; });
  const D = S.length > 1 && S.length < 5000 ? mid(near) : .7;
  // Tỷ lệ: khoảng cách hai ghế cạnh nhau bằng 106 đơn vị để đủ chỗ ghi tên; tăng lên nếu các ô còn đè nhau.
  let K = 106 / Math.max(.2, D), w = 100, h = 50;
  const clash = () => { for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) if (Math.abs(S[i].x - S[j].x) * K < w + 3 && Math.abs(S[i].y - S[j].y) * K < h + 3) return true; return false; };
  if (S.length < 3000) for (let n = 0; n < 14 && clash(); n++) if (w > 76) w -= 8; else if (h > 40) h -= 5; else K *= 1.12;
  // Hàng ghế thưa thì cho ô cao thêm để tên dễ đọc.
  if (S.length > 1 && S.length < 3000) { let gw = true, gh = true; while (gw || gh) { if (gh) { h += 8; if (h > 92 || clash()) { h -= 8; gh = false; } } if (gw) { w += 10; if (w > 160 || clash()) { w -= 10; gw = false; } } } }
  K = Math.min(K, 1200);

  let bx = [Infinity, Infinity, -Infinity, -Infinity]; const grow = (b, x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  S.forEach(s => grow(bx, s.x, s.y));
  const m = Math.max(6, S.length ? Math.max(bx[2] - bx[0], bx[3] - bx[1]) * .5 : 0), inside = (x, y) => !S.length || x > bx[0] - m && x < bx[2] + m && y > bx[1] - m && y < bx[3] + m;
  // Bỏ nét của chính các ghế, vì ghế đã được vẽ lại.
  const insOut = new Set(raw.filter(s => s.ins != null).map(s => s.ins)), primOut = new Set(raw.filter(s => s.prim != null).map(s => s.prim));
  const mine = up => { for (let u = up; u >= 0; u = C.m.up[u]) if (insOut.has(u)) return true; return false; };
  const P = [];
  C.m.prims.forEach((p, n) => {
    if (!C.on.has(p.l) || primOut.has(n) || mine(p.up)) return;
    const q = p.p.map(([x, y]) => turn(x / C.per, y / C.per)); if (!q.some(([x, y]) => inside(x, y))) return;
    let len = 0; for (let i = 1; i < q.length; i++) len += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
    P.push({ q, len, c: p.c });
  });
  const T = C.m.texts.filter(t => C.on.has(t.l) && !mine(t.up)).map(t => { const [x, y] = turn(t.x / C.per, t.y / C.per); return { x, y, h: t.h / C.per, r: -t.r * 180 / Math.PI + [0, -90, 180, 90][C.rot], s: t.s }; }).filter(t => inside(t.x, t.y));
  return { S, K, w, h, P, T, D };
}
const SEAT_TXT = /^[A-Z]{1,4}[-. ]?\d{1,3}$/i;
// Đặt mã ghế: ưu tiên mã ghi sẵn trong bản vẽ; bàn tiệc thì BAN1-01; còn lại đánh theo hàng từ phía sân khấu.
function nameSeats(B) {
  const { S, D } = B, used = new Set(), tables = []; if (!S.length) return tables;
  const tx = C.m.texts.map(t => { const [x, y] = turn(t.x / C.per, t.y / C.per); return { x, y, s: t.s }; }).filter(t => SEAT_TXT.test(t.s));
  if (tx.length >= S.length * .8 && S.length < 3000) {
    for (const s of S) { let b = null, d = D * .7; for (const t of tx) { const q = Math.hypot(t.x - s.x, t.y - s.y); if (q < d) { d = q; b = t; } } const c = b && b.s.toUpperCase().replace(/[ .]/g, ''); s.code = c && SEAT.test(c) && !used.has(canon(c)) ? c : ''; if (s.code) used.add(canon(s.code)); }
    if (S.filter(s => s.code).length >= S.length * .8) { let n = 1; for (const s of S) if (!s.code) { while (used.has('X' + n)) n++; s.code = 'X' + pad(n); used.add('X' + n); } return tables; }
    used.clear();
  }
  const grp = [], left = new Set(S);
  if (S.length < 3000) while (left.size) { const q = [left.values().next().value], g = []; left.delete(q[0]); while (q.length) { const a = q.pop(); g.push(a); for (const b of left) if (Math.hypot(a.x - b.x, a.y - b.y) < D * 1.3) { left.delete(b); q.push(b); } } grp.push(g); }
  // Mỗi cụm là một vòng tròn quanh tâm thì là bàn tiệc.
  const ring = g => { if (g.length < 4 || g.length > 20) return null; const x = g.reduce((a, s) => a + s.x, 0) / g.length, y = g.reduce((a, s) => a + s.y, 0) / g.length, r = g.map(s => Math.hypot(s.x - x, s.y - y)), R = mid(r); return R > D * .55 && r.every(v => Math.abs(v - R) < R * .3) && Math.max(...g.map(s => s.y)) - Math.min(...g.map(s => s.y)) > R ? { g, x, y, R } : null; };
  const rings = grp.map(ring);
  if (grp.length > 1 && rings.filter(Boolean).length >= grp.length * .7) {
    const L = rings.filter(Boolean), H = mid(L.map(t => t.R)) * 1.2; L.sort((a, b) => (Math.abs(a.y - b.y) > H ? a.y - b.y : a.x - b.x));
    L.forEach((t, n) => { t.g.sort((a, b) => { const k = s => (Math.atan2(s.y - t.y, s.x - t.x) + Math.PI / 2 + 2 * Math.PI + 1e-6) % (2 * Math.PI); return k(a) - k(b); }).forEach((s, k) => { s.code = `BAN${n + 1}-${pad(k + 1)}`; s.t = n; }); tables.push(t); });
    let n = 1; for (const s of S) if (!s.code) s.code = 'X' + pad(n++); return tables;
  }
  const ys = [...S].sort((a, b) => a.y - b.y), rows = []; let last = null;
  for (const s of ys) { if (!last || s.y - last.y0 > D * .55) { last = { y0: s.y, L: [] }; rows.push(last); } last.L.push(s); }
  rows.forEach((r, n) => r.L.sort((a, b) => a.x - b.x).forEach((s, k) => { s.code = rowName(n) + (r.L.length > 99 ? String(k + 1).padStart(3, '0') : pad(k + 1)); }));
  return tables;
}
function applyCad() {
  const B = buildCad(), { S, K, w, h } = B; if (S.length > 4000) return ($('#cadNote').textContent = 'Nhiều hơn 4.000 ghế. Hãy bỏ tích bớt nhóm hình không phải ghế.');
  const tables = nameSeats(B), b = [Infinity, Infinity, -Infinity, -Infinity], eat = (x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  S.forEach(s => { eat(s.x * K - w / 2, s.y * K - h / 2); eat(s.x * K + w / 2, s.y * K + h / 2); }); B.P.forEach(p => p.q.forEach(([x, y]) => eat(x * K, y * K)));
  if (!Number.isFinite(b[0])) return ($('#cadNote').textContent = 'Chưa có gì để đưa vào sơ đồ. Hãy tích ít nhất một lớp hoặc một nhóm ghế.');
  const ox = PAD - b[0], oy = PAD - b[1], X = v => Math.round(v * K + ox), Y = v => Math.round(v * K + oy), gid = tables.map(() => newId());
  const items = S.map(s => ({ id: newId(), seat: s.code, x: X(s.x) - w / 2, y: Math.round(Y(s.y) - h / 2), w, h, ...(s.t != null && { g: gid[s.t] }) }));
  tables.forEach((t, n) => { const r = Math.round(Math.max(30, t.R * K - h * .5 - 12)); if (t.R * K > 60) items.push({ id: newId(), label: `BÀN ${n + 1}`, round: 1, g: gid[n], x: X(t.x) - r, y: Y(t.y) - r, w: 2 * r, h: 2 * r }); });
  // Sân khấu: khung kín nhỏ nhất bao quanh chữ "sân khấu".
  const st = B.T.find(t => /s[aâ]n\s*kh[aấ]u|stage/i.test(t.s));
  if (st) {
    let g = null; for (const p of B.P) if (p.c) { const q = [Math.min(...p.q.map(v => v[0])), Math.min(...p.q.map(v => v[1])), Math.max(...p.q.map(v => v[0])), Math.max(...p.q.map(v => v[1]))], A = (q[2] - q[0]) * (q[3] - q[1]); if (st.x > q[0] && st.x < q[2] && st.y > q[1] && st.y < q[3] && A > 2 && !S.some(s => s.x > q[0] && s.x < q[2] && s.y > q[1] && s.y < q[3]) && (!g || A < g.A)) g = { q, A }; }
    const q = g ? g.q : [st.x - 3, st.y - .6, st.x + 3, st.y + .6]; items.push({ id: newId(), label: 'SÂN KHẤU', k: 'stage', x: X(q[0]), y: Y(q[1]), w: Math.round((q[2] - q[0]) * K), h: Math.round((q[3] - q[1]) * K) }); B.T = B.T.filter(t => t !== st);
  }
  // Nét dài giữ trước; giới hạn dung lượng để điện thoại CBNV mở nhanh.
  let path = '', cut = 0; B.P.sort((p, q) => q.len - p.len);
  for (const p of B.P) { let s = '', px, py; p.q.forEach(([x, y], i) => { const u = X(x), v = Y(y); if (i && Math.abs(u - px) < 2 && Math.abs(v - py) < 2 && i < p.q.length - 1) return; s += (i ? 'L' : 'M') + u + ' ' + v; px = u; py = v; }); if (path.length + s.length > 240000) { cut++; continue; } path += s; }
  const W = Math.round((b[2] - b[0]) + PAD), H = Math.round((b[3] - b[1]) + PAD), id = 'c' + newId();
  CADS[id] = { d: path, t: B.T.filter(t => !SEAT_TXT.test(t.s)).slice(0, 200).map(t => ({ x: X(t.x), y: Y(t.y), h: Math.max(8, Math.min(200, Math.round(t.h * K))), r: Math.round(t.r), s: t.s })) };
  const seatBy = new Map(PLAN().items.filter(i => i.seat).map(i => [i.id, canon(i.seat)])), old = new Map(Object.entries(PLAN().who).map(([e, i]) => [seatBy.get(i), e])), who = {}; let lost = Object.keys(PLAN().who).length;
  for (const i of items) if (i.seat && old.get(canon(i.seat))) { who[old.get(canon(i.seat))] = i.id; lost--; }
  setPlan(items, who, { id, x: 0, y: 0, w: W, h: H }, Math.round(K * 100) / 100);
  $('#cad').close(); C = null;
  msg(`Đã dựng ${S.length} ghế từ bản vẽ.${lost ? ` ${lost} người chưa có ghế vì mã ghế cũ không còn, vào "Xếp người" để xếp lại.` : ''}${cut ? ' Một số nét nhỏ được bỏ bớt cho nhẹ.' : ''} Kiểm tra rồi bấm Lưu sơ đồ.`, true);
}
function cadDraw() {
  const cv = $('#cadCv'), r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1; cv.width = r.width * dpr; cv.height = r.height * dpr;
  const B = buildCad(), b = [Infinity, Infinity, -Infinity, -Infinity], eat = ([x, y]) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  B.P.forEach(p => p.q.forEach(eat)); B.S.forEach(s => { eat([s.x - .4, s.y - .4]); eat([s.x + .4, s.y + .4]); });
  const x = cv.getContext('2d'); x.fillStyle = '#0a1c3a'; x.fillRect(0, 0, cv.width, cv.height);
  if (Number.isFinite(b[0])) {
    const k = Math.min(cv.width / (b[2] - b[0] || 1), cv.height / (b[3] - b[1] || 1)) * .94, ox = (cv.width - (b[2] - b[0]) * k) / 2 - b[0] * k, oy = (cv.height - (b[3] - b[1]) * k) / 2 - b[1] * k;
    x.strokeStyle = 'rgba(190,222,236,.8)'; x.lineWidth = dpr; x.beginPath(); for (const p of B.P) p.q.forEach(([u, v], i) => x[i ? 'lineTo' : 'moveTo'](u * k + ox, v * k + oy)); x.stroke();
    x.fillStyle = '#ecd196'; const z_ = Math.max(2 * dpr, B.D * .62 * k); for (const s of B.S) x.fillRect(s.x * k + ox - z_ / 2, s.y * k + oy - z_ / 2, z_, z_);
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; for (const t of B.T.slice(0, 200)) { const h = t.h * k; if (h < 7 || SEAT_TXT.test(t.s)) continue; x.save(); x.translate(t.x * k + ox, t.y * k + oy); x.rotate(t.r * Math.PI / 180); x.font = `600 ${h}px Mont,sans-serif`; x.fillText(t.s, 0, 0); x.restore(); }
  }
  const sz = Number.isFinite(b[0]) ? `Phạm vi ${(b[2] - b[0]).toFixed(1).replace('.', ',')} × ${(b[3] - b[1]).toFixed(1).replace('.', ',')} m. ` : '';
  $('#cadNote').textContent = `${B.S.length} ghế được nhận ra. ${sz}${C.m.cut ? 'Bản vẽ rất nặng nên chỉ đọc một phần. ' : ''}`;
  $('#cadGo').textContent = B.S.length ? `Dựng sơ đồ ${B.S.length} ghế` : 'Chỉ lấy bản vẽ làm nền';
}
$('#cadA').onclick = () => $('#cadF').click();
$('#cadF').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openCad(f); };
$('#cadT').onclick = () => { C.rot = (C.rot + 1) % 4; cadDraw(); };
$('#cadUnit').onchange = e => { C.per = +e.target.value; cadPanel(); cadDraw(); };
$('#cadX').onclick = () => $('#cad').close(); $('#cad').onclose = () => { if (cadJob) cadJob(); };
$('#cadGo').onclick = applyCad;
