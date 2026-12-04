'use strict';
// VM Store - servidor (Node.js 22.5+). Sem dependências: http, crypto e node:sqlite já vêm no Node.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || 'troque-este-segredo-em-producao';
const PUB = path.join(__dirname, 'public');
const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'vmstore.db'));

db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, nome TEXT NOT NULL, email TEXT UNIQUE NOT NULL, hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'cliente', criado TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, nome TEXT NOT NULL, marca TEXT, cat TEXT, preco REAL NOT NULL CHECK(preco>=0), estoque INTEGER NOT NULL CHECK(estoque>=0), tam TEXT, cor TEXT, img TEXT);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), subtotal REAL, desconto REAL, frete REAL, total REAL, cupom TEXT, pagamento TEXT, endereco TEXT, status TEXT NOT NULL, criado TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id), nome TEXT, tamanho TEXT, qtd INTEGER, preco REAL);
CREATE TABLE IF NOT EXISTS coupons(codigo TEXT PRIMARY KEY, percentual INTEGER NOT NULL, ativo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, user_id INTEGER, acao TEXT, criado TEXT DEFAULT CURRENT_TIMESTAMP);
`);

const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (!cols('products').includes('descricao')) db.exec('ALTER TABLE products ADD COLUMN descricao TEXT');
if (!cols('orders').includes('cep')) db.exec('ALTER TABLE orders ADD COLUMN cep TEXT');

// ---------- senha e token (scrypt + JWT HS256) ----------
const b64 = b => Buffer.from(b).toString('base64url');
const sign = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const makeToken = u => {
  const h = b64('{"alg":"HS256","typ":"JWT"}');
  const p = b64(JSON.stringify({ id: u.id, role: u.role, exp: Date.now() + 8 * 3600e3 }));
  return `${h}.${p}.${sign(h + '.' + p)}`;
};
function readToken(t) {
  try {
    const [h, p, s] = t.split('.'), e = sign(h + '.' + p);
    if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return null;
    const d = JSON.parse(Buffer.from(p, 'base64url'));
    return d.exp > Date.now() ? d : null;
  } catch { return null; }
}
const hashPw = p => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(p, s, 64).toString('hex'); };
const checkPw = (p, st) => { const [s, h] = st.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(p, s, 64), Buffer.from(h, 'hex')); };

// ---------- dados iniciais ----------
if (!db.prepare('SELECT 1 FROM products LIMIT 1').get()) {
  const N = [38, 39, 40, 41, 42, 43], R = ['P', 'M', 'G', 'GG'], U = ['Único'];
  const seed = [
    ['Aero Run 3', 'Veloz', 'Corrida', 499.9, 14, N, '#222'], ['Court King', 'Dunkr', 'Basquete', 689.9, 6, [40, 41, 42, 43, 44], '#777'],
    ['Street Low', 'Veloz', 'Casual', 329.9, 25, N, '#f2f2f2'], ['Flip Pro', 'Rolê', 'Skate', 379.9, 3, N, '#bbb'],
    ['Trail Grip', 'Montra', 'Corrida', 549.9, 10, N, '#222'], ['Retro 86', 'Dunkr', 'Casual', 459.9, 0, N, '#777'],
    ['Camiseta Básica VM', 'VM', 'Camiseta', 89.9, 30, R, '#222'], ['Camiseta Run Dry', 'Veloz', 'Camiseta', 119.9, 18, R, '#bbb'],
    ['Shorts Treino Flex', 'Veloz', 'Shorts', 99.9, 20, R, '#777'], ['Shorts Basquete Court', 'Dunkr', 'Shorts', 129.9, 12, R, '#222'],
    ['Calça Jogger', 'VM', 'Calça', 189.9, 15, R, '#777'], ['Calça Moletom Slim', 'Rolê', 'Calça', 169.9, 2, R, '#222'],
    ['Boné Aba Curva', 'VM', 'Boné', 79.9, 22, U, '#222'], ['Boné Trucker', 'Rolê', 'Boné', 69.9, 8, U, '#f2f2f2']
  ];
  const ins = db.prepare('INSERT INTO products(nome,marca,cat,preco,estoque,tam,cor) VALUES(?,?,?,?,?,?,?)');
  for (const s of seed) ins.run(s[0], s[1], s[2], s[3], s[4], JSON.stringify(s[5].map(String)), s[6]);
}
const DESC = {
  'Aero Run 3': 'Tênis de corrida leve, com entressola macia e cabedal respirável para treinos longos.',
  'Court King': 'Cano alto com bom amortecimento e firmeza no tornozelo, pensado para quadra.',
  'Street Low': 'Casual de cano baixo, confortável para o dia a dia e fácil de combinar.',
  'Flip Pro': 'Feito para skate: sola grossa, reforço nas laterais e boa aderência.',
  'Trail Grip': 'Solado de garras profundas para trilhas e terrenos irregulares.',
  'Retro 86': 'Visual retrô inspirado nos anos 80, com acabamento clássico.',
  'Camiseta Básica VM': 'Camiseta de algodão macio, corte reto, ótima para usar todo dia.',
  'Camiseta Run Dry': 'Tecido tecnológico que seca rápido, ideal para correr e treinar.',
  'Shorts Treino Flex': 'Shorts leve e elástico, com bolsos e cós ajustável.',
  'Shorts Basquete Court': 'Shorts longo e arejado, com liberdade de movimento para jogar.',
  'Calça Jogger': 'Jogger confortável com punho nos tornozelos e bolsos laterais.',
  'Calça Moletom Slim': 'Moletom macio com corte slim e cintura com cordão.',
  'Boné Aba Curva': 'Boné de aba curva com regulagem traseira, tamanho único.',
  'Boné Trucker': 'Boné estilo trucker com tela traseira que ventila, tamanho único.'
};
for (const [n, d] of Object.entries(DESC)) db.prepare('UPDATE products SET descricao=? WHERE nome=? AND descricao IS NULL').run(d, n);
if (!db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
  db.prepare("INSERT INTO users(nome,email,hash,role) VALUES(?,?,?,'admin')")
    .run('Administrador', process.env.ADMIN_EMAIL || 'admin@vmstore.com', hashPw(process.env.ADMIN_SENHA || 'admin123'));
}
db.prepare("INSERT OR IGNORE INTO coupons(codigo,percentual) VALUES('VM10',10),('PROMO20',20)").run();

// ---------- utilitários ----------
class HttpError extends Error { constructor(s, m) { super(m); this.s = s; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };
const str = (v, max, nome) => { v = String(v ?? '').trim(); if (!v || v.length > max) bad(`Campo inválido: ${nome}`); return v; };
const prodOut = p => ({ ...p, tam: JSON.parse(p.tam || '[]') });
const log = (uid, acao) => db.prepare('INSERT INTO logs(user_id,acao) VALUES(?,?)').run(uid, acao);
const REGIOES = { 0: ['Grande São Paulo', 14.9, 2], 1: ['Interior de São Paulo', 14.9, 3], 2: ['Rio de Janeiro e Espírito Santo', 22.9, 4], 3: ['Minas Gerais', 22.9, 4], 4: ['Bahia e Sergipe', 34.9, 6], 5: ['Nordeste', 34.9, 7], 6: ['Norte e Nordeste', 39.9, 8], 7: ['Centro-Oeste', 29.9, 6], 8: ['Paraná e Santa Catarina', 24.9, 5], 9: ['Rio Grande do Sul', 24.9, 5] };
const cepOk = c => /^\d{8}$/.test(c);
const calcFrete = (cep, sub) => { const r = REGIOES[cep[0]]; return { regiao: r[0], valor: sub >= 300 ? 0 : r[1], prazo: r[2] }; };
const STATUS = ['Aguardando pagamento', 'Pago', 'Enviado', 'Entregue', 'Cancelado'];

function auth(req, role) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  const d = m && readToken(m[1]);
  if (!d) bad('Faça login para continuar', 401);
  if (role && d.role !== role) bad('Acesso restrito ao administrador', 403);
  return d;
}
const tries = new Map();
function limit(ip) {
  const n = Date.now(), a = (tries.get(ip) || []).filter(t => n - t < 60000);
  a.push(n); tries.set(ip, a);
  if (a.length > 10) bad('Muitas tentativas. Aguarde 1 minuto.', 429);
}
function prodIn(b) {
  const tam = (Array.isArray(b.tam) ? b.tam : []).map(x => String(x).trim()).filter(Boolean);
  const preco = Number(b.preco), estoque = Number(b.estoque);
  if (!tam.length) bad('Informe ao menos um tamanho');
  if (!(preco >= 0) || !Number.isInteger(estoque) || estoque < 0) bad('Preço ou estoque inválido');
  const img = b.img ? String(b.img) : null;
  if (img && (!img.startsWith('data:image/') || img.length > 1.5e6)) bad('Imagem inválida ou grande demais');
  return [str(b.nome, 80, 'nome'), str(b.marca, 40, 'marca'), str(b.cat, 30, 'categoria'), preco, estoque, JSON.stringify(tam), String(b.cor || '#222').slice(0, 9), img, String(b.descricao || '').trim().slice(0, 600)];
}
function orderOut(id) {
  const o = db.prepare('SELECT o.*, u.nome AS cliente, u.email FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?').get(id);
  o.itens = db.prepare('SELECT product_id, nome, tamanho, qtd, preco FROM order_items WHERE order_id=?').all(id);
  return o;
}

// ---------- rotas ----------
const routes = [
  ['POST', /^\/api\/register$/, (req, b) => {
    const nome = str(b.nome, 60, 'nome'), email = str(b.email, 100, 'e-mail').toLowerCase(), senha = String(b.senha || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) bad('E-mail inválido');
    if (senha.length < 6) bad('A senha precisa ter ao menos 6 caracteres');
    if (b.aceite !== true) bad('Aceite a política de privacidade para criar a conta');
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) bad('Este e-mail já está cadastrado', 409);
    const r = db.prepare('INSERT INTO users(nome,email,hash) VALUES(?,?,?)').run(nome, email, hashPw(senha));
    const user = { id: Number(r.lastInsertRowid), nome, email, role: 'cliente' };
    return [201, { token: makeToken(user), user }];
  }],
  ['POST', /^\/api\/login$/, (req, b) => {
    limit(req.socket.remoteAddress);
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(b.email || '').trim().toLowerCase());
    if (!u || !checkPw(String(b.senha || ''), u.hash)) bad('E-mail ou senha incorretos', 401);
    const user = { id: u.id, nome: u.nome, email: u.email, role: u.role };
    return { token: makeToken(user), user };
  }],
  ['GET', /^\/api\/products$/, () => db.prepare('SELECT * FROM products ORDER BY id').all().map(prodOut)],
  ['POST', /^\/api\/products$/, (req, b) => {
    const u = auth(req, 'admin'), v = prodIn(b);
    const r = db.prepare('INSERT INTO products(nome,marca,cat,preco,estoque,tam,cor,img,descricao) VALUES(?,?,?,?,?,?,?,?,?)').run(...v);
    log(u.id, `Criou produto "${v[0]}"`);
    return [201, prodOut(db.prepare('SELECT * FROM products WHERE id=?').get(r.lastInsertRowid))];
  }],
  ['PUT', /^\/api\/products\/(\d+)$/, (req, b, m) => {
    const u = auth(req, 'admin'), v = prodIn(b);
    const r = db.prepare('UPDATE products SET nome=?,marca=?,cat=?,preco=?,estoque=?,tam=?,cor=?,img=?,descricao=? WHERE id=?').run(...v, m[1]);
    if (!r.changes) bad('Produto não encontrado', 404);
    log(u.id, `Editou produto "${v[0]}"`);
    return prodOut(db.prepare('SELECT * FROM products WHERE id=?').get(m[1]));
  }],
  ['PATCH', /^\/api\/products\/(\d+)\/stock$/, (req, b, m) => {
    const u = auth(req, 'admin'), d = Number(b.delta);
    if (!Number.isInteger(d)) bad('Ajuste inválido');
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(m[1]);
    if (!p) bad('Produto não encontrado', 404);
    db.prepare('UPDATE products SET estoque=? WHERE id=?').run(Math.max(0, p.estoque + d), p.id);
    log(u.id, `Ajustou estoque de "${p.nome}" em ${d}`);
    return prodOut(db.prepare('SELECT * FROM products WHERE id=?').get(p.id));
  }],
  ['DELETE', /^\/api\/products\/(\d+)$/, (req, b, m) => {
    const u = auth(req, 'admin');
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(m[1]);
    if (!p) bad('Produto não encontrado', 404);
    if (db.prepare('SELECT 1 FROM order_items WHERE product_id=?').get(p.id)) bad('Este produto tem pedidos. Zere o estoque em vez de excluir.', 409);
    db.prepare('DELETE FROM products WHERE id=?').run(p.id);
    log(u.id, `Excluiu produto "${p.nome}"`);
    return { ok: true };
  }],
  ['GET', /^\/api\/shipping\/(\d{8})$/, (req, b, m) => calcFrete(m[1], 0)],
  ['GET', /^\/api\/coupons$/, req => { auth(req, 'admin'); return db.prepare('SELECT * FROM coupons ORDER BY codigo').all(); }],
  ['POST', /^\/api\/coupons$/, (req, b) => {
    const u = auth(req, 'admin'), codigo = str(b.codigo, 20, 'código').toUpperCase(), pc = Number(b.percentual);
    if (!/^[A-Z0-9-]+$/.test(codigo)) bad('Use só letras, números e hífen no código');
    if (!Number.isInteger(pc) || pc < 1 || pc > 90) bad('O desconto deve ser um número inteiro entre 1 e 90');
    if (db.prepare('SELECT 1 FROM coupons WHERE codigo=?').get(codigo)) bad('Esse cupom já existe', 409);
    db.prepare('INSERT INTO coupons(codigo,percentual) VALUES(?,?)').run(codigo, pc);
    log(u.id, `Criou cupom ${codigo} (${pc}%)`);
    return [201, { codigo, percentual: pc, ativo: 1 }];
  }],
  ['PATCH', /^\/api\/coupons\/([\w-]{1,20})$/, (req, b, m) => {
    const u = auth(req, 'admin'), c = db.prepare('SELECT * FROM coupons WHERE codigo=?').get(m[1].toUpperCase());
    if (!c) bad('Cupom não encontrado', 404);
    const ativo = b.ativo ? 1 : 0;
    db.prepare('UPDATE coupons SET ativo=? WHERE codigo=?').run(ativo, c.codigo);
    log(u.id, `${ativo ? 'Ativou' : 'Desativou'} cupom ${c.codigo}`);
    return { ...c, ativo };
  }],
  ['GET', /^\/api\/users$/, req => {
    auth(req, 'admin');
    return db.prepare("SELECT u.id, u.nome, u.email, u.role, u.criado, COUNT(o.id) pedidos, COALESCE(SUM(CASE WHEN o.status!='Cancelado' THEN o.total END),0) gasto FROM users u LEFT JOIN orders o ON o.user_id=u.id GROUP BY u.id ORDER BY u.id").all();
  }],
  ['GET', /^\/api\/coupons\/([\w-]{1,20})$/, (req, b, m) => {
    const c = db.prepare('SELECT codigo, percentual FROM coupons WHERE codigo=? AND ativo=1').get(m[1].toUpperCase());
    if (!c) bad('Cupom inválido', 404);
    return c;
  }],
  ['POST', /^\/api\/orders$/, (req, b) => {
    const u = auth(req), itens = Array.isArray(b.itens) ? b.itens : [];
    if (!itens.length || itens.length > 50) bad('Carrinho vazio');
    if (!['pix', 'cartao', 'boleto'].includes(b.pagamento)) bad('Escolha a forma de pagamento');
    const end = str(b.endereco, 200, 'endereço');
    const cep = String(b.cep || '').replace(/\D/g, '');
    if (!cepOk(cep)) bad('Informe um CEP válido (8 números)');
    let cp = null;
    if (b.cupom) { cp = db.prepare('SELECT * FROM coupons WHERE codigo=? AND ativo=1').get(String(b.cupom).toUpperCase()); if (!cp) bad('Cupom inválido'); }
    db.exec('BEGIN');
    try {
      let sub = 0; const linhas = [];
      for (const i of itens) {
        const p = db.prepare('SELECT * FROM products WHERE id=?').get(Number(i.id)), q = Number(i.q);
        if (!p) bad('Produto não encontrado');
        if (!Number.isInteger(q) || q < 1) bad('Quantidade inválida');
        if (!JSON.parse(p.tam).map(String).includes(String(i.t))) bad(`Tamanho inválido para ${p.nome}`);
        if (!db.prepare('UPDATE products SET estoque=estoque-? WHERE id=? AND estoque>=?').run(q, p.id, q).changes) bad(`Estoque insuficiente: ${p.nome}`, 409);
        sub += p.preco * q; linhas.push([p, String(i.t), q]);
      }
      sub = Math.round(sub * 100) / 100;
      const desc = cp ? Math.round(sub * cp.percentual) / 100 : 0, frete = calcFrete(cep, sub).valor;
      const total = Math.round((sub - desc + frete) * 100) / 100;
      const status = b.pagamento === 'boleto' ? 'Aguardando pagamento' : 'Pago';
      const o = db.prepare('INSERT INTO orders(user_id,subtotal,desconto,frete,total,cupom,pagamento,endereco,status,cep) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(u.id, sub, desc, frete, total, cp ? cp.codigo : null, b.pagamento, end, status, cep);
      const li = db.prepare('INSERT INTO order_items(order_id,product_id,nome,tamanho,qtd,preco) VALUES(?,?,?,?,?,?)');
      for (const [p, t, q] of linhas) li.run(o.lastInsertRowid, p.id, p.nome, t, q, p.preco);
      db.exec('COMMIT');
      return [201, orderOut(o.lastInsertRowid)];
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }],
  ['GET', /^\/api\/orders\/mine$/, req => {
    const u = auth(req);
    return db.prepare('SELECT id FROM orders WHERE user_id=? ORDER BY id DESC').all(u.id).map(r => orderOut(r.id));
  }],
  ['GET', /^\/api\/orders$/, req => {
    auth(req, 'admin');
    return db.prepare('SELECT id FROM orders ORDER BY id DESC').all().map(r => orderOut(r.id));
  }],
  ['PATCH', /^\/api\/orders\/(\d+)\/status$/, (req, b, m) => {
    const u = auth(req, 'admin');
    if (!STATUS.includes(b.status)) bad('Status inválido');
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(m[1]);
    if (!o) bad('Pedido não encontrado', 404);
    if (o.status === 'Cancelado' && b.status !== 'Cancelado') bad('Pedido cancelado não pode ser reaberto', 409);
    if (b.status === 'Cancelado' && o.status !== 'Cancelado') {
      for (const i of db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id))
        db.prepare('UPDATE products SET estoque=estoque+? WHERE id=?').run(i.qtd, i.product_id);
    }
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(b.status, o.id);
    log(u.id, `Pedido #${o.id}: ${o.status} → ${b.status}`);
    return orderOut(o.id);
  }],
  ['GET', /^\/api\/reports$/, req => {
    auth(req, 'admin');
    const ok = "o.status!='Cancelado'";
    const tot = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) receita FROM orders o WHERE ${ok}`).get();
    return {
      pedidos: tot.n, receita: tot.receita, ticketMedio: tot.n ? tot.receita / tot.n : 0,
      produtos: db.prepare('SELECT COUNT(*) n, COALESCE(SUM(estoque),0) un FROM products').get(),
      porCategoria: db.prepare(`SELECT p.cat, SUM(i.qtd*i.preco) valor, SUM(i.qtd) qtd FROM order_items i JOIN orders o ON o.id=i.order_id JOIN products p ON p.id=i.product_id WHERE ${ok} GROUP BY p.cat ORDER BY valor DESC`).all(),
      maisVendidos: db.prepare(`SELECT i.nome, SUM(i.qtd) qtd FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${ok} GROUP BY i.product_id ORDER BY qtd DESC LIMIT 5`).all(),
      porDia: db.prepare(`SELECT date(o.criado) dia, SUM(o.total) valor FROM orders o WHERE ${ok} GROUP BY dia ORDER BY dia DESC LIMIT 14`).all().reverse(),
      porStatus: db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all(),
      estoqueBaixo: db.prepare('SELECT id, nome, estoque FROM products WHERE estoque<=5 ORDER BY estoque').all()
    };
  }],
  ['GET', /^\/api\/logs$/, req => {
    auth(req, 'admin');
    return db.prepare('SELECT l.acao, l.criado, COALESCE(u.nome,\'?\') AS usuario FROM logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100').all();
  }]
];

// ---------- servidor HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };
http.createServer(async (req, res) => {
  const send = (s, d) => { res.writeHead(s, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(d)); };
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      let body = {};
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 3e6) bad('Corpo grande demais', 413); }
        try { body = raw ? JSON.parse(raw) : {}; } catch { bad('JSON inválido'); }
      }
      for (const [m, re, fn] of routes) {
        const mt = m === req.method && re.exec(url.pathname);
        if (mt) { const out = fn(req, body, mt); return Array.isArray(out) && typeof out[0] === 'number' ? send(out[0], out[1]) : send(200, out); }
      }
      return send(404, { erro: 'Rota não encontrada' });
    }
    const f = path.normalize(path.join(PUB, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
    if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    if (e instanceof HttpError) return send(e.s, { erro: e.message });
    console.error(e); send(500, { erro: 'Erro interno do servidor' });
  }
}).listen(PORT, () => console.log(`VM Store rodando em http://localhost:${PORT}`));
