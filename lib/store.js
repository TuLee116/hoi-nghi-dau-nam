// Nơi lưu dữ liệu: có DATABASE_URL (Railway) thì dùng Postgres; không có (laptop trong mạng nội bộ) thì dùng data/data.json.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { canon, toFree } = require('./excel');

const pg = process.env.DATABASE_URL ? require('./pg')(process.env.DATABASE_URL) : null;
const dir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..', 'data');
const file = path.join(dir, 'data.json');
if (!pg) fs.mkdirSync(dir, { recursive: true });

// Bỏ các ký tự dễ nhầm (0/O, 1/I/L).
const newCode = n => Array.from({ length: n }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[crypto.randomInt(31)]).join('');
// Bổ sung phần còn thiếu của dữ liệu từ các bản trước.
function ready(d) {
  if (d.layout && d.layout.cols) d.layout = toFree(d.layout); // bản cũ dạng lưới
  d.log = d.log || []; // các lần lễ tân báo sai
  // Bản cũ dùng Mã NV: tạm lấy Mã NV làm khóa tới khi nạp danh sách có email.
  for (const p of d.people) if (!p.email) { p.email = String(p.code).toLowerCase(); p.noEmail = true; }
  d.rev = d.rev || 1; // tăng mỗi khi sơ đồ hoặc chỗ ngồi thay đổi
  const S = d.settings;
  delete S.pin;
  S.staffCode = S.staffCode || newCode(8);
  S.adminCode = S.adminCode || newCode(12);
  S.secret = S.secret || crypto.randomBytes(32).toString('hex');
  return d;
}
let db = ready(!pg && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {
  settings: { company: 'TÊN ĐƠN VỊ', title: 'HỘI NGHỊ CÁN BỘ NHÂN VIÊN', host: '', port: 8686, open: false, sample: true },
  layout: null, people: [],
});

// ---------- ghi dữ liệu ----------
let want = 0, saved = 0, running = null, retry = null, backups = [];
let onFenced = () => {};
function save() {
  if (pg) { want++; flush().catch(() => {}); return; }
  const tmp = file + '.tmp', body = JSON.stringify(db, null, 1);
  fs.writeFileSync(tmp, body);
  // Phần mềm diệt virus đôi khi giữ file trong chốc lát.
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, body); }
}
// Chờ tới khi mọi thay đổi tính đến lúc gọi đã nằm trong Postgres. Ghi lỗi thì báo lỗi và tự ghi lại sau 1 giây.
async function flush() {
  const goal = want;
  while (saved < goal) {
    if (!running) running = Promise.resolve().then(async () => {
      const v = want, b = backups;
      await pg.write(db, b);
      saved = v; backups = backups.slice(b.length);
    }).finally(() => { running = null; });
    try { await running; } catch (e) {
      if (e.fenced) onFenced();
      else if (!retry) { console.error('Chưa ghi được vào Postgres, sẽ thử lại:', e.message); retry = setTimeout(() => { retry = null; flush().catch(() => {}); }, 1000); }
      throw e;
    }
  }
}

// Railway có thể khởi động ứng dụng trước khi Postgres sẵn sàng nên chờ tối đa khoảng một phút.
async function init(fenced) {
  if (!pg) return takeImage();
  onFenced = fenced;
  for (let i = 1; ; i++) {
    try {
      const d = await pg.load();
      if (d) { pg.loaded(d); db = ready(d); }
      break;
    } catch (e) {
      if (i >= 20) throw e;
      console.error('Đang chờ Postgres:', e.message || e.code); await new Promise(r => setTimeout(r, 3000));
    }
  }
  setInterval(() => pg.check().catch(e => { if (e.fenced) fenced(); }), 5000).unref();
}
async function close() { if (pg) { await flush().catch(() => {}); await pg.close().catch(() => {}); } }

function backup() {
  if (!db.people.length) return;
  if (pg) { backups = [...backups, JSON.stringify(db)]; return; } // ghi cùng lần lưu kế tiếp
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(dir, `saoluu-${stamp}.json`), JSON.stringify(db));
}

// ---------- ảnh nền sơ đồ, bản sao lưu ----------
const isImage = f => /^nen-\d+\.jpg$/.test(f || '');
const saveImage = async (name, buf) => (pg ? pg.saveImage(name, buf) : fs.writeFileSync(path.join(dir, name), buf));
async function readImage(name) {
  if (!isImage(name)) return null;
  if (pg) return pg.readImage(name);
  const f = path.join(dir, name);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}
const imageName = l => { const f = l && l.bg && (l.bg.file || l.bg.f); return isImage(f) ? f : ''; };
// Bản sao lưu kèm ảnh nền: một file là đủ để chuyển giữa Railway và laptop.
async function exportAll() {
  const name = imageName(db.layout), img = name && await readImage(name);
  const h = db.settings.hall && db.settings.hall.f, hall = h && await readImage(h);
  return JSON.stringify({ ...db, ...(img && { anhNen: { name, data: img.toString('base64') } }), ...(hall && { anhPhong: { name: h, data: hall.toString('base64') } }) });
}
async function takeImage() {
  const L = [db.anhNen, db.anhPhong].filter(Boolean); if (!L.length) return;
  delete db.anhNen; delete db.anhPhong;
  for (const i of L) if (isImage(i.name)) await saveImage(i.name, Buffer.from(String(i.data), 'base64'));
  save();
}
async function restore(d) {
  const s = v => typeof v === 'string';
  const good = d && d.settings && s(d.settings.company) && s(d.settings.title) && d.layout && Array.isArray(d.layout.items) && Array.isArray(d.people) && d.people.length
    && d.people.every(p => p && s(p.name) && p.name && /^\d{12}$/.test(p.token) && (s(p.email) && p.email || p.code) && (p.at == null || Number.isFinite(p.at)));
  if (!good) return { error: 'File này không phải bản sao lưu của hệ thống.' };
  ready(d);
  if (new Set(d.people.map(p => p.email)).size !== d.people.length || new Set(d.people.map(p => p.token)).size !== d.people.length) return { error: 'Bản sao lưu có email hoặc mã QR bị trùng nên không khôi phục.' };
  const L = [d.anhNen, d.anhPhong].filter(Boolean); delete d.anhNen; delete d.anhPhong;
  for (const i of L) if (isImage(i.name)) await saveImage(i.name, Buffer.from(String(i.data), 'base64'));
  backup();
  d.settings.host = db.settings.host; d.settings.port = db.settings.port; d.settings.adminCode = db.settings.adminCode;
  // Tài khoản và nhật ký đang dùng được giữ, không bị bản sao lưu cũ ghi đè.
  if ((db.settings.users || []).length) { d.settings.users = db.settings.users; if (db.settings.defPw) d.settings.defPw = db.settings.defPw; else delete d.settings.defPw; }
  if (db.settings.acts) d.settings.acts = db.settings.acts;
  d.rev = Math.max(d.rev, db.rev) + 1;
  db = d; save();
  return { ok: true, people: d.people.length, present: d.people.filter(p => p.at).length };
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

// Đuôi email công ty: theo mục Thông tin hội nghị; để trống thì lấy đuôi chiếm đa số trong danh sách.
let tail = { of: null, v: '' };
function mailTail() {
  if (db.settings.mail) return db.settings.mail;
  if (tail.of !== db.people) {
    const n = {}; for (const p of db.people) { const d = p.noEmail ? '' : p.email.split('@')[1]; if (d) n[d] = (n[d] || 0) + 1; }
    const [d, c] = Object.entries(n).sort((a, b) => b[1] - a[1])[0] || ['', 0]; tail = { of: db.people, v: c > db.people.length * .5 ? d : '' };
  }
  return tail.v;
}
// Chỉ gõ phần trước @ thì tự thêm đuôi công ty.
const fullMail = v => { const e = String(v || '').trim().toLowerCase(), d = mailTail(); return e && !e.includes('@') && d ? `${e}@${d}` : e; };

module.exports = { mailTail, fullMail, newCode, clear, saveLayout, get db() { return db; }, usesPg: !!pg, init, flush, close, save, backup, restore, exportAll, saveImage, readImage, importData, setSeat };
