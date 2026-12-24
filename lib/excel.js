// Đọc / ghi file Excel: danh sách CBNV, sơ đồ chỗ ngồi, báo cáo điểm danh.
const ExcelJS = require('exceljs');

const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();

// "A01", "a1", "A 1" đều là cùng một ghế.
const canon = s => String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/\d+/g, d => String(Number(d)));
const SEAT = /^([A-Z]{1,4}\d{1,3}([-.]\d{1,3})?|\d{1,4})$/;

function text(cell) {
  let v = cell.value;
  if (v && typeof v === 'object') {
    if (v.richText) v = v.richText.map(r => r.text).join('');
    else if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = v.result;
    else if ('text' in v) v = v.text && v.text.richText ? v.text.richText.map(r => r.text).join('') : v.text;
  }
  if (v && typeof v === 'object') v = '';
  return String(v ?? '').trim();
}

const COLS = {
  email: ['email', 'e-mail', 'mail', 'dia chi email', 'email cong ty'],
  code: ['ma nv', 'ma nhan vien', 'ma cbnv', 'ma so', 'msnv', 'manv'],
  name: ['ho ten', 'ho va ten', 'ten', 'ten nhan vien', 'ho ten cbnv'],
  dept: ['phong ban', 'bo phan', 'don vi', 'phong/ban', 'ban/phong'],
  role: ['chuc vu', 'chuc danh', 'vi tri cong viec'],
  seat: ['ghe', 'so ghe', 'ma ghe', 'cho ngoi', 'vi tri ngoi', 'vi tri'],
};

function readLayout(ws, errors) {
  const spans = {};
  for (const m of ws.model.merges || []) {
    const [a, b] = m.split(':').map(x => ws.getCell(x));
    spans[a.address] = { rs: b.row - a.row + 1, cs: b.col - a.col + 1 };
  }
  const items = [], seen = new Map();
  ws.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: false }, cell => {
    if (cell.isMerged && cell.master.address !== cell.address) return;
    const t = text(cell);
    if (!t) return;
    const sp = spans[cell.address] || { rs: 1, cs: 1 };
    const it = { r: cell.row, c: cell.col, ...sp };
    const s = t.toUpperCase().replace(/\s+/g, '');
    // Nhãn như "CỬA 1" có dấu hoặc khoảng trắng nên không bị nhầm thành ghế.
    if (SEAT.test(s) && !/\s/.test(t)) {
      if (seen.has(canon(s))) errors.push(`Sơ đồ: ghế ${s} xuất hiện 2 lần (ô ${seen.get(canon(s))} và ${cell.address}).`);
      seen.set(canon(s), cell.address);
      it.seat = s;
    } else it.label = t;
    items.push(it);
  }));
  if (!items.some(i => i.seat)) { errors.push('Sheet SoDo chưa có ghế nào (ví dụ: A01, A02, VIP01).'); return null; }
  const r0 = Math.min(...items.map(i => i.r)) - 1, c0 = Math.min(...items.map(i => i.c)) - 1;
  items.forEach(i => { i.r -= r0; i.c -= c0; });
  return {
    rows: Math.max(...items.map(i => i.r + i.rs - 1)),
    cols: Math.max(...items.map(i => i.c + i.cs - 1)),
    items,
  };
}

function readPeople(ws, errors, tail) {
  let head = 0, map = {};
  for (let r = 1; r <= Math.min(20, ws.rowCount) && !head; r++) {
    const m = {};
    ws.getRow(r).eachCell(c => {
      const t = fold(text(c));
      for (const k in COLS) if (!m[k] && COLS[k].includes(t)) m[k] = c.col;
    });
    if (m.email && m.name) { head = r; map = m; }
  }
  if (!head) { errors.push('Sheet DanhSach: không tìm thấy dòng tiêu đề có cột "Email" và "Họ tên".'); return []; }
  const people = [], codes = new Map();
  for (let r = head + 1; r <= ws.rowCount; r++) {
    const get = k => (map[k] ? text(ws.getRow(r).getCell(map[k])) : '');
    // Email là khóa của mỗi người vì họ tên có thể trùng.
    const p = { email: get('email').replace(/^mailto:/i, '').toLowerCase(), code: get('code'), name: get('name'), dept: get('dept'), role: get('role'), seat: get('seat') };
    if (!p.email && !p.name) continue;
    if (tail && p.email && !p.email.includes('@')) p.email += '@' + tail;
    if (!p.email) { errors.push(`Danh sách dòng ${r}: thiếu Email (${p.name}).`); continue; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) { errors.push(`Danh sách dòng ${r}: Email "${p.email}" không đúng dạng.`); continue; }
    if (!p.name) { errors.push(`Danh sách dòng ${r}: thiếu Họ tên (${p.email}).`); continue; }
    const k = p.email;
    if (codes.has(k)) { errors.push(`Danh sách dòng ${r}: Email ${p.email} bị trùng với dòng ${codes.get(k)}.`); continue; }
    codes.set(k, r);
    people.push({ ...p, row: r });
  }
  if (!people.length) errors.push('Sheet DanhSach chưa có CBNV nào.');
  return people;
}

// Đổi lưới Excel thành tọa độ tự do (đơn vị: một ghế rộng 100, cao 50). Lối đi trống được thu hẹp.
function toFree(g) {
  const cw = Array(g.cols).fill(45), rh = Array(g.rows).fill(20);
  for (const i of g.items) {
    if (i.cs === 1 && i.seat) cw[i.c - 1] = 106;
    if (i.rs === 1) rh[i.r - 1] = Math.max(rh[i.r - 1], i.seat ? 56 : 44);
  }
  const at = (a, n) => a.slice(0, n).reduce((x, y) => x + y, 0);
  return {
    w: at(cw, g.cols) - 6, h: at(rh, g.rows) - 6,
    items: g.items.map((i, n) => {
      const x = at(cw, i.c - 1), y = at(rh, i.r - 1);
      return { id: 'i' + n, ...(i.seat ? { seat: i.seat } : { label: i.label }), x, y,
        w: at(cw, i.c - 1 + i.cs) - x - 6, h: at(rh, i.r - 1 + i.rs) - y - 6 };
    }),
  };
}

// Khung thẳng bao quanh vật đã xoay.
function outer(i) {
  if (!i.a) return i;
  const t = i.a * Math.PI / 180, w = Math.abs(i.w * Math.cos(t)) + Math.abs(i.h * Math.sin(t)), h = Math.abs(i.w * Math.sin(t)) + Math.abs(i.h * Math.cos(t));
  return { x: Math.floor(i.x + (i.w - w) / 2), y: Math.floor(i.y + (i.h - h) / 2), w: Math.ceil(w), h: Math.ceil(h) };
}
const KINDS = ['wall', 'door', 'stage', 'desk', 'col', 'screen'];
// Nét bản vẽ AutoCAD: chỉ nhận lệnh vẽ đường thẳng và chữ, không nhận mã HTML.
function cleanCad(c, num) {
  if (!c || ![c.x, c.y].every(v => num(v, -1e5, 1e5)) || ![c.w, c.h].every(v => num(v, 10, 2e5)) || typeof c.d !== 'string' || c.d.length > 260000 || !/^[ML\d .-]*$/.test(c.d)) return null;
  const t = (Array.isArray(c.t) ? c.t : []).slice(0, 200).filter(q => q && [q.x, q.y, q.r].every(v => num(v, -2e5, 2e5)) && num(q.h, 1, 500)).map(q => ({ x: Math.round(q.x), y: Math.round(q.y), h: Math.round(q.h), r: Math.round(q.r), s: String(q.s || '').slice(0, 60) }));
  return { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h), d: c.d, t };
}
// Kiểm tra sơ đồ gửi từ trang thiết kế, trả về bản sạch với tọa độ bắt đầu từ 0.
function cleanLayout(b) {
  const errors = [], seen = new Set(), ids = new Set(), items = [];
  if (!Array.isArray(b.items) || b.items.length > 5000) return { errors: ['Dữ liệu sơ đồ không hợp lệ.'] };
  const num = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;
  for (const i of b.items) {
    if (!i || !num(i.x, -1e5, 1e5) || !num(i.y, -1e5, 1e5) || !num(i.w, 10, 2e4) || !num(i.h, 10, 2e4) || !/^\w{1,40}$/.test(i.id) || ids.has(i.id)) return { errors: ['Dữ liệu sơ đồ không hợp lệ.'] };
    ids.add(i.id);
    const o = { id: i.id, x: Math.round(i.x), y: Math.round(i.y), w: Math.round(i.w), h: Math.round(i.h) };
    if (typeof i.seat === 'string') {
      const s = i.seat.toUpperCase().trim();
      if (!SEAT.test(s)) errors.push(`Mã ghế "${i.seat}" không hợp lệ.`);
      else if (seen.has(canon(s))) errors.push(`Mã ghế ${s} bị trùng.`);
      seen.add(canon(s)); o.seat = s;
    } else o.label = String(i.label ?? '').slice(0, 80);
    if (i.round) o.round = 1;
    if (!o.seat && KINDS.includes(i.k)) o.k = i.k;
    if ([1, 2, 3].includes(i.r)) o.r = i.r;
    if (num(i.a, 1, 359) && !i.p) o.a = Math.round(i.a); // góc xoay quanh tâm, theo chiều kim đồng hồ
    // Tường nhiều điểm: p = [x, y, độ cong] tính từ góc khung, t = bề dày, rr = bán kính bo góc, c = khép kín.
    if (o.k === 'wall' && Array.isArray(i.p)) {
      if (i.p.length < 2 || i.p.length > 300 || !num(i.t, 2, 1000) || !i.p.every(q => Array.isArray(q) && num(q[0], -10, 2e4) && num(q[1], -10, 2e4) && (q[2] === undefined || num(q[2], -5, 5)))) return { errors: ['Dữ liệu tường không hợp lệ.'] };
      o.p = i.p.map(q => [Math.round(q[0]), Math.round(q[1]), ...(q[2] ? [Math.round(q[2] * 1000) / 1000] : [])]); o.t = Math.round(i.t);
      if (num(i.rr, 1, 2e4)) o.rr = Math.round(i.rr); if (i.c) o.c = 1;
    }
    if (/^\w{1,40}$/.test(i.g || '')) o.g = i.g;
    items.push(o);
  }
  if (!seen.size) errors.push('Sơ đồ chưa có ghế nào.');
  if (errors.length) return { errors };
  const cad = cleanCad(b.cad, num), all = cad ? [...items, cad] : items;
  const x0 = Math.min(...all.map(i => outer(i).x)), y0 = Math.min(...all.map(i => outer(i).y));
  all.forEach(i => { i.x -= x0; i.y -= y0; });
  const layout = { free: true, w: Math.max(...all.map(i => outer(i).x + outer(i).w)), h: Math.max(...all.map(i => outer(i).y + outer(i).h)), items, ...(cad && { cad }), ...(num(b.m, 20, 5000) && { m: b.m }) };
  const g = b.bg;
  if (g && /^nen-\d+\.jpg$/.test(g.file) && num(g.x, -1e5, 1e5) && num(g.y, -1e5, 1e5) && num(g.w, 10, 1e5) && num(g.h, 10, 1e5))
    layout.bg = { file: g.file, x: g.x - x0, y: g.y - y0, w: g.w, h: g.h };
  return { errors, layout };
}

// keep: sơ đồ đang dùng, khi người dùng chỉ muốn cập nhật danh sách.
// tail: đuôi email công ty, tự thêm cho ô Email chỉ ghi phần trước @.
async function readWorkbook(buffer, keep, tail) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { return { errors: ['Không đọc được file. Hãy lưu file dạng .xlsx rồi tải lại.'] }; }
  const find = n => wb.worksheets.find(w => fold(w.name).replace(/[\s_-]/g, '') === n);
  const wp = find('danhsach'), wl = find('sodo'), errors = [];
  if (!wp) errors.push('File thiếu sheet "DanhSach".');
  if (!wl && !keep) errors.push('File thiếu sheet "SoDo".');
  if (errors.length) return { errors };
  const grid = keep ? null : readLayout(wl, errors), layout = keep || (grid && toFree(grid)), people = readPeople(wp, errors, tail);
  if (layout) {
    const seats = new Map(layout.items.filter(i => i.seat).map(i => [canon(i.seat), i.seat]));
    const used = new Map();
    for (const p of people) {
      if (!p.seat) continue;
      const k = canon(p.seat);
      if (!seats.has(k)) errors.push(`Danh sách dòng ${p.row}: ghế ${p.seat} không có trong sơ đồ (${p.name}).`);
      else if (used.has(k)) errors.push(`Danh sách dòng ${p.row}: ghế ${p.seat} đã xếp cho ${used.get(k)}.`);
      else { used.set(k, p.name); p.seat = seats.get(k); }
    }
  }
  people.forEach(p => delete p.row);
  return { errors, layout, people };
}

const thin = { style: 'thin', color: { argb: 'FFB8BEC9' } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
function header(ws, widths) {
  const r = ws.getRow(1);
  r.height = 24;
  r.eachCell(c => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1F45' } };
    c.alignment = { vertical: 'middle' };
  });
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

async function sampleWorkbook() {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('DanhSach');
  a.addRow(['Email', 'Họ tên', 'Phòng ban', 'Chức vụ', 'Ghế', 'Mã NV']);
  a.getColumn(6).numFmt = '@';
  const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Huỳnh', 'Phan'];
  const dem = ['Văn', 'Thị', 'Minh', 'Ngọc', 'Quốc', 'Thanh', 'Hoài'];
  const ten = ['An', 'Bình', 'Châu', 'Dũng', 'Giang', 'Hà', 'Hưng', 'Khánh', 'Linh', 'Mai', 'Nam', 'Phúc', 'Quỳnh'];
  const pb = ['Ban Giám đốc', 'Phòng Kế toán', 'Phòng Dự toán', 'Phòng Vật tư', 'Phòng Hành chính', 'Ban Chỉ huy 1', 'Ban Chỉ huy 2', 'Đội thi công'];
  const rows = 'ABCDEFGHIJ'.split('');
  for (let i = 0; i < 116; i++) {
    a.addRow([`mau${String(i + 1).padStart(3, '0')}@example.com`, `${ho[i % 11]} ${dem[i % 7]} ${ten[i % 13]}`,
      pb[Math.min(7, Math.floor(i / 14))], i < 4 ? 'Lãnh đạo' : 'Nhân viên',
      `${rows[Math.floor(i / 12)]}${String(i % 12 + 1).padStart(2, '0')}`, `MAU${String(i + 1).padStart(3, '0')}`]);
  }
  header(a, [30, 28, 22, 20, 10, 12]);

  const s = wb.addWorksheet('SoDo');
  for (let c = 1; c <= 13; c++) s.getColumn(c).width = 8;
  const label = (range, t) => {
    s.mergeCells(range);
    const c = s.getCell(range.split(':')[0]);
    c.value = t; c.font = { bold: true }; c.border = box;
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0EDF1' } };
  };
  label('C1:K1', 'SÂN KHẤU');
  rows.forEach((L, i) => {
    const r = i + 3 + (i >= 5 ? 1 : 0);
    for (let n = 1; n <= 12; n++) {
      const c = s.getCell(r, n + (n > 6 ? 1 : 0));
      c.value = `${L}${String(n).padStart(2, '0')}`;
      c.border = box; c.alignment = { horizontal: 'center', vertical: 'middle' };
    }
    s.getRow(r).height = 22;
  });
  label('A15:C15', 'LỐI VÀO');
  label('K15:M15', 'BÀN LỄ TÂN');

  const h = wb.addWorksheet('HuongDan');
  h.getColumn(1).width = 110;
  [
    'CÁCH ĐIỀN FILE',
    '1. Sheet DanhSach: mỗi CBNV một dòng. Bắt buộc có Email (không trùng) và Họ tên. Mã NV có thể bỏ trống.',
    '2. Cột Ghế có thể để trống, hệ thống sẽ tự xếp vào ghế còn trống theo thứ tự danh sách.',
    '3. Sheet SoDo: vẽ hội trường ngay trên các ô Excel. Mỗi ô ghi mã ghế là một chỗ ngồi: A01, B12, VIP01 hoặc BAN1-05.',
    '4. Ô để trống là lối đi. Ô ghi chữ khác (SÂN KHẤU, LỐI VÀO, CỬA SỐ 1) là nhãn; có thể gộp ô để nhãn rộng hơn.',
    '5. Cần bàn tròn hoặc kéo ghế bằng chuột: dùng trang Thiết kế sơ đồ, khi đó file này chỉ cần sheet DanhSach.',
    '6. Lưu file, vào trang Quản trị và bấm "Nạp file Excel". CBNV cũ giữ nguyên mã QR đã in khi Email không đổi.',
  ].forEach((t, i) => { const r = h.addRow([t]); r.getCell(1).alignment = { wrapText: true }; if (!i) r.font = { bold: true }; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const when = t => (t ? new Date(t).toLocaleString('vi-VN', { hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }) : '');
async function reportWorkbook(people, title, log = []) {
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('TongHop');
  const depts = [...new Set(people.map(p => p.dept || '(Chưa ghi)'))];
  s.addRow(['Phòng ban', 'Tổng số', 'Có mặt', 'Vắng', 'Tỷ lệ']);
  const n = people.length + 1;
  depts.forEach((d, i) => {
    const r = i + 2, q = `A${r}`, L = people.filter(p => (p.dept || '(Chưa ghi)') === d), ok = L.filter(p => p.at).length;
    s.addRow([d, { formula: `COUNTIF(DiemDanh!$D$2:$D$${n},${q})`, result: L.length },
      { formula: `COUNTIFS(DiemDanh!$D$2:$D$${n},${q},DiemDanh!$G$2:$G$${n},"Có mặt")`, result: ok },
      { formula: `B${r}-C${r}`, result: L.length - ok }, { formula: `C${r}/B${r}`, result: ok / L.length }]);
  });
  const e = depts.length + 1, ok = people.filter(p => p.at).length;
  const sum = (c, v) => ({ formula: `SUM(${c}2:${c}${e})`, result: v });
  s.addRow(['Tổng cộng', sum('B', people.length), sum('C', ok), sum('D', people.length - ok),
    { formula: `C${e + 1}/B${e + 1}`, result: people.length ? ok / people.length : 0 }]).font = { bold: true };
  s.getColumn(5).numFmt = '0%';
  header(s, [30, 12, 12, 12, 12]);
  s.addRow([]); s.addRow([title]); s.addRow([`Xuất lúc ${when(Date.now())}`]);

  const w = wb.addWorksheet('DiemDanh');
  w.addRow(['STT', 'Email', 'Họ tên', 'Phòng ban', 'Chức vụ', 'Ghế', 'Trạng thái', 'Thời gian', 'Người ghi nhận', 'Mã NV']);
  people.forEach((p, i) => w.addRow([i + 1, p.email, p.name, p.dept || '(Chưa ghi)', p.role, p.seat || '', p.at ? 'Có mặt' : 'Vắng', when(p.at), p.via || '', p.code || '']));
  header(w, [6, 30, 28, 24, 20, 9, 12, 22, 20, 12]);
  w.autoFilter = `A1:J${n}`;

  const e2 = wb.addWorksheet('BaoSai');
  e2.addRow(['Thời gian', 'Người báo', 'Email trên mã QR', 'Họ tên trên mã QR', 'Xử lý']);
  log.forEach(l => e2.addRow([when(l.t), l.who, l.email, l.name, l.undone ? 'Đã hủy lượt quét' : 'Giữ lượt điểm danh trước đó']));
  header(e2, [22, 22, 30, 28, 30]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { toFree, cleanLayout, readWorkbook, sampleWorkbook, reportWorkbook, canon };
