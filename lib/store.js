// Dữ liệu nằm trong data/data.json, ghi ngay sau mỗi lần điểm danh.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { canon, toFree } = require('./excel');

// Trên Railway, dữ liệu nằm trong Volume để không mất khi cập nhật bản mới.
const dir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..', 'data');
const file = path.join(dir, 'data.json');
fs.mkdirSync(dir, { recursive: true });

let db = {
  settings: { company: 'TÊN ĐƠN VỊ', title: 'HỘI NGHỊ CÁN BỘ NHÂN VIÊN', host: '', port: 8686, open: false, sample: true },
  layout: null, people: [],
};
if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8'));
if (db.layout && db.layout.cols) db.layout = toFree(db.layout); // dữ liệu từ bản cũ dạng lưới
db.log = db.log || []; // các lần lễ tân báo sai
// Dữ liệu bản cũ dùng Mã NV: tạm lấy Mã NV làm khóa tới khi nạp danh sách có email.
for (const p of db.people) if (!p.email) { p.email = String(p.code).toLowerCase(); p.noEmail = true; }
db.rev = db.rev || 1; // tăng mỗi khi sơ đồ hoặc chỗ ngồi thay đổi

// Bỏ các ký tự dễ nhầm (0/O, 1/I/L).
const newCode = n => Array.from({ length: n }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[crypto.randomInt(31)]).join('');
const S = db.settings;
delete S.pin;
S.staffCode = S.staffCode || newCode(8);
S.adminCode = S.adminCode || newCode(12);
S.secret = S.secret || crypto.randomBytes(32).toString('hex');

function save() {
  const tmp = file + '.tmp', body = JSON.stringify(db, null, 1);
  fs.writeFileSync(tmp, body);
  // Phần mềm diệt virus đôi khi giữ file trong chốc lát.
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, body); }
}

function backup() {
  if (!db.people.length) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(dir, `saoluu-${stamp}.json`), JSON.stringify(db));
}

// Mã chỉ gồm 12 chữ số để máy quét USB không bị Unikey biến đổi thành chữ có dấu.
function newToken(used) {
  let t;
  do t = String(crypto.randomInt(1e11, 9.9e11)); while (used.has(t));
  used.add(t);
  return t;
}

function importData({ layout, people }) {
  backup();
  const byEmail = new Map(db.people.map(p => [p.email, p])), byCode = new Map(db.people.filter(p => p.noEmail).map(p => [p.email, p]));
  const find = p => byEmail.get(p.email) || (p.code && byCode.get(p.code.toLowerCase()));
  const used = new Set(db.people.map(p => p.token));
  const seats = layout.items.filter(i => i.seat).map(i => i.seat);
  const kept = new Set();
  const next = people.map(p => {
    const o = find(p); if (o) kept.add(o);
    return { ...p, token: o ? o.token : newToken(used), at: o ? o.at : null, via: o ? o.via : null, ...(o && o.dev && { dev: o.dev }) };
  });
  const taken = new Set(next.map(p => p.seat).filter(Boolean));
  let auto = 0;
  // Ưu tiên giữ ghế cũ của người chưa ghi ghế, sau đó mới xếp ghế trống.
  for (const p of next) {
    const o = find(p);
    const keep = !p.seat && o && o.seat && seats.find(s => canon(s) === canon(o.seat));
    if (keep && !taken.has(keep)) { p.seat = keep; taken.add(keep); }
  }
  const free = seats.filter(s => !taken.has(s));
  for (const p of next) if (!p.seat && free.length) { p.seat = free.shift(); auto++; }
  const added = next.length - kept.size, removed = db.people.length - kept.size;
  db.people = next;
  db.rev++;
  db.layout = layout;
  save();
  return { added, removed, people: next.length, seats: seats.length, auto, unseated: next.filter(p => !p.seat).length };
}

// Hủy điểm danh thì điện thoại đã dùng cũng được điểm danh lại.
function clear(p) { p.at = null; p.via = null; delete p.dev; }

function setSeat(p, raw) {
  db.rev++;
  if (!raw) { p.seat = ''; save(); return {}; }
  const it = db.layout.items.find(i => i.seat && canon(i.seat) === canon(raw));
  if (!it) return { error: `Ghế ${raw} không có trong sơ đồ.` };
  const other = db.people.find(x => x !== p && x.seat === it.seat);
  if (other) other.seat = p.seat;
  p.seat = it.seat;
  save();
  return { swapped: other ? other.name : null };
}

// seats: { email: mã ghế }. Chỉ đổi chỗ ngồi, không đụng tới kết quả điểm danh.
function saveLayout(layout, seats) {
  const codes = new Map(layout.items.filter(i => i.seat).map(i => [canon(i.seat), i.seat])), used = new Set();
  const next = db.people.map(p => {
    const s = Object.hasOwn(seats, p.email) ? codes.get(canon(seats[p.email])) : '';
    if (!s || used.has(s)) return '';
    used.add(s);
    return s;
  });
  backup();
  db.people.forEach((p, n) => { p.seat = next[n]; });
  db.layout = layout;
  db.rev++;
  save();
}

module.exports = { newCode, clear, dir, saveLayout, get db() { return db; }, save, backup, importData, setSeat };
