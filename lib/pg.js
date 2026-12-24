// Lưu dữ liệu vào Postgres. Máy chủ giữ dữ liệu trong bộ nhớ để trả lời nhanh; mỗi thay đổi được ghi
// vào đây trước khi báo thành công cho người dùng. Các lượt điểm danh đến cùng lúc được gộp chung một giao dịch.
const { Pool } = require('pg');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS he_thong (id int PRIMARY KEY CHECK (id = 1), phien bigint NOT NULL DEFAULT 0, cai_dat jsonb, so_do jsonb, rev int);
INSERT INTO he_thong (id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS nguoi (email text PRIMARY KEY, thu_tu int NOT NULL, ma_qr text NOT NULL, ma_nv text, ho_ten text NOT NULL, phong_ban text, chuc_vu text,
  ghe text, co_mat_luc timestamptz, nguoi_ghi text, thiet_bi text, khong_email boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS bao_sai (id int PRIMARY KEY, luc timestamptz NOT NULL, nguoi_bao text, email text, ho_ten text, da_huy boolean);
CREATE TABLE IF NOT EXISTS sao_luu (id bigserial PRIMARY KEY, luc timestamptz NOT NULL DEFAULT now(), du_lieu jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS anh_nen (ten text PRIMARY KEY, du_lieu bytea NOT NULL);`;

module.exports = function connect(url) {
  const pool = new Pool({ connectionString: url, max: 3, keepAlive: true, connectionTimeoutMillis: 5000, query_timeout: 5000, idleTimeoutMillis: 60000 });
  pool.on('error', e => console.error('Postgres:', e.message));
  let epoch = 0, people = new Map(), log = null, logN = 0, layout, settings, rev;

  const row = (p, i) => ({ email: p.email, thu_tu: i, ma_qr: p.token, ma_nv: p.code || '', ho_ten: p.name, phong_ban: p.dept || '', chuc_vu: p.role || '', ghe: p.seat || '',
    co_mat_luc: p.at ? new Date(p.at).toISOString() : null, nguoi_ghi: p.via || null, thiet_bi: p.dev || null, khong_email: !!p.noEmail });
  async function tx(fn) {
    const c = await pool.connect(); let bad;
    try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
    catch (e) { bad = e; throw e; } // bỏ luôn kết nối lỗi, Postgres tự hủy giao dịch dở
    finally { c.release(bad); }
  }
  const lost = () => Object.assign(new Error('Một bản mới hơn của hệ thống đã tiếp quản.'), { fenced: true });

  return {
    // Mỗi lần khởi động nhận một số phiên mới. Bản cũ còn chạy chồng lúc cập nhật sẽ không ghi được nữa,
    // nên hai bản không bao giờ ghi đè dữ liệu của nhau.
    async load() {
      await pool.query(SCHEMA);
      const { rows: [h] } = await pool.query('UPDATE he_thong SET phien = phien + 1 WHERE id = 1 RETURNING *');
      epoch = h.phien;
      if (!h.cai_dat) return null;
      const P = (await pool.query('SELECT * FROM nguoi ORDER BY thu_tu')).rows, L = (await pool.query('SELECT * FROM bao_sai ORDER BY id')).rows;
      return { settings: h.cai_dat, layout: h.so_do, rev: h.rev,
        people: P.map(r => ({ email: r.email, code: r.ma_nv, name: r.ho_ten, dept: r.phong_ban, role: r.chuc_vu, seat: r.ghe, token: r.ma_qr, at: r.co_mat_luc && r.co_mat_luc.getTime(), via: r.nguoi_ghi,
          ...(r.thiet_bi && { dev: r.thiet_bi }), ...(r.khong_email && { noEmail: true }) })),
        log: L.map(r => ({ t: r.luc.getTime(), who: r.nguoi_bao, email: r.email, name: r.ho_ten, undone: r.da_huy })) };
    },
    // Dữ liệu vừa đọc từ cơ sở dữ liệu thì không cần ghi lại.
    loaded(db) { people = new Map(db.people.map((p, i) => [p.email, JSON.stringify(row(p, i))])); log = db.log; logN = log.length; layout = db.layout; settings = JSON.stringify(db.settings); rev = db.rev; },
    async check() { const { rows: [h] } = await pool.query('SELECT phien FROM he_thong WHERE id = 1'); if (h.phien !== epoch) throw lost(); },
    // Chỉ ghi phần thay đổi so với lần ghi thành công gần nhất.
    write(db, backups) {
      const now = new Map(db.people.map((p, i) => [p.email, JSON.stringify(row(p, i))])), up = [], gone = [...people.keys()].filter(k => !now.has(k));
      for (const [k, v] of now) if (people.get(k) !== v) up.push(v);
      const s = JSON.stringify(db.settings), newLog = db.log !== log, from = newLog ? 0 : logN, L = db.log, n = L.length, lay = db.layout, rv = db.rev;
      const rows = L.slice(from).map((l, i) => ({ id: from + i, luc: new Date(l.t).toISOString(), nguoi_bao: l.who, email: l.email, ho_ten: l.name, da_huy: !!l.undone }));
      const head = s !== settings || lay !== layout || rv !== rev, layTxt = lay !== layout ? JSON.stringify(lay) : null;
      return tx(async c => {
        const { rows: [h] } = await c.query('SELECT phien FROM he_thong WHERE id = 1 FOR UPDATE');
        if (h.phien !== epoch) throw lost();
        for (const b of backups) await c.query('INSERT INTO sao_luu (du_lieu) VALUES ($1::jsonb)', [b]);
        if (backups.length) await c.query('DELETE FROM sao_luu WHERE id NOT IN (SELECT id FROM sao_luu ORDER BY id DESC LIMIT 50)');
        if (head) await c.query('UPDATE he_thong SET cai_dat = $1::jsonb, so_do = COALESCE($2::jsonb, so_do), rev = $3 WHERE id = 1', [s, layTxt, rv]);
        if (gone.length) await c.query('DELETE FROM nguoi WHERE email = ANY($1)', [gone]);
        if (up.length) await c.query(`INSERT INTO nguoi SELECT * FROM jsonb_populate_recordset(NULL::nguoi, $1::jsonb)
          ON CONFLICT (email) DO UPDATE SET (thu_tu, ma_qr, ma_nv, ho_ten, phong_ban, chuc_vu, ghe, co_mat_luc, nguoi_ghi, thiet_bi, khong_email)
          = (EXCLUDED.thu_tu, EXCLUDED.ma_qr, EXCLUDED.ma_nv, EXCLUDED.ho_ten, EXCLUDED.phong_ban, EXCLUDED.chuc_vu, EXCLUDED.ghe, EXCLUDED.co_mat_luc, EXCLUDED.nguoi_ghi, EXCLUDED.thiet_bi, EXCLUDED.khong_email)`, ['[' + up.join() + ']']);
        if (newLog) await c.query('DELETE FROM bao_sai');
        if (rows.length) await c.query('INSERT INTO bao_sai SELECT * FROM jsonb_populate_recordset(NULL::bao_sai, $1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(rows)]);
      }).then(() => { people = now; settings = s; layout = lay; rev = rv; log = L; logN = n; });
    },
    saveImage: (name, buf) => pool.query('INSERT INTO anh_nen VALUES ($1, $2) ON CONFLICT (ten) DO UPDATE SET du_lieu = EXCLUDED.du_lieu', [name, buf]),
    readImage: async name => { const { rows } = await pool.query('SELECT du_lieu FROM anh_nen WHERE ten = $1', [name]); return rows[0] ? rows[0].du_lieu : null; },
    close: () => pool.end(),
  };
};
