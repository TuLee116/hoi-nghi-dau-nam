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
    else if ('text' in v) v = v.text;
  }
  if (v && typeof v === 'object') v = '';
  return String(v ?? '').trim();
}

const COLS = {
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

function readPeople(ws, errors) {
  let head = 0, map = {};
  for (let r = 1; r <= Math.min(20, ws.rowCount) && !head; r++) {
    const m = {};
    ws.getRow(r).eachCell(c => {
      const t = fold(text(c));
      for (const k in COLS) if (!m[k] && COLS[k].includes(t)) m[k] = c.col;
    });
    if (m.code && m.name) { head = r; map = m; }
  }
  if (!head) { errors.push('Sheet DanhSach: không tìm thấy dòng tiêu đề có cột "Mã NV" và "Họ tên".'); return []; }
  const people = [], codes = new Map();
  for (let r = head + 1; r <= ws.rowCount; r++) {
    const get = k => (map[k] ? text(ws.getRow(r).getCell(map[k])) : '');
    const p = { code: get('code'), name: get('name'), dept: get('dept'), role: get('role'), seat: get('seat') };
    if (!p.code && !p.name) continue;
    if (!p.code) { errors.push(`Danh sách dòng ${r}: thiếu Mã NV (${p.name}).`); continue; }
    if (!p.name) { errors.push(`Danh sách dòng ${r}: thiếu Họ tên (${p.code}).`); continue; }
    const k = p.code.toUpperCase();
    if (codes.has(k)) { errors.push(`Danh sách dòng ${r}: Mã NV ${p.code} bị trùng với dòng ${codes.get(k)}.`); continue; }
    codes.set(k, r);
    people.push({ ...p, row: r });
  }
  if (!people.length) errors.push('Sheet DanhSach chưa có CBNV nào.');
  return people;
}

async function readWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { return { errors: ['Không đọc được file. Hãy lưu file dạng .xlsx rồi tải lại.'] }; }
  const find = n => wb.worksheets.find(w => fold(w.name).replace(/[\s_-]/g, '') === n);
  const wp = find('danhsach'), wl = find('sodo'), errors = [];
  if (!wp) errors.push('File thiếu sheet "DanhSach".');
  if (!wl) errors.push('File thiếu sheet "SoDo".');
  if (errors.length) return { errors };
  const layout = readLayout(wl, errors), people = readPeople(wp, errors);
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
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2A44' } };
    c.alignment = { vertical: 'middle' };
  });
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

async function sampleWorkbook() {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('DanhSach');
  a.addRow(['Mã NV', 'Họ tên', 'Phòng ban', 'Chức vụ', 'Ghế']);
  a.getColumn(1).numFmt = '@';
  const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Huỳnh', 'Phan'];
  const dem = ['Văn', 'Thị', 'Minh', 'Ngọc', 'Quốc', 'Thanh', 'Hoài'];
  const ten = ['An', 'Bình', 'Châu', 'Dũng', 'Giang', 'Hà', 'Hưng', 'Khánh', 'Linh', 'Mai', 'Nam', 'Phúc', 'Quỳnh'];
  const pb = ['Ban Giám đốc', 'Phòng Kế toán', 'Phòng Dự toán', 'Phòng Vật tư', 'Phòng Hành chính', 'Ban Chỉ huy 1', 'Ban Chỉ huy 2', 'Đội thi công'];
  const rows = 'ABCDEFGHIJ'.split('');
  for (let i = 0; i < 116; i++) {
    a.addRow([`MAU${String(i + 1).padStart(3, '0')}`, `${ho[i % 11]} ${dem[i % 7]} ${ten[i % 13]}`,
      pb[Math.min(7, Math.floor(i / 14))], i < 4 ? 'Lãnh đạo' : 'Nhân viên',
      `${rows[Math.floor(i / 12)]}${String(i % 12 + 1).padStart(2, '0')}`]);
  }
  header(a, [12, 28, 22, 20, 10]);

  const s = wb.addWorksheet('SoDo');
  for (let c = 1; c <= 13; c++) s.getColumn(c).width = 8;
  const label = (range, t) => {
    s.mergeCells(range);
    const c = s.getCell(range.split(':')[0]);
    c.value = t; c.font = { bold: true }; c.border = box;
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE2EE' } };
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
    '1. Sheet DanhSach: mỗi CBNV một dòng. Bắt buộc có Mã NV (không trùng) và Họ tên.',
    '2. Cột Ghế có thể để trống, hệ thống sẽ tự xếp vào ghế còn trống theo thứ tự danh sách.',
    '3. Sheet SoDo: vẽ hội trường ngay trên các ô Excel. Mỗi ô ghi mã ghế là một chỗ ngồi: A01, B12, VIP01 hoặc BAN1-05.',
    '4. Ô để trống là lối đi. Ô ghi chữ khác (SÂN KHẤU, LỐI VÀO, CỬA SỐ 1) là nhãn; có thể gộp ô để nhãn rộng hơn.',
    '5. Lưu file, vào trang Quản trị và bấm "Nạp file Excel". CBNV cũ giữ nguyên mã QR đã in khi Mã NV không đổi.',
  ].forEach((t, i) => { const r = h.addRow([t]); r.getCell(1).alignment = { wrapText: true }; if (!i) r.font = { bold: true }; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const when = t => (t ? new Date(t).toLocaleString('vi-VN', { hour12: false }) : '');
async function reportWorkbook(people, title) {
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
  w.addRow(['STT', 'Mã NV', 'Họ tên', 'Phòng ban', 'Chức vụ', 'Ghế', 'Trạng thái', 'Thời gian', 'Hình thức']);
  people.forEach((p, i) => w.addRow([i + 1, p.code, p.name, p.dept || '(Chưa ghi)', p.role, p.seat || '', p.at ? 'Có mặt' : 'Vắng', when(p.at), p.via || '']));
  header(w, [6, 12, 28, 24, 20, 9, 12, 22, 16]);
  w.autoFilter = `A1:I${n}`;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { readWorkbook, sampleWorkbook, reportWorkbook, canon };
