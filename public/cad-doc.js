// Đọc file AutoCAD (DWG, DXF) ngay trên trình duyệt, chạy riêng để trang không bị đơ. File không gửi đi đâu.
// Kết quả: nét vẽ phẳng theo lớp, chữ, và các nhóm hình lặp lại có thể là ghế.
const MAXP = 400000;
let lib;
const V = { ghe: /gh[eế]|chair|seat|ch[oỗ]\s*ng[oồ]i|stuhl/i };
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const flip = e => e.extrusionDirection && e.extrusionDirection.z < 0;
function arc(cx, cy, r, a0, a1, r2 = r, rot = 0) {
  while (a1 <= a0) a1 += 2 * Math.PI;
  const n = Math.max(2, Math.ceil((a1 - a0) / (Math.PI / 12))), P = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n, x = r * Math.cos(a), y = r2 * Math.sin(a); P.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]); }
  return P;
}
function bulge(a, b, k) {
  const t = 4 * Math.atan(k), dx = b[0] - a[0], dy = b[1] - a[1], c = Math.hypot(dx, dy); if (!c) return [];
  const r = c / (2 * Math.sin(t / 2)), h = r * Math.cos(t / 2), mx = (a[0] + b[0]) / 2 - dy / c * h, my = (a[1] + b[1]) / 2 + dx / c * h, s = Math.atan2(a[1] - my, a[0] - mx), n = Math.max(2, Math.ceil(Math.abs(t) / (Math.PI / 12))), P = [];
  for (let i = 1; i < n; i++) P.push([mx + Math.abs(r) * Math.cos(s + t * i / n), my + Math.abs(r) * Math.sin(s + t * i / n)]);
  return P;
}
// Nét của một đối tượng trong hệ tọa độ của chính nó.
function lines(e) {
  const v = p => [p.x, p.y];
  switch (e.type) {
    case 'LINE': return [{ p: [v(e.startPoint), v(e.endPoint)] }];
    case 'CIRCLE': return [{ p: arc(e.center.x, e.center.y, e.radius, 0, 2 * Math.PI), c: 1 }];
    case 'ARC': return [{ p: arc(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle) }];
    case 'ELLIPSE': { const M = e.majorAxisEndPoint, R = Math.hypot(M.x, M.y); return [{ p: arc(e.center.x, e.center.y, R, e.startAngle || 0, e.endAngle || 2 * Math.PI, R * e.axisRatio, Math.atan2(M.y, M.x)) }]; }
    case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE_2D': {
      const L = e.vertices || [], P = [], c = !!((e.flag || 0) & 513) || L.length > 3 && Math.hypot(L[0].x - L.at(-1).x, L[0].y - L.at(-1).y) < 1e-6;
      L.forEach((q, i) => { P.push(v(q)); const n = L[i + 1] || (c && L[0]); if (q.bulge && n) P.push(...bulge(v(q), v(n), q.bulge)); });
      if (c && P.length) P.push(P[0]); return P.length > 1 ? [{ p: P, c }] : [];
    }
    case 'SPLINE': { const P = (e.fitPoints && e.fitPoints.length > 1 ? e.fitPoints : e.controlPoints || []).map(v); return P.length > 1 ? [{ p: P }] : []; }
    case 'SOLID': { const P = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].filter(Boolean).map(v); return P.length > 2 ? [{ p: [...P, P[0]], c: 1 }] : []; }
  }
  return [];
}
const plain = s => String(s || '').replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\P/g, ' ').replace(/\\[ACcFfHhQqTtWwLlOoKkp][^;\\{}]*;?/g, '').replace(/%%[cdpuo]/gi, '').replace(/[{}]/g, '').trim();

function read(db) {
  const recs = new Map(db.tables.BLOCK_RECORD.entries.map(b => [b.name.toUpperCase(), b])), ms = recs.get('*MODEL_SPACE');
  const lay = new Map(), layers = [];
  const layer = n => { if (!lay.has(n)) { const r = db.tables.LAYER.entries.find(l => l.name === n) || {}; lay.set(n, layers.length); layers.push({ name: n, off: !!(r.off || r.frozen), n: 0 }); } return lay.get(n); };
  const prims = [], texts = [], ins = []; let pts = 0, cut = false;
  const boxOf = new Map(); // khung của block trong hệ tọa độ riêng
  function blockBox(name, depth = 0) {
    if (boxOf.has(name)) return boxOf.get(name);
    const b = [Infinity, Infinity, -Infinity, -Infinity]; boxOf.set(name, b); const r = recs.get(name); if (!r || depth > 5) return b;
    const eat = (x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
    for (const e of r.entities || []) {
      if (e.type === 'INSERT') { const q = blockBox((e.name || '').toUpperCase(), depth + 1); if (q[0] <= q[2]) { const m = matrix(e, recs.get(e.name.toUpperCase())); for (const [x, y] of [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]]) eat(...at(m, x, y)); } }
      else for (const l of lines(e)) for (const [x, y] of l.p) eat(flip(e) ? -x : x, y);
    }
    return b;
  }
  function matrix(e, r, c = 0, w = 0) {
    const a = e.rotation || 0, C = Math.cos(a), S = Math.sin(a), sx = e.xScale || 1, sy = e.yScale || 1, o = r.basePoint || { x: 0, y: 0 }, ox = c * (e.columnSpacing || 0), oy = w * (e.rowSpacing || 0);
    let m = [C * sx, S * sx, -S * sy, C * sy, 0, 0]; const p = at(m, -o.x, -o.y); m[4] = p[0] + e.insertionPoint.x + C * ox - S * oy; m[5] = p[1] + e.insertionPoint.y + S * ox + C * oy;
    return flip(e) ? mul([-1, 0, 0, 1, 0, 0], m) : m;
  }
  function walk(ents, m, up, L0, depth) {
    for (const e of ents || []) {
      if (cut || e.isVisible === false) continue;
      const l = e.layer === '0' && L0 != null ? L0 : layer(e.layer || '0');
      if (e.type === 'INSERT' || e.type === 'DIMENSION') {
        const nm = (e.name || '').toUpperCase(), r = recs.get(nm); if (!r || depth > 6) continue;
        if (e.type === 'DIMENSION') continue; // đường kích thước không cần trên sơ đồ ghế
        for (let c = 0; c < Math.min(200, e.columnCount || 1); c++) for (let w = 0; w < Math.min(200, e.rowCount || 1); w++) {
          const M = mul(m, matrix(e, r, c, w)), b = blockBox(nm), id = ins.length;
          if (ins.length > 60000) { cut = true; return; }
          const sx = Math.hypot(M[0], M[1]), sy = Math.hypot(M[2], M[3]), q = b[0] <= b[2] ? at(M, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2) : null;
          ins.push({ up, name: e.name, l, q, w: (b[2] - b[0]) * sx, h: (b[3] - b[1]) * sy });
          walk(r.entities, M, id, l, depth + 1);
          for (const t of e.attribs || []) if (t.text) text(t, m, l, id);
        }
      } else if (e.type === 'TEXT' || e.type === 'MTEXT' || e.type === 'ATTRIB') text(e, m, l, up);
      else for (const g of lines(e)) {
        const P = g.p.map(([x, y]) => at(m, flip(e) ? -x : x, y)); if (!P.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue;
        pts += P.length; if (pts > MAXP) { cut = true; return; }
        layers[l].n++; prims.push({ l, up, c: g.c ? 1 : 0, p: P });
      }
    }
  }
  function text(e, m, l, up) {
    const s = plain(typeof e.text === 'object' ? e.text.text : e.text); if (!s || texts.length > 20000) return;
    const mid = e.type === 'MTEXT' ? e.insertionPoint : (e.halign || e.valign) && e.endPoint ? e.endPoint : e.startPoint || e.insertionPoint; if (!mid) return;
    const h = (e.textHeight || 1) * Math.hypot(m[2], m[3]), c = e.type === 'MTEXT' ? [2, 5, 8].includes(e.attachmentPoint) : e.halign > 0 || e.valign > 0, p = at(m, mid.x, mid.y), r = (e.rotation || 0) + Math.atan2(m[1], m[0]);
    if (!c) { const w = s.length * h * .32; p[0] += Math.cos(r) * w - Math.sin(r) * h / 2; p[1] += Math.sin(r) * w + Math.cos(r) * h / 2; }
    layers[l].n++; texts.push({ l, up, x: p[0], y: p[1], h, r, s: s.slice(0, 60) });
  }
  walk(ms ? ms.entities && ms.entities.length ? ms.entities : db.entities.filter(e => e.ownerBlockRecordSoftId === ms.handle) : db.entities, [1, 0, 0, 1, 0, 0], -1, null, 0);

  // Nhóm hình lặp lại: block cùng tên, hoặc nét kín cùng lớp, cùng cỡ.
  const G = new Map(), put = (k, o, it) => { if (!G.has(k)) G.set(k, { ...o, items: [] }); G.get(k).items.push(it); };
  ins.forEach((i, n) => { if (i.q && i.w > 0 && i.h > 0) put('b:' + i.name, { name: i.name, block: 1, l: i.l }, { x: i.q[0], y: i.q[1], w: i.w, h: i.h, ins: n }); });
  prims.forEach((p, n) => {
    if (!p.c || p.up >= 0) return;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of p.p) { a = Math.min(a, x); c = Math.max(c, x); b = Math.min(b, y); d = Math.max(d, y); }
    const w = c - a, h = d - b; if (!(w > 0 && h > 0)) return; const sz = Math.round(Math.log(w * h) * 8);
    put(`p:${p.l}:${sz}`, { name: `Hình kín trên lớp ${layers[p.l].name}`, l: p.l }, { x: (a + c) / 2, y: (b + d) / 2, w, h, prim: n });
  });
  // Hai hình chồng nhau cùng tâm (đệm và tựa ghế) chỉ tính một.
  const groups = [...G.values()].map(g => {
    const seen = new Set(), t = Math.max(g.items[0].w, g.items[0].h) / 3; g.items = g.items.filter(i => { const k = Math.round(i.x / t) + ',' + Math.round(i.y / t); if (seen.has(k)) return false; seen.add(k); return true; });
    return g;
  }).filter(g => g.items.length >= 4).map(g => ({ ...g, layer: layers[g.l].name, hint: V.ghe.test(g.name) || V.ghe.test(layers[g.l].name) }))
    .sort((a, b) => b.hint - a.hint || b.items.length - a.items.length).slice(0, 40);
  return { layers, prims, texts, up: ins.map(i => i.up), groups, unit: db.header && db.header.INSUNITS || 0, cut };
}
onmessage = async e => {
  try {
    lib = lib || await import('/cad/dist/libredwg-web.js');
  } catch (x) { if (!lib) return postMessage({ error: 'Không tải được bộ đọc AutoCAD. Kiểm tra mạng rồi thử lại.' }); }
  try {
    const L = await lib.LibreDwg.create('/cad/wasm'), d = L.dwg_read_data(e.data.buf, e.data.dxf ? lib.Dwg_File_Type.DXF : lib.Dwg_File_Type.DWG);
    if (!d) throw new Error('empty');
    const db = L.convert(d); L.dwg_free(d); postMessage(read(db));
  } catch (x) { console.error(x); postMessage({ error: 'Không đọc được bản vẽ này. Trong AutoCAD, dùng Save As kiểu "AutoCAD 2018 Drawing" hoặc DXF rồi thử lại.' }); }
};
