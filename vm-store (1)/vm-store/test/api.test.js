'use strict';
// Rodar com: node --test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const PORT = 3900 + Math.floor(Math.random() * 90);
const DB = path.join(os.tmpdir(), `vm-test-${Date.now()}.db`);
const base = `http://localhost:${PORT}/api`;
let srv, adminTk, cliTk;

async function call(m, p, body, tk) {
  const r = await fetch(base + p, {
    method: m,
    headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: 'Bearer ' + tk } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { s: r.status, d: await r.json() };
}

before(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DB_FILE: DB }, stdio: 'pipe' });
  await new Promise(ok => srv.stdout.on('data', d => String(d).includes('rodando') && ok()));
  adminTk = (await call('POST', '/login', { email: 'admin@vmstore.com', senha: 'admin123' })).d.token;
});
after(() => { srv.kill(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); });

test('cadastro, login e senha errada', async () => {
  const r = await call('POST', '/register', { nome: 'Maria', email: 'maria@x.com', senha: '123456', aceite: true });
  assert.strictEqual(r.s, 201); cliTk = r.d.token;
  assert.strictEqual((await call('POST', '/register', { nome: 'Maria', email: 'maria@x.com', senha: '123456', aceite: true })).s, 409);
  assert.strictEqual((await call('POST', '/register', { nome: 'A', email: 'ruim', senha: '123456', aceite: true })).s, 400);
  assert.strictEqual((await call('POST', '/register', { nome: 'Sem Aceite', email: 'sa@x.com', senha: '123456' })).s, 400);
  assert.strictEqual((await call('POST', '/login', { email: 'maria@x.com', senha: 'errada' })).s, 401);
});

test('catálogo público tem 14 produtos', async () => {
  const r = await call('GET', '/products');
  assert.strictEqual(r.s, 200); assert.strictEqual(r.d.length, 14);
});

test('cliente não administra produtos; admin sim', async () => {
  const novo = { nome: 'Teste', marca: 'VM', cat: 'Casual', preco: 100, estoque: 5, tam: ['40'], cor: '#222' };
  assert.strictEqual((await call('POST', '/products', novo)).s, 401);
  assert.strictEqual((await call('POST', '/products', novo, cliTk)).s, 403);
  const c = await call('POST', '/products', novo, adminTk);
  assert.strictEqual(c.s, 201);
  assert.strictEqual((await call('POST', '/products', { ...novo, preco: -1 }, adminTk)).s, 400);
  const e = await call('PATCH', `/products/${c.d.id}/stock`, { delta: -99 }, adminTk);
  assert.strictEqual(e.d.estoque, 0);
  assert.strictEqual((await call('DELETE', `/products/${c.d.id}`, null, adminTk)).s, 200);
});

test('pedido baixa estoque, aplica cupom e frete; cancelar devolve estoque', async () => {
  const antes = (await call('GET', '/products')).d.find(p => p.id === 1).estoque;
  const o = await call('POST', '/orders', { itens: [{ id: 1, t: '40', q: 2 }], pagamento: 'pix', endereco: 'Rua A, 10', cep: '01001000', cupom: 'vm10' }, cliTk);
  assert.strictEqual(o.s, 201);
  assert.strictEqual(o.d.subtotal, 999.8); assert.strictEqual(o.d.desconto, 99.98); assert.strictEqual(o.d.frete, 0);
  assert.strictEqual(o.d.total, 899.82); assert.strictEqual(o.d.status, 'Pago');
  assert.strictEqual((await call('GET', '/products')).d.find(p => p.id === 1).estoque, antes - 2);
  const c = await call('PATCH', `/orders/${o.d.id}/status`, { status: 'Cancelado' }, adminTk);
  assert.strictEqual(c.d.status, 'Cancelado');
  assert.strictEqual((await call('GET', '/products')).d.find(p => p.id === 1).estoque, antes);
  assert.strictEqual((await call('PATCH', `/orders/${o.d.id}/status`, { status: 'Pago' }, adminTk)).s, 409);
});

test('estoque insuficiente, tamanho inválido e frete de pedido pequeno', async () => {
  const base1 = { pagamento: 'boleto', endereco: 'Rua B, 20', cep: '01001-000' };
  assert.strictEqual((await call('POST', '/orders', { ...base1, itens: [{ id: 6, t: '40', q: 1 }] }, cliTk)).s, 409);
  assert.strictEqual((await call('POST', '/orders', { ...base1, itens: [{ id: 1, t: '99', q: 1 }] }, cliTk)).s, 400);
  const o = await call('POST', '/orders', { ...base1, itens: [{ id: 13, t: 'Único', q: 1 }] }, cliTk);
  assert.strictEqual(o.d.frete, 14.9); assert.strictEqual(o.d.status, 'Aguardando pagamento');
});

test('pedidos do cliente, relatórios e registro de ações', async () => {
  assert.ok((await call('GET', '/orders/mine', null, cliTk)).d.length >= 2);
  assert.strictEqual((await call('GET', '/orders', null, cliTk)).s, 403);
  const r = await call('GET', '/reports', null, adminTk);
  assert.ok(r.d.pedidos >= 1 && Array.isArray(r.d.porCategoria) && Array.isArray(r.d.estoqueBaixo));
  assert.ok((await call('GET', '/logs', null, adminTk)).d.length >= 3);
});

test('frete por CEP e pedido sem CEP', async () => {
  const sp = await call('GET', '/shipping/01001000');
  assert.strictEqual(sp.d.valor, 14.9); assert.strictEqual(sp.d.prazo, 2);
  const rs = await call('GET', '/shipping/90010000');
  assert.strictEqual(rs.d.valor, 24.9);
  assert.strictEqual((await call('GET', '/shipping/123')).s, 404);
  const sem = await call('POST', '/orders', { itens: [{ id: 13, t: 'Único', q: 1 }], pagamento: 'pix', endereco: 'Rua C, 30' }, cliTk);
  assert.strictEqual(sem.s, 400);
  const sul = await call('POST', '/orders', { itens: [{ id: 13, t: 'Único', q: 1 }], pagamento: 'pix', endereco: 'Rua C, 30', cep: '90010000' }, cliTk);
  assert.strictEqual(sul.d.frete, 24.9);
});

test('cupons: admin cria e desativa; cupom desativado não vale', async () => {
  assert.strictEqual((await call('GET', '/coupons', null, cliTk)).s, 403);
  const c = await call('POST', '/coupons', { codigo: 'black15', percentual: 15 }, adminTk);
  assert.strictEqual(c.s, 201); assert.strictEqual(c.d.codigo, 'BLACK15');
  assert.strictEqual((await call('POST', '/coupons', { codigo: 'BLACK15', percentual: 15 }, adminTk)).s, 409);
  assert.strictEqual((await call('POST', '/coupons', { codigo: 'X', percentual: 99 }, adminTk)).s, 400);
  assert.strictEqual((await call('GET', '/coupons/BLACK15')).s, 200);
  await call('PATCH', '/coupons/BLACK15', { ativo: false }, adminTk);
  assert.strictEqual((await call('GET', '/coupons/BLACK15')).s, 404);
  const lista = await call('GET', '/coupons', null, adminTk);
  assert.ok(lista.d.some(x => x.codigo === 'BLACK15' && x.ativo === 0));
});

test('clientes (só admin, sem senha), descrição e vendas por dia', async () => {
  assert.strictEqual((await call('GET', '/users', null, cliTk)).s, 403);
  const u = await call('GET', '/users', null, adminTk);
  assert.ok(u.d.length >= 2 && !JSON.stringify(u.d).includes('hash'));
  const maria = u.d.find(x => x.email === 'maria@x.com');
  assert.ok(maria.pedidos >= 3 && maria.gasto > 0);
  const prods = (await call('GET', '/products')).d;
  assert.ok(prods.every(p => typeof p.descricao === 'string' && p.descricao.length > 10));
  const r = await call('GET', '/reports', null, adminTk);
  assert.ok(Array.isArray(r.d.porDia) && r.d.porDia.length >= 1);
});
