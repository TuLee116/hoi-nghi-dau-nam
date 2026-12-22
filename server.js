const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { exec } = require('child_process');
const QRCode = require('qrcode');
const xl = require('./lib/excel'), store = require('./lib/store');

const PORT = Number(process.env.PORT) || store.db.settings.port;
const PUB = path.join(__dirname, 'public');
const PAGES = { '/': 'quan-tri.html', '/man-hinh': 'man-hinh.html', '/quet': 'quet.html', '/the': 'the.html', '/thiet-ke': 'thiet-ke.html' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2' };
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const ips = () => Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address);
const host = () => store.db.settings.host || ips()[0] || 'localhost';
const urlOf = p => `http://${host()}:${PORT}/c/${p.token}`;

// ---------- quyền ----------
const sessions = new Set(), fails = new Map();
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
const isAdmin = req => isLocal(req) || sessions.has((/(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1]);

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

  // ----- công khai trong mạng nội bộ -----
  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 1500\n\n');
    send(res, 'state', screenState());
    clients.add(res); req.on('close', () => clients.delete(res));
    return;
  }
  const m = /^\/api\/c\/(\d{12})(\/checkin)?$/.exec(p);
  if (m) {
    const who = db.people.find(x => x.token === m[1]);
    if (!who) return json(res, 404, { error: 'Mã QR không có trong danh sách. Vui lòng liên hệ bàn lễ tân.' });
    const r = m[2] && post ? checkin(who, 'Tự quét') : {};
    return json(res, r.error ? 409 : 200, { ...r, person: card(who), company: db.settings.company, title: db.settings.title, open: db.settings.open, layout: db.layout });
  }
  if (p === '/api/login' && post) {
    const ip = req.socket.remoteAddress, f = fails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return json(res, 429, { error: 'Nhập sai nhiều lần. Thử lại sau 1 phút.' });
    if (String((await jbody(req)).pin) !== db.settings.pin) {
      f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 60000; }
      fails.set(ip, f);
      return json(res, 401, { error: 'Mã PIN không đúng.' });
    }
    fails.delete(ip);
    const sid = crypto.randomBytes(24).toString('hex'); sessions.add(sid);
    res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`);
    return json(res, 200, { ok: true });
  }

  // ----- từ đây cần quyền quản trị -----
  if (!isAdmin(req)) return json(res, 401, { error: 'Cần nhập mã PIN.', login: true });

  if (p === '/api/admin') return json(res, 200, { rev: db.rev, layout: db.layout, settings: db.settings, host: host(), ips: ips(), port: PORT,
    seats: db.layout.items.filter(i => i.seat).length, people: db.people.map((x, id) => ({ id, ...x })) });
  if (p === '/api/mau.xlsx') return download(res, 'Mau_DanhSach_SoDo.xlsx', await xl.sampleWorkbook());
  if (p === '/api/baocao.xlsx') return download(res, 'BaoCao_DiemDanh.xlsx', await xl.reportWorkbook(db.people, db.settings.title));
  if (p === '/api/qr.svg') {
    const who = db.people[Number(url.searchParams.get('id'))];
    if (!who) return json(res, 404, { error: 'Không tìm thấy.' });
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(await QRCode.toString(urlOf(who), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
  }
  if (p === '/api/nen' && !post) {
    const f = url.searchParams.get('f') || '', full = path.join(store.dir, f);
    if (!/^nen-\d+\.jpg$/.test(f) || !fs.existsSync(full)) return json(res, 404, { error: 'Không tìm thấy ảnh nền.' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    return res.end(fs.readFileSync(full));
  }
  if (!post) return json(res, 404, { error: 'Không tìm thấy.' });

  if (p === '/api/scan') {
    // Lấy 12 chữ số cuối: dùng được kể cả khi địa chỉ máy chủ trong mã QR đã cũ.
    const t = (/(\d{12})\D*$/.exec(String((await jbody(req)).text || '')) || [])[1];
    const who = t && db.people.find(x => x.token === t);
    if (!who) return json(res, 404, { error: 'Mã QR không có trong danh sách.' });
    const r = checkin(who, 'Lễ tân quét');
    return json(res, r.error ? 409 : 200, { ...r, person: card(who) });
  }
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
    db.settings.sample = db.settings.sample && db.people.some(x => x.code === 'MAU001'); store.save(); refresh();
    return json(res, 200, { ok: true, rev: db.rev });
  }
  const b = await jbody(req), who = db.people[b.id];
  if (p === '/api/person') {
    // Kiểm tra cả mã NV vì danh sách có thể vừa được nạp lại ở máy khác.
    if (!who || who.code !== b.code) return json(res, 409, { error: 'Danh sách vừa thay đổi. Hãy tải lại trang.' });
    let r = {};
    if (b.action === 'in') r = checkin(who, 'Lễ tân nhập tay');
    else if (b.action === 'out') { who.at = null; who.via = null; store.save(); }
    else if (b.action === 'seat') r = store.setSeat(who, String(b.seat || '').trim());
    if (r.error) return json(res, 409, r);
    if (b.action !== 'in') refresh();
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
    store.save(); refresh();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/qr-png') {
    const dir = path.join(__dirname, 'ANH QR');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.png')) fs.unlinkSync(path.join(dir, f));
    const safe = s => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
    for (const x of db.people) await QRCode.toFile(path.join(dir, safe(`${x.seat || 'CHUA XEP'} - ${x.code} - ${x.name}`) + '.png'), urlOf(x), { width: 600, margin: 3 });
    return json(res, 200, { count: db.people.length, dir });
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
  if (!store.db.layout) store.importData(await xl.readWorkbook(await xl.sampleWorkbook()));
  store.save();
  server.listen(PORT, '0.0.0.0', () => {
    const L = `http://${host()}:${PORT}`;
    console.log(`\n  HỆ THỐNG ĐIỂM DANH ĐANG CHẠY - không đóng cửa sổ này\n\n  Trên máy này : http://localhost:${PORT}\n  Máy khác     : ${L}\n  Màn chiếu    : ${L}/man-hinh\n  Mã PIN       : ${store.db.settings.pin}\n`);
    if (!process.env.NO_OPEN && process.platform === 'win32') exec(`start "" http://localhost:${PORT}`);
  });
})();
