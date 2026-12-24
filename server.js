const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), zlib = require('zlib');
const { exec } = require('child_process');
const QRCode = require('qrcode'), JSZip = require('jszip');
const xl = require('./lib/excel'), store = require('./lib/store'), acc = require('./lib/accounts');

const PORT = Number(process.env.PORT) || store.db.settings.port;
const PUB = path.join(__dirname, 'public');
const PAGES = { '/': 'quan-tri.html', '/man-hinh': 'man-hinh.html', '/quet': 'quet.html', '/the': 'the.html', '/ma-qr': 'ma-qr.html', '/thiet-ke': 'thiet-ke.html' };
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
// "admin" toàn quyền; "staff" vào bằng link lễ tân, chỉ quét mã và xem sơ đồ; "user" là tài khoản riêng,
// chỉ làm được phần việc được giao.
// Phiên đăng nhập ký bằng khóa có kèm mã đăng nhập: đổi mã thì phiên cũ hết hiệu lực.
const sign = (role, txt, u) => crypto.createHmac('sha256', store.db.settings.secret + (role === 'user' ? u.email + u.hash : role === 'admin' ? adminCode() : store.db.settings.staffCode)).update(role + '.' + txt).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const isLocal = req => !HOSTED && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
  && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
function userOf(req) {
  if (isLocal(req)) return { role: 'admin', name: 'Quản trị', jobs: [], local: true };
  const m = /(?:^|;\s*)sid=(admin|staff|user)\.(([\w-]*)\.(\d+))\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m || Number(m[4]) < Date.now()) return null;
  const name = Buffer.from(m[3], 'base64url').toString(), u = m[1] === 'user' ? acc.find(name) : null;
  if (m[1] === 'user' && (!u || u.locked) || !same(sign(m[1], m[2], u), m[5])) return null;
  if (u) return { role: u.jobs.includes('quantri') ? 'admin' : 'user', name: u.name, email: u.email, jobs: u.jobs, note: u.note, must: u.must };
  return { role: m[1], name, jobs: m[1] === 'staff' ? ['quet'] : [] };
}
const can = (me, ...jobs) => !!me && (me.role === 'admin' || jobs.some(j => me.jobs.includes(j)));
function openSession(res, role, who, u) {
  const txt = `${Buffer.from(who).toString('base64url')}.${Date.now() + 7 * 864e5}`;
  res.setHeader('Set-Cookie', `sid=${role}.${txt}.${sign(role, txt, u)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${ONLINE.startsWith('https') ? '; Secure' : ''}`);
}
// Sai mật khẩu 8 lần thì tài khoản đó phải chờ, tối đa 10 phút.
const wrong = new Map();
setInterval(() => wrong.clear(), 10 * 60000).unref();

// ---------- CBNV tự điểm danh ----------
// Mã trên màn hình ở sảnh đổi mỗi 10 giây; mã vừa đổi vẫn được nhận thêm 20 giây cho máy mạng chậm.
// Quét kịp thì điện thoại nhận một vé 5 phút, từ đó mã trên màn hình có đổi cũng không ảnh hưởng.
const TICK = 10000, GRACE = 2, TICKET = 5 * 60000;
const mac = (txt, n) => crypto.createHmac('sha256', store.db.settings.secret).update(txt).digest('hex').slice(0, n);
const liveCode = (back = 0) => mac('ma.' + (Math.floor(Date.now() / TICK) - back), 12);
const validCode = c => { for (let i = 0; i <= GRACE; i++) if (same(c, liveCode(i))) return true; return false; };
const cookie = (req, k) => (new RegExp('(?:^|;\\s*)' + k + '=([\\w.-]+)').exec(req.headers.cookie || '') || [])[1] || '';
const setCookie = (k, v, age) => `${k}=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${ONLINE.startsWith('https') ? '; Secure' : ''}`;
function deviceOf(req) { const [id, sig] = cookie(req, 'dv').split('.'); return id && sig && same(sig, mac('dv.' + id, 24)) ? id : ''; }
function ticketLeft(req, dev) { const [t, sig] = cookie(req, 've').split('.'); return dev && sig && same(sig, mac(`ve.${dev}.${t}`, 24)) ? Math.max(0, Number(t) - Date.now()) : 0; }
function openSelf(req, res, code) {
  if (!validCode(code)) return;
  const id = deviceOf(req) || crypto.randomBytes(9).toString('hex'), t = Date.now() + TICKET;
  res.setHeader('Set-Cookie', [setCookie('dv', `${id}.${mac('dv.' + id, 24)}`, 30 * 86400), setCookie('ve', `${t}.${mac(`ve.${id}.${t}`, 24)}`, TICKET / 1000)]);
}
// Mỗi điện thoại chỉ được dò sai một số lần, để không ai dùng trang này lục danh sách.
const tries = new Map();
setInterval(() => tries.clear(), 10 * 60000).unref();
// Gõ thiếu phần sau @ vẫn nhận nếu chỉ có đúng một người khớp.
function byEmail(raw) {
  const e = String(raw || '').trim().toLowerCase().slice(0, 200), L = store.db.people;
  if (!e) return null;
  const whole = store.fullMail(e), hit = L.find(x => x.email === e || x.email === whole);
  if (hit || e.includes('@')) return hit || null;
  const part = L.filter(x => x.email.split('@')[0] === e);
  return part.length === 1 ? part[0] : null;
}
// Điện thoại chỉ cho lấy vị trí qua HTTPS, nên bản chạy trong mạng nội bộ luôn bỏ qua GPS.
const HTTPS = ONLINE.startsWith('https');
const gpsOn = () => HTTPS && !!(store.db.settings.gps && store.db.settings.gps.on);
function outside(pos) {
  if (!gpsOn()) return '';
  const g = store.db.settings.gps, { lat, lng, acc } = pos || {};
  if (![lat, lng, acc].every(Number.isFinite)) return 'Chưa lấy được vị trí. Hãy cho phép trang dùng vị trí rồi thử lại, hoặc đến bàn lễ tân.';
  const R = Math.PI / 180, h = Math.sin((lat - g.lat) * R / 2) ** 2 + Math.cos(lat * R) * Math.cos(g.lat * R) * Math.sin((lng - g.lng) * R / 2) ** 2;
  // Bù sai số máy tự báo, tối đa 150 m, để người ngồi trong nhà không bị chặn oan.
  const d = 12742000 * Math.asin(Math.sqrt(Math.min(1, h))) - Math.min(Math.max(acc, 0), 150);
  return d <= g.r ? '' : 'Vị trí điện thoại đang ở ngoài khu vực hội nghị. Nếu đã có mặt, hãy thử lại hoặc đến bàn lễ tân.';
}
const plan = () => { const { bg, ...map } = store.db.layout; return map; };

async function selfApi(req, res, p, post) {
  const db = store.db, s = db.settings, dev = deviceOf(req), left = ticketLeft(req, dev);
  const mine = () => dev && db.people.find(x => x.at && x.dev === dev);
  const done = x => ({ state: 'done', company: s.company, title: s.title, person: card(x), layout: plan() });
  if (mine()) return json(res, 200, done(mine()));
  if (p === '/api/d' && !post) return json(res, 200, { state: !s.open ? 'closed' : left ? 'ready' : 'expired', left, gps: gpsOn(), mail: store.mailTail(), company: s.company, title: s.title });
  if (!post) return json(res, 404, { error: 'Không tìm thấy.' });
  if (!s.open) return json(res, 409, { state: 'closed' });
  if (!left) return json(res, 410, { state: 'expired' });
  const b = await jbody(req);
  if ((tries.get(dev) || 0) >= 10) return json(res, 429, { error: 'Đã thử quá nhiều lần. Vui lòng đến bàn lễ tân.' });
  const far = outside(b.pos);
  if (far) return json(res, 403, { error: far, gps: true });
  const who = byEmail(b.email);
  if (!who) { tries.set(dev, (tries.get(dev) || 0) + 1); return json(res, 404, { error: 'Email này không có trong danh sách. Kiểm tra lại, hoặc đến bàn lễ tân.' }); }
  if (who.at) return json(res, 409, { error: `${who.name} đã được điểm danh lúc ${new Date(who.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' })}${who.seat ? ', ghế ' + who.seat : ''}. Nếu không phải do bạn thực hiện, hãy đến bàn lễ tân.` });
  if (p === '/api/d/tim') { tries.set(dev, (tries.get(dev) || 0) + .5); return json(res, 200, { name: who.name, dept: who.dept, role: who.role }); }
  if (p !== '/api/d/xac-nhan') return json(res, 404, { error: 'Không tìm thấy.' });
  if (mine()) return json(res, 200, done(mine())); // bấm hai lần
  const r = checkin(who, 'Tự điểm danh', dev);
  return r.error ? json(res, 409, r) : json(res, 200, done(who));
}

// ---------- realtime ----------
const clients = new Set();
const send = (res, ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
const cast = (ev, data) => { for (const c of clients) send(c, ev, data); };
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 15000).unref();

// Dữ liệu cho màn chiếu: tuyệt đối không kèm mã QR.
// Ảnh hội trường thật làm nền màn chiếu; dim là độ phủ tối (phần trăm).
const hallOf = () => { const h = store.db.settings.hall; return h && h.f ? { v: h.f.replace(/\D/g, ''), dim: h.dim } : null; };
function screenState() {
  const { settings: s, layout, people } = store.db;
  const { bg, ...map } = layout;
  return { company: s.company, title: s.title, open: s.open, layout: map, hall: hallOf(),
    people: people.map((p, id) => ({ id, name: p.name, dept: p.dept, seat: p.seat, at: p.at })) };
}
const refresh = () => cast('state', screenState());

function checkin(p, via, dev) {
  if (p.at) return { ok: true, again: true };
  if (!store.db.settings.open) return { error: 'Chưa mở điểm danh. Vui lòng chờ Ban tổ chức.', closed: true };
  p.at = Date.now(); p.via = via; if (dev) p.dev = dev;
  store.save();
  cast('checkin', { id: store.db.people.indexOf(p), at: p.at, self: !!p.dev });
  return { ok: true };
}
async function qrSvg(res, p) {
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
  res.end(await QRCode.toString(urlOf(p), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
}
// full: dành cho người đã đăng nhập; trang công khai của CBNV không kèm email.
const full = p => ({ ...card(p), id: store.db.people.indexOf(p), email: p.email, self: !!(p.at && p.dev) });
const card = p => ({ code: p.code, name: p.name, dept: p.dept, role: p.role, seat: p.seat, at: p.at });

// ---------- http ----------
// Nén dữ liệu lớn: sơ đồ hơn 1.000 ghế gửi tới từng điện thoại qua mạng 4G đông người.
const json = async (res, code, data) => {
  // Chỉ báo thành công khi dữ liệu đã được ghi chắc chắn.
  if (res.post && code < 400) try { await store.flush(); } catch { code = 503; data = { error: 'Chưa lưu được dữ liệu. Vui lòng chờ vài giây rồi thử lại.' }; }
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, txt = JSON.stringify(data);
  if (txt.length < 2000 || !res.gz) { res.writeHead(code, h); return res.end(txt); }
  zlib.gzip(txt, { level: 4 }, (e, z) => { res.writeHead(code, e ? h : { ...h, 'Content-Encoding': 'gzip' }); res.end(e ? txt : z); });
};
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
  const p = url.pathname, db = store.db, post = res.post = req.method === 'POST';
  if (post && req.headers['x-app'] !== '1') return json(res, 403, { error: 'Yêu cầu không hợp lệ.' });

  if (p === '/api/d' || p.startsWith('/api/d/')) return selfApi(req, res, p, post);
  const me = userOf(req);
  // ----- không cần đăng nhập: CBNV mở mã QR của chính mình -----
  const m = /^\/api\/c\/(\d{12})(\/qr\.svg)?$/.exec(p);
  if (m) {
    const who = db.people.find(x => x.token === m[1]);
    if (!who) return json(res, 404, { error: 'Mã QR không có trong danh sách. Vui lòng liên hệ bàn lễ tân.' });
    if (m[2]) return qrSvg(res, who);
    return json(res, 200, { person: card(who), company: db.settings.company, title: db.settings.title, layout: plan(), staff: can(me, 'quet', 'diemdanh') });
  }
  if (p === '/api/login' && post) {
    const b = await jbody(req);
    if (b.email) {
      const key = store.fullMail(String(b.email).slice(0, 120));
      if ((wrong.get(key) || 0) >= 8) return json(res, 429, { error: 'Sai mật khẩu quá nhiều lần. Vui lòng chờ 10 phút hoặc xin cấp lại mật khẩu.' });
      wrong.set(key, (wrong.get(key) || 0) + 1);
      const u = acc.find(key);
      if (!(await acc.check(u, b.password))) { await new Promise(r => setTimeout(r, 500)); return json(res, 401, { error: 'Email hoặc mật khẩu không đúng.' }); }
      wrong.delete(key);
      if (u.locked) return json(res, 403, { error: 'Tài khoản này đang bị khóa. Liên hệ người quản trị.' });
      u.last = Date.now(); store.save(); openSession(res, 'user', u.email, u);
      return json(res, 200, { ok: true, role: 'user' });
    }
    const code = String(b.code || '').trim(), name = String(b.name || '').trim().slice(0, 60);
    const role = same(code, adminCode()) ? 'admin' : same(code.toUpperCase(), db.settings.staffCode) ? 'staff' : '';
    if (!role) { await new Promise(r => setTimeout(r, 700)); return json(res, 401, { error: 'Mã đăng nhập không đúng.' }); }
    openSession(res, role, name || (role === 'admin' ? 'Quản trị' : 'Lễ tân'));
    return json(res, 200, { ok: true, role });
  }

  if (p === '/api/dang-xuat' && post) { res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return json(res, 200, { ok: true }); }

  // ----- từ đây phải đăng nhập -----
  if (!me) return json(res, 401, { error: 'Cần đăng nhập.', login: true, mail: store.mailTail() });
  if (p === '/api/mat-khau' && post) {
    const u = me.email && acc.find(me.email), b = await jbody(req), moi = String(b.moi || '');
    if (!u) return json(res, 400, { error: 'Chỉ tài khoản riêng mới đổi mật khẩu tại đây.' });
    if (!me.must && !(await acc.check(u, b.cu))) { await new Promise(r => setTimeout(r, 500)); return json(res, 400, { error: 'Mật khẩu hiện tại không đúng.' }); }
    if (moi.length < 8 || moi.length > 200) return json(res, 400, { error: 'Mật khẩu mới cần ít nhất 8 ký tự.' });
    if (moi.toLowerCase() === u.email || moi === db.settings.defPw || await acc.check(u, moi)) return json(res, 400, { error: 'Mật khẩu mới phải khác mật khẩu cũ, mật khẩu mặc định và email.' });
    await acc.setPassword(u, moi, false); acc.note(me, 'Đổi mật khẩu của mình'); store.save();
    openSession(res, 'user', u.email, u);
    return json(res, 200, { ok: true });
  }
  if (me.must) return json(res, 403, { error: 'Cần đổi mật khẩu trước khi làm việc.', newPw: true });
  const deny = () => json(res, 403, { error: 'Tài khoản của bạn chưa được giao phần việc này.', ...(me.role === 'staff' ? { login: true } : { denied: true }) });

  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 1500\n\n');
    send(res, 'state', screenState());
    res.email = me.email; clients.add(res); req.on('close', () => clients.delete(res));
    return;
  }
  if (p === '/api/toi') return json(res, 200, { me });
  if (['/api/ma', '/api/staff', '/api/scan', '/api/manual', '/api/wrong'].includes(p) && !can(me, 'quet', 'diemdanh')) return deny();
  // Màn hình QR ở sảnh: mã hiện tại và số mili giây còn lại trước khi đổi.
  if (p === '/api/ma') {
    const s = db.settings, code = liveCode(), left = TICK - Date.now() % TICK;
    return json(res, 200, { open: s.open, company: s.company, title: s.title, left, tick: TICK, n: db.people.filter(x => x.at).length, all: db.people.length,
      svg: s.open ? await QRCode.toString(`${base()}/d/${code}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) : '' });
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
    if (undone) store.clear(who);
    db.log.push({ t: Date.now(), who: me.name, email: who.email, name: who.name, undone });
    store.save(); if (undone) refresh();
    return json(res, 200, { ok: true, undone });
  }

  if (p === '/api/anh-phong' && !post) {
    const h = db.settings.hall, img = h && await store.readImage(h.f);
    if (!img) return json(res, 404, { error: 'Chưa có ảnh hội trường.' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    return res.end(img);
  }
  // ----- từ đây dành cho quản trị và tài khoản được giao việc; link lễ tân không vào được -----
  if (me.role === 'staff') return json(res, 403, { error: 'Trang này cần tài khoản hoặc mã quản trị.', login: true });
  const top = me.role === 'admin';
  const NEED = { '/api/mau.xlsx': 'danhsach', '/api/import': 'danhsach', '/api/nen': 'sodo', '/api/layout': 'sodo', '/api/link.svg': 'diemdanh',
    '/api/qr.zip': 'baocao', '/api/qr.svg': 'baocao', '/api/baocao.xlsx': 'baocao', '/api/logo': 'thongtin', '/api/anh-phong': 'thongtin', '/api/admin': 'any', '/api/person': 'any', '/api/settings': 'any' };
  if (!top && NEED[p] !== 'any' && !(NEED[p] && can(me, NEED[p]))) return deny();

  if (p === '/api/admin') return json(res, 200, { me: { ...me, top }, rev: db.rev, layout: db.layout, host: host(), ips: ips(), port: PORT, base: base(), link: can(me, 'diemdanh') ? staffLink('') : '', https: HTTPS, mail: store.mailTail(), hall: hallOf(), online: HOSTED, logo: logoTag(),
    volatile: HOSTED && !store.usesPg && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.DATA_DIR,
    settings: { ...db.settings, secret: undefined, logo: undefined, users: undefined, acts: undefined, defPw: undefined, staffCode: top ? db.settings.staffCode : undefined, adminCode: HOSTED || !top ? undefined : adminCode() },
    seats: db.layout.items.filter(i => i.seat).length, people: db.people.map((x, id) => (top ? { id, ...x, self: !!(x.at && x.dev) } : full(x))) });
  if (p === '/api/tai-khoan' && !post) return json(res, 200, { jobs: acc.JOBS, users: acc.list().map(acc.view), defPw: db.settings.defPw || '', acts: (db.settings.acts || []).slice(0, 100), url: base() });
  if (p === '/api/saoluu.json') { const all = await store.exportAll(); res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="data.json"' }); return res.end(all); }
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
    const img = await store.readImage(url.searchParams.get('f'));
    if (!img) return json(res, 404, { error: 'Không tìm thấy ảnh nền.' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    return res.end(img);
  }
  if (!post) return json(res, 404, { error: 'Không tìm thấy.' });

  if (p === '/api/tai-khoan') {
    const b = await jbody(req), u = acc.find(b.old || b.email), bye = x => { for (const c of clients) if (c.email === x) c.end(); };
    // Mật khẩu mặc định: dùng cho tài khoản mới, cấp lại, và những người chưa tự đặt mật khẩu. Để trống thì tạo ngẫu nhiên.
    if (b.action === 'mac-dinh') {
      const pw = String(b.password || '').trim();
      if (pw && (pw.length < 8 || pw.length > 100)) return json(res, 400, { error: 'Mật khẩu mặc định cần ít nhất 8 ký tự.' });
      const L = pw ? acc.list().filter(x => x.must) : []; for (const x of L) { await acc.setPassword(x, pw, true); wrong.delete(x.email); }
      if (pw) db.settings.defPw = pw; else delete db.settings.defPw;
      acc.note(me, pw ? 'Đổi mật khẩu mặc định' : 'Bỏ mật khẩu mặc định'); store.save();
      return json(res, 200, { ok: true, changed: L.length });
    }
    if (b.action === 'luu') {
      const v = acc.clean(b); if (v.error) return json(res, 400, v);
      if (b.old && !u) return json(res, 409, { error: 'Tài khoản vừa bị xóa ở nơi khác. Hãy tải lại trang.' });
      const dup = acc.find(v.email); if (dup && (!b.old || dup !== u)) return json(res, 409, { error: 'Email này đã có tài khoản.' });
      if (u && u.email === me.email && !v.jobs.includes('quantri')) return json(res, 400, { error: 'Không tự bỏ quyền quản trị của chính mình.' });
      const work = v.jobs.map(j => acc.JOBS[j]).join(', ');
      if (u) { const was = u.email; Object.assign(u, v); if (was !== u.email || !v.jobs.length) bye(was); acc.note(me, `Sửa tài khoản ${u.name}: ${work}`); store.save(); return json(res, 200, { ok: true }); }
      const pw = db.settings.defPw || store.newCode(10), n = { ...v, created: Date.now() };
      await acc.setPassword(n, pw, true);
      if (acc.find(v.email)) return json(res, 409, { error: 'Email này đã có tài khoản.' });
      acc.list().push(n); acc.note(me, `Tạo tài khoản ${n.name}: ${work}`); store.save();
      return json(res, 200, { ok: true, password: pw, user: acc.view(n) });
    }
    if (!u) return json(res, 409, { error: 'Không còn tài khoản này. Hãy tải lại trang.' });
    if (u.email === me.email) return json(res, 400, { error: 'Không làm việc này với tài khoản đang dùng.' });
    if (b.action === 'cap-lai') {
      const pw = db.settings.defPw || store.newCode(10); await acc.setPassword(u, pw, true); wrong.delete(u.email); bye(u.email);
      acc.note(me, `Cấp lại mật khẩu cho ${u.name}`); store.save();
      return json(res, 200, { ok: true, password: pw, user: acc.view(u) });
    }
    if (b.action === 'khoa') { u.locked = !u.locked; if (u.locked) bye(u.email); acc.note(me, `${u.locked ? 'Khóa' : 'Mở khóa'} tài khoản ${u.name}`); store.save(); return json(res, 200, { ok: true }); }
    if (b.action === 'xoa') { db.settings.users = acc.list().filter(x => x !== u); bye(u.email); acc.note(me, `Xóa tài khoản ${u.name}`); store.save(); return json(res, 200, { ok: true }); }
    return json(res, 400, { error: 'Yêu cầu không hợp lệ.' });
  }
  if (p === '/api/import') {
    if (!url.searchParams.get('keep') && !can(me, 'sodo')) return json(res, 403, { error: 'Bạn chưa được giao việc thiết kế sơ đồ, nên hãy tích "Giữ sơ đồ hiện tại, chỉ cập nhật danh sách".' });
    const data = await xl.readWorkbook(await body(req), url.searchParams.get('keep') ? db.layout : null, db.settings.mail);
    if (data.errors.length) return json(res, 400, { errors: data.errors });
    const r = store.importData(data);
    db.settings.sample = false; acc.note(me, `Nạp danh sách ${r.people} người${url.searchParams.get('keep') ? '' : ` và sơ đồ ${r.seats} ghế`}`); store.save(); refresh();
    return json(res, 200, r);
  }
  if (p === '/api/khoi-phuc') {
    let d; try { d = JSON.parse((await body(req, 30e6)).toString()); } catch (e) { if (e.status) throw e; }
    const r = await store.restore(d);
    if (r.error) return json(res, 400, r);
    acc.note(me, 'Khôi phục từ bản sao lưu'); store.save();
    tries.clear(); refresh();
    return json(res, 200, r);
  }
  // Logo nằm trong dữ liệu, không nằm trong mã nguồn vì repo có thể công khai. Gửi rỗng để bỏ logo.
  if (p === '/api/anh-phong') {
    const img = await body(req, 6e6), old = db.settings.hall;
    if (img.length && (img.length < 100 || img[0] !== 0xff || img[1] !== 0xd8)) return json(res, 400, { error: 'Ảnh hội trường không hợp lệ.' });
    if (img.length) { const f = `nen-${Date.now()}.jpg`; await store.saveImage(f, img); db.settings.hall = { f, dim: old ? old.dim : 55 }; } else delete db.settings.hall;
    acc.note(me, img.length ? 'Đổi ảnh nền màn chiếu' : 'Bỏ ảnh nền màn chiếu'); store.save(); refresh();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/logo') {
    const img = await body(req, 1e6);
    if (img.length && (img.length < 60 || img.readUInt32BE(0) !== 0x89504e47)) return json(res, 400, { error: 'Logo không hợp lệ.' });
    if (img.length) db.settings.logo = img.toString('base64'); else delete db.settings.logo;
    acc.note(me, img.length ? 'Đổi logo' : 'Bỏ logo');
    store.save();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/nen') {
    const img = await body(req);
    if (img[0] !== 0xff || img[1] !== 0xd8) return json(res, 400, { error: 'Ảnh nền không hợp lệ.' });
    const f = `nen-${Date.now()}.jpg`;
    await store.saveImage(f, img);
    return json(res, 200, { file: f });
  }
  if (p === '/api/layout') {
    let b; try { b = JSON.parse((await body(req, 5e6)).toString()); } catch (e) { if (e.status) throw e; b = {}; }
    const r = xl.cleanLayout(b || {});
    if (r.errors.length) return json(res, 400, { errors: r.errors });
    // Không ghi đè khi máy khác vừa đổi chỗ hoặc nạp danh sách.
    if (b.rev !== db.rev) return json(res, 409, { stale: true, error: 'Sơ đồ hoặc chỗ ngồi vừa được thay đổi ở nơi khác nên chưa lưu được. Tải lại trang để lấy bản mới nhất rồi chỉnh tiếp.' });
    store.saveLayout(r.layout, b.seats && typeof b.seats === 'object' ? b.seats : {});
    db.settings.sample = db.settings.sample && db.people.some(x => x.email === 'mau001@example.com'); acc.note(me, `Lưu sơ đồ ${db.layout.items.filter(i => i.seat).length} ghế`); store.save(); refresh();
    return json(res, 200, { ok: true, rev: db.rev });
  }
  const b = await jbody(req), who = db.people[b.id];
  if (p === '/api/person') {
    // Kiểm tra cả mã NV vì danh sách có thể vừa được nạp lại ở máy khác.
    if (!who || who.email !== b.email) return json(res, 409, { error: 'Danh sách vừa thay đổi. Hãy tải lại trang.' });
    let r = {};
    if (!can(me, b.action === 'seat' ? 'danhsach' : 'diemdanh')) return deny();
    const was = who.seat;
    if (b.action === 'out') { store.clear(who); store.save(); }
    else if (b.action === 'seat') r = store.setSeat(who, String(b.seat || '').trim());
    if (r.error) return json(res, 409, r);
    acc.note(me, b.action === 'out' ? `Hủy điểm danh ${who.name} (${who.email})` : `Đổi ghế ${who.name} (${who.email}): ${was || 'chưa xếp'} sang ${who.seat || 'chưa xếp'}`); store.save();
    refresh();
    return json(res, 200, { ...r, person: card(who) });
  }
  if (p === '/api/settings') {
    const s = db.settings, info = 'company' in b || 'title' in b || 'mail' in b || 'dim' in b, run = 'open' in b || 'gps' in b;
    if (info && !can(me, 'thongtin') || run && !can(me, 'diemdanh')) return deny();
    for (const k of ['company', 'title']) if (typeof b[k] === 'string' && b[k].trim()) s[k] = b[k].trim().slice(0, 120);
    if (typeof b.dim === 'number' && b.dim >= 0 && b.dim <= 90 && s.hall) s.hall.dim = Math.round(b.dim);
    if (typeof b.mail === 'string') {
      const d = b.mail.trim().toLowerCase().replace(/^.*@/, '');
      if (d && !/^[a-z\d-]+(\.[a-z\d-]+)+$/.test(d)) return json(res, 400, { error: 'Đuôi email chưa đúng dạng, ví dụ: congty.com.vn' });
      s.mail = d;
    }
    if (top && typeof b.host === 'string' && /^[\w.-]*$/.test(b.host)) s.host = b.host;
    if (typeof b.open === 'boolean') { s.open = b.open; acc.note(me, b.open ? 'Mở điểm danh' : 'Đóng điểm danh'); }
    if (info) acc.note(me, 'Sửa thông tin hội nghị');
    if (b.gps && typeof b.gps === 'object') {
      const { lat, lng, r } = b.gps, on = !!b.gps.on;
      const fine = [lat, lng, r].every(Number.isFinite) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && r >= 50 && r <= 5000;
      if (!fine && on) return json(res, 400, { error: 'Cần nhập đúng tọa độ hội trường và bán kính từ 50 đến 5000 m.' });
      if (on && !HTTPS) return json(res, 400, { error: 'Điện thoại chỉ cho lấy vị trí khi trang có HTTPS. Hãy chạy trên Railway để dùng khoanh vùng GPS.' });
      acc.note(me, on ? `Bật khoanh vùng GPS ${r} m` : 'Tắt khoanh vùng GPS');
      s.gps = fine ? { on, lat, lng, r } : { ...s.gps, on: false };
    }
    store.save(); refresh();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/reset') {
    store.backup();
    db.people.forEach(store.clear); tries.clear();
    db.log = [];
    acc.note(me, 'Xóa toàn bộ kết quả điểm danh');
    store.save(); refresh();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/new-staff-code') {
    db.settings.staffCode = store.newCode(8); acc.note(me, 'Tạo link lễ tân mới'); store.save();
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Không tìm thấy.' });
}

const logoTag = () => (store.db.settings.logo ? crypto.createHash('sha1').update(store.db.settings.logo).digest('hex').slice(0, 10) : '');
const zipped = new Map();
async function cadLib(res, lib) {
  const f = path.join(__dirname, 'node_modules', '@mlightcad', 'libredwg-web', lib), key = 'cad:' + lib;
  if (!zipped.has(key)) zipped.set(key, new Promise((ok, no) => fs.readFile(f, (e, b) => (e ? no(e) : zlib.gzip(b, (x, z) => (x ? no(x) : ok(z)))))));
  const h = { 'Content-Type': lib.endsWith('.js') ? TYPES['.js'] : 'application/wasm', 'Cache-Control': 'public, max-age=86400' };
  try { const z = await zipped.get(key); if (res.gz) { res.writeHead(200, { ...h, 'Content-Encoding': 'gzip' }); res.end(z); } else { res.writeHead(200, h); res.end(zlib.gunzipSync(z)); } }
  catch { zipped.delete(key); res.writeHead(404); res.end(); }
}
function page(req, res, p) {
  if (p === '/logo') {
    const l = store.db.settings.logo;
    if (!l) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' }); return res.end(Buffer.from(l, 'base64'));
  }
  const d = /^\/d(?:\/([a-f0-9]{12}))?\/?$/.exec(p);
  if (d) { if (d[1]) openSelf(req, res, d[1]); p = '/d.html'; }
  // Bộ đọc AutoCAD (thư viện LibreDWG) chỉ tải khi người thiết kế mở bản vẽ.
  const lib = ['dist/libredwg-web.js', 'wasm/libredwg-web.js', 'wasm/libredwg-web.wasm'].find(x => p === '/cad/' + x);
  if (lib) return cadLib(res, lib);
  const name = PAGES[p] || (/^\/c\/\d+$/.test(p) ? 'c.html' : p.slice(1));
  const f = path.normalize(path.join(PUB, name));
  if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Không tìm thấy trang.'); }
  const ext = path.extname(f), h = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.woff2' ? 'max-age=86400' : 'no-cache' };
  if (ext === '.woff2' || !res.gz) { res.writeHead(200, h); return fs.createReadStream(f).pipe(res); }
  const t = fs.statSync(f).mtimeMs, old = zipped.get(f), z = old && old.t === t ? old.z : zlib.gzipSync(fs.readFileSync(f));
  zipped.set(f, { t, z });
  res.writeHead(200, { ...h, 'Content-Encoding': 'gzip' }); res.end(z);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  res.gz = /\bgzip\b/.test(req.headers['accept-encoding'] || ''); res.setHeader('Vary', 'Accept-Encoding');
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

// Bản mới đã tiếp quản cơ sở dữ liệu (đang cập nhật): bản này dừng để màn hình và điện thoại nối sang bản mới.
let leaving = false;
async function leave(why) {
  if (leaving) return; leaving = true;
  console.log(why); server.close(); setTimeout(() => process.exit(0), 3000).unref();
  await store.close();
  for (const c of clients) c.end();
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGTERM', () => leave('Đang dừng theo yêu cầu, đã ghi xong dữ liệu.'));

(async () => {
  if (HOSTED && String(process.env.ADMIN_PASSWORD || '').length < 10) {
    console.error('\n  Chưa đặt biến ADMIN_PASSWORD (tối thiểu 10 ký tự) nên hệ thống không khởi động.\n');
    process.exit(1);
  }
  try { await store.init(() => leave('Một bản mới hơn đã tiếp quản, bản này dừng.')); }
  catch (e) { console.error('\n  Không kết nối được Postgres. Kiểm tra biến DATABASE_URL.\n ', e.message || e.code); process.exit(1); }
  if (!store.db.layout) store.importData(await xl.readWorkbook(await xl.sampleWorkbook()));
  store.save(); await store.flush();
  server.listen(PORT, '0.0.0.0', () => {
    if (HOSTED) return console.log(`Hệ thống đang chạy tại ${base()}`);
    const L = base();
    console.log(`\n  HỆ THỐNG ĐIỂM DANH ĐANG CHẠY - không đóng cửa sổ này\n\n  Trên máy này : http://localhost:${PORT}\n  Máy khác     : ${L}\n  Màn chiếu    : ${L}/man-hinh\n  Mã QR ở sảnh : ${L}/ma-qr\n  Mã quản trị  : ${adminCode()}\n  Mã người quét: ${store.db.settings.staffCode}\n`);
    if (!process.env.NO_OPEN && process.platform === 'win32') exec(`start "" http://localhost:${PORT}`);
  });
})();
