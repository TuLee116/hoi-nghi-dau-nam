const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { exec } = require('child_process');
const QRCode = require('qrcode'), JSZip = require('jszip');
const xl = require('./lib/excel'), store = require('./lib/store');

const PORT = Number(process.env.PORT) || store.db.settings.port;
const PUB = path.join(__dirname, 'public');
const PAGES = { '/': 'quan-tri.html', '/man-hinh': 'man-hinh.html', '/quet': 'quet.html', '/the': 'the.html', '/thiet-ke': 'thiet-ke.html' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2' };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const ips = () => Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address);
const host = () => store.db.settings.host || ips()[0] || 'localhost';
// Có tên miền công khai (Railway) thì mã QR dùng tên miền đó và không máy nào được miễn đăng nhập.
const ONLINE = process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN && 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN) || '';
const HOSTED = !!(ONLINE || process.env.RAILWAY_ENVIRONMENT_NAME);
const base = () => (ONLINE ? ONLINE.replace(/\/+$/, '') : `http://${host()}:${PORT}`);
const urlOf = p => `${base()}/c/${p.token}`;
// Link mở sẵn cho lễ tân: mã nằm sau dấu # nên không bị ghi vào nhật ký máy chủ.
const staffLink = ten => `${base()}/quet#ma=${store.db.settings.staffCode}${ten.trim() ? '&ten=' + encodeURIComponent(ten.trim().slice(0, 60)) : ''}`;
const adminCode = () => process.env.ADMIN_PASSWORD || store.db.settings.adminCode;

// ---------- quyền ----------
// Hai quyền: "admin" toàn quyền; "staff" là người được phân công, chỉ quét mã và xem sơ đồ.
// Phiên đăng nhập ký bằng khóa có kèm mã đăng nhập: đổi mã thì phiên cũ hết hiệu lực.
const sign = (role, txt) => crypto.createHmac('sha256', store.db.settings.secret + (role === 'admin' ? adminCode() : store.db.settings.staffCode)).update(role + '.' + txt).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const isLocal = req => !HOSTED && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
function userOf(req) {
  if (isLocal(req)) return { role: 'admin', name: 'Quản trị' };
  const m = /(?:^|;\s*)sid=(admin|staff)\.(([\w-]*)\.(\d+))\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m || Number(m[4]) < Date.now() || !same(sign(m[1], m[2]), m[5])) return null;
  return { role: m[1], name: Buffer.from(m[3], 'base64url').toString() };
}

// ---------- realtime ----------
const clients = new Set();
const send = (res, ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
const cast = (ev, data) => { for (const c of clients) send(c, ev, data); };
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 15000).unref();

// Dữ liệu cho màn chiếu: tuyệt đối không kèm mã QR.
function screenState() {
  const { settings: s, layout, people } = store.db;
  const { bg, ...map } = layout;
  return { company: s.company, title: s.title, open: s.open, layout: map,
    people: people.map((p, id) => ({ id, name: p.name, dept: p.dept, seat: p.seat, at: p.at })) };
}
const refresh = () => cast('state', screenState());

function checkin(p, via) {
  if (p.at) return { ok: true, again: true };
  if (!store.db.settings.open) return { error: 'Chưa mở điểm danh. Vui lòng chờ Ban tổ chức.', closed: true };
  p.at = Date.now(); p.via = via;
  store.save();
  cast('checkin', { id: store.db.people.indexOf(p), at: p.at });
  return { ok: true };
}
async function qrSvg(res, p) {
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
  res.end(await QRCode.toString(urlOf(p), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
}
// full: dành cho người đã đăng nhập; trang công khai của CBNV không kèm email.
const full = p => ({ ...card(p), id: store.db.people.indexOf(p), email: p.email });
const card = p => ({ code: p.code, name: p.name, dept: p.dept, role: p.role, seat: p.seat, at: p.at });

// ---------- http ----------
const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
const download = (res, name, buf) => { res.writeHead(200, { 'Content-Type': XLSX, 'Content-Disposition': `attachment; filename="${name}"` }); res.end(buf); };
function body(req, max = 15e6) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { no(Object.assign(new Error('File quá lớn.'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no);
  });
}
const jbody = async req => { try { return JSON.parse((await body(req, 1e5)).toString() || '{}'); } catch { return {}; } };

async function api(req, res, url) {
  const p = url.pathname, db = store.db, post = req.method === 'POST';
  if (post && req.headers['x-app'] !== '1') return json(res, 403, { error: 'Yêu cầu không hợp lệ.' });

  const me = userOf(req);
  // ----- không cần đăng nhập: CBNV mở mã QR của chính mình -----
  const m = /^\/api\/c\/(\d{12})(\/qr\.svg)?$/.exec(p);
  if (m) {
    const who = db.people.find(x => x.token === m[1]);
    if (!who) return json(res, 404, { error: 'Mã QR không có trong danh sách. Vui lòng liên hệ bàn lễ tân.' });
    if (m[2]) return qrSvg(res, who);
    const { bg, ...map } = db.layout;
    return json(res, 200, { person: card(who), company: db.settings.company, title: db.settings.title, layout: map, staff: !!me });
  }
  if (p === '/api/login' && post) {
    const b = await jbody(req), code = String(b.code || '').trim(), name = String(b.name || '').trim().slice(0, 60);
    const role = same(code, adminCode()) ? 'admin' : same(code.toUpperCase(), db.settings.staffCode) ? 'staff' : '';
    if (!role) { await new Promise(r => setTimeout(r, 700)); return json(res, 401, { error: 'Mã đăng nhập không đúng.' }); }
    const txt = `${Buffer.from(name || (role === 'admin' ? 'Quản trị' : 'Lễ tân')).toString('base64url')}.${Date.now() + 7 * 864e5}`;
    res.setHeader('Set-Cookie', `sid=${role}.${txt}.${sign(role, txt)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${ONLINE.startsWith('https') ? '; Secure' : ''}`);
    return json(res, 200, { ok: true, role });
  }

  // ----- từ đây phải đăng nhập -----
  if (!me) return json(res, 401, { error: 'Cần đăng nhập.', login: true });

  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 1500\n\n');
    send(res, 'state', screenState());
    clients.add(res); req.on('close', () => clients.delete(res));
    return;
  }
  if (p === '/api/staff') return json(res, 200, { me, open: db.settings.open, people: db.people.map(full) });
  if (p === '/api/scan' && post) {
    // Lấy 12 chữ số cuối: dùng được kể cả khi địa chỉ máy chủ trong mã QR đã cũ.
    const t = (/(\d{12})\D*$/.exec(String((await jbody(req)).text || '')) || [])[1];
    const who = t && db.people.find(x => x.token === t);
    if (!who) return json(res, 404, { error: 'Mã QR không có trong danh sách.' });
    const r = checkin(who, me.name);
    return json(res, r.error ? 409 : 200, { ...r, person: full(who) });
  }
  if (p === '/api/manual' && post) {
    const b = await jbody(req), who = db.people[b.id];
    if (!who || who.email !== b.email) return json(res, 409, { error: 'Danh sách vừa thay đổi. Hãy tải lại trang.' });
    const r = checkin(who, me.name + ' (nhập tay)');
    return json(res, r.error ? 409 : 200, { ...r, person: full(who) });
  }
  // Lễ tân báo thông tin vừa quét không đúng người. Có "at" thì hủy đúng lượt vừa ghi nhận đó;
  // người đã điểm danh từ trước thì chỉ ghi nhật ký, không hủy.
  if (p === '/api/wrong' && post) {
    const b = await jbody(req), who = db.people[b.id];
    if (!who || who.email !== b.email) return json(res, 409, { error: 'Danh sách vừa thay đổi. Hãy tải lại trang.' });
    const undone = !!b.at && who.at === b.at && [me.name, me.name + ' (nhập tay)'].includes(who.via);
    if (undone) { who.at = null; who.via = null; }
    db.log.push({ t: Date.now(), who: me.name, email: who.email, name: who.name, undone });
    store.save(); if (undone) refresh();
    return json(res, 200, { ok: true, undone });
  }

  // ----- từ đây chỉ dành cho quản trị -----
  if (me.role !== 'admin') return json(res, 403, { error: 'Trang này cần mã quản trị.', login: true });

  if (p === '/api/admin') return json(res, 200, { rev: db.rev, layout: db.layout, host: host(), ips: ips(), port: PORT, base: base(), link: staffLink(''), online: HOSTED,
    volatile: HOSTED && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.DATA_DIR,
    settings: { ...db.settings, secret: undefined, adminCode: HOSTED ? undefined : adminCode() },
    seats: db.layout.items.filter(i => i.seat).length, people: db.people.map((x, id) => ({ id, ...x })) });
  if (p === '/api/saoluu.json') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="data.json"' }); return res.end(JSON.stringify(db)); }
  if (p === '/api/qr.zip') {
    const z = new JSZip(), safe = s => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
    for (const x of db.people) z.file(safe(`${x.seat || 'CHUA XEP'} - ${x.name} - ${x.email}`) + '.png', await QRCode.toBuffer(urlOf(x), { width: 600, margin: 3 }));
    const buf = await z.generateAsync({ type: 'nodebuffer' });
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="Anh_QR.zip"' });
    return res.end(buf);
  }
  if (p === '/api/mau.xlsx') return download(res, 'Mau_DanhSach_SoDo.xlsx', await xl.sampleWorkbook());
  if (p === '/api/baocao.xlsx') return download(res, 'BaoCao_DiemDanh.xlsx', await xl.reportWorkbook(db.people, db.settings.title, db.log));
  if (p === '/api/link.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(await QRCode.toString(staffLink(url.searchParams.get('ten') || ''), { type: 'svg', margin: 1 }));
  }
  if (p === '/api/qr.svg') {
    const who = db.people[Number(url.searchParams.get('id'))];
    if (!who) return json(res, 404, { error: 'Không tìm thấy.' });
    return qrSvg(res, who);
  }
  if (p === '/api/nen' && !post) {
    const f = url.searchParams.get('f') || '', full = path.join(store.dir, f);
    if (!/^nen-\d+\.jpg$/.test(f) || !fs.existsSync(full)) return json(res, 404, { error: 'Không tìm thấy ảnh nền.' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    return res.end(fs.readFileSync(full));
  }
  if (!post) return json(res, 404, { error: 'Không tìm thấy.' });

  if (p === '/api/import') {
    const data = await xl.readWorkbook(await body(req), url.searchParams.get('keep') ? db.layout : null);
    if (data.errors.length) return json(res, 400, { errors: data.errors });
    const r = store.importData(data);
    db.settings.sample = false; store.save(); refresh();
    return json(res, 200, r);
  }
  if (p === '/api/nen') {
    const img = await body(req);
    if (img[0] !== 0xff || img[1] !== 0xd8) return json(res, 400, { error: 'Ảnh nền không hợp lệ.' });
    const f = `nen-${Date.now()}.jpg`;
    fs.writeFileSync(path.join(store.dir, f), img);
    return json(res, 200, { file: f });
  }
  if (p === '/api/layout') {
    let b; try { b = JSON.parse((await body(req, 5e6)).toString()); } catch (e) { if (e.status) throw e; b = {}; }
    const r = xl.cleanLayout(b || {});
    if (r.errors.length) return json(res, 400, { errors: r.errors });
    // Không ghi đè khi máy khác vừa đổi chỗ hoặc nạp danh sách.
    if (b.rev !== db.rev) return json(res, 409, { stale: true, error: 'Sơ đồ hoặc chỗ ngồi vừa được thay đổi ở nơi khác nên chưa lưu được. Tải lại trang để lấy bản mới nhất rồi chỉnh tiếp.' });
    store.saveLayout(r.layout, b.seats && typeof b.seats === 'object' ? b.seats : {});
    db.settings.sample = db.settings.sample && db.people.some(x => x.email === 'mau001@example.com'); store.save(); refresh();
    return json(res, 200, { ok: true, rev: db.rev });
  }
  const b = await jbody(req), who = db.people[b.id];
  if (p === '/api/person') {
    // Kiểm tra cả mã NV vì danh sách có thể vừa được nạp lại ở máy khác.
    if (!who || who.email !== b.email) return json(res, 409, { error: 'Danh sách vừa thay đổi. Hãy tải lại trang.' });
    let r = {};
    if (b.action === 'out') { who.at = null; who.via = null; store.save(); }
    else if (b.action === 'seat') r = store.setSeat(who, String(b.seat || '').trim());
    if (r.error) return json(res, 409, r);
    refresh();
    return json(res, 200, { ...r, person: card(who) });
  }
  if (p === '/api/settings') {
    const s = db.settings;
    for (const k of ['company', 'title']) if (typeof b[k] === 'string' && b[k].trim()) s[k] = b[k].trim().slice(0, 120);
    if (typeof b.host === 'string' && /^[\w.-]*$/.test(b.host)) s.host = b.host;
    if (typeof b.open === 'boolean') s.open = b.open;
    store.save(); refresh();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/reset') {
    store.backup();
    db.people.forEach(x => { x.at = null; x.via = null; });
    db.log = [];
    store.save(); refresh();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/new-staff-code') {
    db.settings.staffCode = store.newCode(8); store.save();
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Không tìm thấy.' });
}

function page(req, res, p) {
  const name = PAGES[p] || (/^\/c\/\d+$/.test(p) ? 'c.html' : p.slice(1));
  const f = path.normalize(path.join(PUB, name));
  if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Không tìm thấy trang.'); }
  const ext = path.extname(f);
  res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.woff2' ? 'max-age=86400' : 'no-cache' });
  fs.createReadStream(f).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  try {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) await api(req, res, url); else page(req, res, p);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Lỗi hệ thống. Xem cửa sổ máy chủ.' }); else res.end();
  }
});
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `\n  Cổng ${PORT} đang được dùng. Có thể hệ thống đã chạy sẵn: mở http://localhost:${PORT}\n` : e);
  process.exit(1);
});

(async () => {
  if (HOSTED && String(process.env.ADMIN_PASSWORD || '').length < 10) {
    console.error('\n  Chưa đặt biến ADMIN_PASSWORD (tối thiểu 10 ký tự) nên hệ thống không khởi động.\n');
    process.exit(1);
  }
  if (!store.db.layout) store.importData(await xl.readWorkbook(await xl.sampleWorkbook()));
  store.save();
  server.listen(PORT, '0.0.0.0', () => {
    if (HOSTED) return console.log(`Hệ thống đang chạy tại ${base()}`);
    const L = base();
    console.log(`\n  HỆ THỐNG ĐIỂM DANH ĐANG CHẠY - không đóng cửa sổ này\n\n  Trên máy này : http://localhost:${PORT}\n  Máy khác     : ${L}\n  Màn chiếu    : ${L}/man-hinh\n  Mã quản trị  : ${adminCode()}\n  Mã người quét: ${store.db.settings.staffCode}\n`);
    if (!process.env.NO_OPEN && process.platform === 'win32') exec(`start "" http://localhost:${PORT}`);
  });
})();
