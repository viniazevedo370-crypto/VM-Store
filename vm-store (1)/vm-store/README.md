# VM Store

E-commerce de tênis, camisetas, shorts, calças e bonés, com loja para clientes e painel de administrador.
Back-end em Node.js (API REST em JSON) com banco SQLite; front-end em HTML, CSS e JavaScript puros.

## Como rodar

Requisito: **Node.js 22.5 ou superior** (o SQLite já vem embutido no Node, não é preciso `npm install`).

```bash
node server.js          # abre em http://localhost:3000
node --test             # roda os testes automatizados
```

Se o Node reclamar do módulo `node:sqlite` (versões 22.5 a 22.12), use `node --experimental-sqlite server.js`.

Acesso inicial do administrador: `admin@vmstore.com` / `admin123`. **Troque antes de publicar**, usando as variáveis
`ADMIN_EMAIL` e `ADMIN_SENHA` na primeira execução (antes de o arquivo `vmstore.db` existir) e `JWT_SECRET` para a chave dos tokens.
Cupons de teste: `VM10` (10%) e `PROMO20` (20%). O administrador cria e desativa cupons pelo painel.
Se você já rodou uma versão anterior, o `vmstore.db` é atualizado sozinho na primeira execução, sem perder dados.

## Estrutura

```
server.js            API REST, regras de negócio, autenticação e servidor de arquivos
public/index.html    loja, carrinho, conta do cliente e painel do administrador
test/api.test.js     testes automatizados da API
vmstore.db           banco SQLite (criado na primeira execução)
```

## Requisitos funcionais

| Código | Requisito |
|---|---|
| RF01 | O visitante vê o catálogo, busca por nome ou marca e filtra por categoria |
| RF02 | O visitante cria conta e faz login |
| RF03 | O cliente monta o carrinho escolhendo tamanho e quantidade |
| RF04 | O cliente aplica cupom, vê frete e finaliza o pedido com pagamento simulado (Pix, cartão ou boleto) |
| RF05 | O cliente consulta o histórico e o status dos seus pedidos |
| RF06 | O administrador cria, edita e exclui produtos, com foto, e ajusta o estoque |
| RF07 | O administrador altera o status dos pedidos (cancelar devolve o estoque) |
| RF08 | O administrador consulta relatórios: faturamento, ticket médio, vendas por categoria, mais vendidos e estoque baixo |
| RF09 | O administrador exporta os pedidos em CSV |
| RF10 | O sistema registra as ações do administrador |
| RF11 | O cliente informa o CEP; o sistema preenche o endereço (ViaCEP) e calcula o frete por região |
| RF12 | O visitante abre a página de detalhes do produto, com descrição, tamanhos e itens parecidos |
| RF13 | O administrador cria e desativa cupons e consulta os clientes cadastrados |
| RF14 | O cadastro exige o aceite da política de privacidade (LGPD) |
| RF15 | O administrador vê as vendas por dia em gráfico |

## Requisitos não funcionais

- **Segurança:** senhas com scrypt e sal, tokens JWT (HS256) com validade de 8 horas, rotas de administrador protegidas, consultas SQL parametrizadas, limite de tentativas de login, textos escapados na tela.
- **Integridade:** o pedido roda em transação; o estoque nunca fica negativo e o preço é sempre calculado no servidor.
- **Usabilidade:** interface responsiva, com tema claro e escuro automático.
- **Portabilidade:** sem dependências externas.

## Casos de uso

- **Visitante:** ver catálogo, buscar, criar conta, entrar.
- **Cliente:** montar carrinho, aplicar cupom, finalizar pedido, ver meus pedidos.
- **Administrador:** gerenciar produtos e estoque, gerenciar pedidos, ver relatórios, ver registro de ações.

## Modelo do banco de dados (DER)

```mermaid
erDiagram
  USERS ||--o{ ORDERS : faz
  ORDERS ||--|{ ORDER_ITEMS : contem
  PRODUCTS ||--o{ ORDER_ITEMS : aparece_em
  USERS ||--o{ LOGS : gera
  USERS { int id PK
    text nome
    text email UK
    text hash
    text role }
  PRODUCTS { int id PK
    text nome
    text marca
    text cat
    real preco
    int estoque
    text tam
    text img
    text descricao }
  ORDERS { int id PK
    int user_id FK
    real subtotal
    real desconto
    real frete
    real total
    text cupom
    text pagamento
    text endereco
    text cep
    text status }
  ORDER_ITEMS { int id PK
    int order_id FK
    int product_id FK
    text tamanho
    int qtd
    real preco }
  COUPONS { text codigo PK
    int percentual
    int ativo }
  LOGS { int id PK
    int user_id
    text acao }
```

## API

Todas as respostas são JSON. Rotas marcadas com 🔒 exigem o cabeçalho `Authorization: Bearer <token>`.

| Método e rota | Acesso | Função |
|---|---|---|
| `POST /api/register` | público | Cria conta de cliente |
| `POST /api/login` | público | Devolve token e dados do usuário |
| `GET /api/products` | público | Lista produtos |
| `POST /api/products` | 🔒 admin | Cria produto |
| `PUT /api/products/:id` | 🔒 admin | Edita produto |
| `PATCH /api/products/:id/stock` | 🔒 admin | Ajusta estoque (`{"delta": -1}`) |
| `DELETE /api/products/:id` | 🔒 admin | Exclui produto sem pedidos |
| `GET /api/coupons/:codigo` | público | Valida cupom ativo |
| `GET /api/coupons` | 🔒 admin | Lista cupons |
| `POST /api/coupons` | 🔒 admin | Cria cupom (`{"codigo":"NATAL25","percentual":25}`) |
| `PATCH /api/coupons/:codigo` | 🔒 admin | Ativa ou desativa (`{"ativo":false}`) |
| `GET /api/shipping/:cep` | público | Região, valor e prazo do frete (CEP com 8 números) |
| `GET /api/users` | 🔒 admin | Clientes, com total de pedidos e gasto |
| `POST /api/orders` | 🔒 cliente | Cria pedido |
| `GET /api/orders/mine` | 🔒 cliente | Pedidos do cliente |
| `GET /api/orders` | 🔒 admin | Todos os pedidos |
| `PATCH /api/orders/:id/status` | 🔒 admin | Muda o status |
| `GET /api/reports` | 🔒 admin | Dados dos relatórios |
| `GET /api/logs` | 🔒 admin | Registro de ações |

Status do pedido: Aguardando pagamento, Pago, Enviado, Entregue, Cancelado.
Regras: o frete depende da região do CEP (de R$ 14,90 a R$ 39,90, prazo de 2 a 8 dias úteis) e é grátis para subtotal a partir de R$ 300; o pedido exige CEP válido; pedidos pagos por Pix ou cartão entram como "Pago" e boleto como "Aguardando pagamento".

## Limitações conhecidas e próximos passos

- O pagamento é simulado; para vender de verdade seria preciso integrar um gateway (Mercado Pago, Stripe etc.).
- O frete usa uma tabela por região (primeiro dígito do CEP). Para valores reais, seria preciso integrar os Correios ou uma transportadora.
- Para publicar na internet, use HTTPS, troque `JWT_SECRET` e a senha do administrador, e considere PostgreSQL no lugar do SQLite.
- Ainda não há recuperação de senha, avaliações de produtos, lista de favoritos nem várias fotos por produto.
- O preenchimento automático do endereço usa a API pública ViaCEP e precisa de internet; sem ela, o cliente digita o endereço.
- LGPD: antes de coletar dados reais, inclua política de privacidade e consentimento no cadastro.
