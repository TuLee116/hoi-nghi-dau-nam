// Tài khoản riêng cho từng người và phần việc được giao. Mật khẩu chỉ lưu dạng băm.
const crypto = require('crypto'), { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const store = require('./store');

const JOBS = {
  danhsach: 'Danh sách và chỗ ngồi', sodo: 'Thiết kế sơ đồ', diemdanh: 'Điều hành điểm danh', quet: 'Quét và nhập tay tại bàn lễ tân',
  baocao: 'Báo cáo và in thẻ', thongtin: 'Thông tin và logo', quantri: 'Toàn quyền quản trị',
};
const list = () => (store.db.settings.users = store.db.settings.users || []);
const find = email => list().find(u => u.email === String(email || '').trim().toLowerCase());
const hash = async (pw, salt) => (await scrypt(String(pw).normalize('NFC'), salt, 32)).toString('hex');
async function setPassword(u, pw, must) { u.salt = crypto.randomBytes(16).toString('hex'); u.hash = await hash(pw, u.salt); u.must = must; }
async function check(u, pw) {
  // Email không tồn tại vẫn tính băm để không lộ email nào có tài khoản.
  const h = await hash(String(pw || '').slice(0, 200), u ? u.salt : 'khong-co');
  return !!u && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(u.hash));
}
const view = u => ({ email: u.email, name: u.name, note: u.note, jobs: u.jobs, must: !!u.must, locked: !!u.locked, last: u.last || null });

function clean(b) {
  const s = (v, n) => String(v || '').trim().slice(0, n), name = s(b.name, 60), email = s(b.email, 120).toLowerCase(), note = s(b.note, 300);
  const jobs = Object.keys(JOBS).filter(j => Array.isArray(b.jobs) && b.jobs.includes(j));
  if (!name) return { error: 'Cần nhập họ tên.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Email chưa đúng dạng.' };
  if (!jobs.length) return { error: 'Cần giao ít nhất một phần việc.' };
  return { name, email, note, jobs };
}
// Nhật ký: ai đã thay đổi gì, giữ 300 dòng gần nhất.
function note(me, what) {
  const s = store.db.settings;
  s.acts = [{ t: Date.now(), who: me.name, email: me.email || '', what }, ...(s.acts || [])].slice(0, 300);
}
module.exports = { JOBS, list, find, setPassword, check, view, clean, note };
