// Dữ liệu nằm trong data/data.json, ghi ngay sau mỗi lần điểm danh.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { canon } = require('./excel');

const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const file = path.join(dir, 'data.json');
fs.mkdirSync(dir, { recursive: true });

let db = {
  settings: { company: 'TÊN ĐƠN VỊ', title: 'HỘI NGHỊ CÁN BỘ NHÂN VIÊN', host: '', port: 8686, open: false, sample: true,
    pin: String(crypto.randomInt(100000, 1000000)) },
  layout: null, people: [],
};
if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8'));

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
  const old = new Map(db.people.map(p => [p.code.toUpperCase(), p]));
  const used = new Set(db.people.map(p => p.token));
  const seats = layout.items.filter(i => i.seat).map(i => i.seat);
  const next = people.map(p => {
    const o = old.get(p.code.toUpperCase());
    return { ...p, token: o ? o.token : newToken(used), at: o ? o.at : null, via: o ? o.via : null };
  });
  const taken = new Set(next.map(p => p.seat).filter(Boolean));
  let auto = 0;
  // Ưu tiên giữ ghế cũ của người chưa ghi ghế, sau đó mới xếp ghế trống.
  for (const p of next) {
    const o = old.get(p.code.toUpperCase());
    const keep = !p.seat && o && o.seat && seats.find(s => canon(s) === canon(o.seat));
    if (keep && !taken.has(keep)) { p.seat = keep; taken.add(keep); }
  }
  const free = seats.filter(s => !taken.has(s));
  for (const p of next) if (!p.seat && free.length) { p.seat = free.shift(); auto++; }
  db.people = next;
  db.layout = layout;
  save();
  return { people: next.length, seats: seats.length, auto, unseated: next.filter(p => !p.seat).length };
}

function setSeat(p, raw) {
  if (!raw) { p.seat = ''; save(); return {}; }
  const it = db.layout.items.find(i => i.seat && canon(i.seat) === canon(raw));
  if (!it) return { error: `Ghế ${raw} không có trong sơ đồ.` };
  const other = db.people.find(x => x !== p && x.seat === it.seat);
  if (other) other.seat = p.seat;
  p.seat = it.seat;
  save();
  return { swapped: other ? other.name : null };
}

module.exports = { get db() { return db; }, save, backup, importData, setSeat };
