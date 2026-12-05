<p align="center">
  <img src="public/assets/img/logo-256.png" width="104" alt="Panóptico">
</p>

<h1 align="center">Panóptico</h1>

<p align="center">
  <b>Painel open source de clientes e faturas, do primeiro contato ao dinheiro na conta.</b><br>
  Cobrança Pix/boleto e NFS-e automáticas pelo Asaas · Supabase com RLS, criptografia e 2FA · sem build, sem framework.
</p>

<p align="center">
  <a href="https://alexfiorotti-af.github.io/panoptico/"><b>▶ Abrir a demo</b></a> ·
  <a href="docs/DEPLOY.md">Instalar</a> ·
  <a href="https://github.com/alexfiorotti-af/panoptico/issues/new?template=versao-hospedada.yml">☁️ Quero a versão hospedada</a> ·
  <a href="#in-english">English</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licença AGPL-3.0" src="https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-FD5917"></a>
  <a href="https://github.com/alexfiorotti-af/panoptico/actions/workflows/deploy.yml"><img alt="Testes" src="https://github.com/alexfiorotti-af/panoptico/actions/workflows/deploy.yml/badge.svg"></a>
  <img alt="127 testes" src="https://img.shields.io/badge/testes-127-00C0FF">
  <img alt="Brasil primeiro" src="https://img.shields.io/badge/feito%20para-Brasil-00E070">
</p>

![Visão geral do Panóptico](docs/img/painel.jpg)

> A demo roda inteira no seu navegador, com **dados fictícios** e sem servidor: nada do que você digitar é salvo ou enviado.

## Para quem é

Freelancers, MEIs, agências e empresas de serviço que hoje controlam faturas em planilha e querem:

- **Ver tudo num painel**: oportunidades, orçamentos enviados, previsto, a faturar, faturado e recebido, com filtros por período, serviço e origem do cliente.
- **Cobrar sem trabalho manual**: um clique gera o link Pix/boleto/cartão; quando o cliente paga, o lançamento vira *Recebido* e a **nota fiscal sai sozinha**.
- **Dados protegidos de verdade**: regra de acesso no banco, documentos do cliente cifrados, 2FA obrigatório e auditoria que ninguém apaga.

## O que tem

| | |
|---|---|
| **Funil de receita** | Oportunidade → Orçamento → Previsto → A faturar → Faturado → Recebido (e Perdido). Arraste os cards no fluxo. |
| **Terminal em português** | `fatura 1500 site Padaria Aurora vence 20/11` · `fatura 197 manutenção Padaria Aurora mensal 12x` cria a série de 12 faturas. |
| **Cobrança + NFS-e (Asaas)** | Link de pagamento, botão de WhatsApp, baixa automática por webhook, NF nacional com nº, PDF e XML no lançamento. |
| **Duas moedas** | BRL e USD consolidados pelo câmbio que você define. |
| **Recorrência e séries** | Mensal/anual e faturas parceladas (até 60 meses), com edição "desta em diante". |
| **Sinais** | Faturas vencidas, itens parados, dependência de um só cliente, ritmo da meta anual. |
| **White-label** | Nome, slogan, logo e cores por organização. Multiempresa desde o banco. |
| **Tempo real** | Lançou no celular, o painel do computador atualiza. Aviso na tela quando um cliente paga. |

<table>
<tr>
<td width="62%"><img src="docs/img/cobranca.jpg" alt="Cobrança Asaas dentro do lançamento"></td>
<td width="38%"><img src="docs/img/mobile.jpg" alt="Panóptico no celular"></td>
</tr>
</table>

## Segurança

O navegador **não é confiável**: ele só desenha. Toda regra mora no Postgres.

- **Row Level Security** em todas as tabelas: cada organização só enxerga a própria linha.
- **AES-256** (pgcrypto + Supabase Vault) em e-mail, telefone, CPF/CNPJ e notas do cliente; a chave nunca sai do banco.
- **2FA (TOTP) imposto pelo banco**, não só pela tela. Bloqueio por inatividade.
- **Auditoria imutável** de toda alteração, com autor e de→para.
- **Pagamento não falsificável**: só o servidor grava "pago" e dados da NF (permissão por coluna). Chave do Asaas e token do webhook ficam só no cofre do Supabase.
- **CSP estrita** (`script-src 'self'`), HSTS, sem CDN, saída sempre escapada.

Detalhes em [`docs/SEGURANCA.md`](docs/SEGURANCA.md). Achou uma falha? Veja [`SECURITY.md`](SECURITY.md) (canal privado).

## Começar

**1 · Ver funcionando** → [demo online](https://alexfiorotti-af.github.io/panoptico/) ou localmente:

```bash
git clone https://github.com/alexfiorotti-af/panoptico.git
cd panoptico && npm ci
npm test       # 127 testes: banco (Postgres real via PGlite), Asaas simulado, séries, terminal
npm run demo   # abre o modo demo em http://localhost:3000
```

**2 · Instalar para usar de verdade** (Supabase grátis + qualquer hospedagem estática com HTTPS) → [`docs/DEPLOY.md`](docs/DEPLOY.md)

**3 · Ligar cobrança e nota fiscal** (Asaas) → [`docs/COBRANCA-NF.md`](docs/COBRANCA-NF.md)

## Como é feito

```
public/                    app estático: HTML + CSS + JavaScript em módulos (sem build)
  assets/js/store.js       SupabaseStore (produção) e DemoStore (demo) com a mesma interface
  assets/js/metrics.js     métricas em funções puras
supabase/
  migrations/              banco, RLS, criptografia, auditoria, cobrança/NF
  functions/               Edge Functions: cobranca e asaas-webhook (Deno)
  tests/                   testes de segurança do banco
tests/                     Asaas simulado, séries e terminal
.github/workflows/         testes, deploy por FTP, funções, demo no Pages, CodeQL, CLA
```

Stack: **Supabase** (Postgres, Auth, Vault, Realtime, Edge Functions) · **Asaas** (Pix, boleto, cartão, NFS-e) · JavaScript puro · GitHub Actions.

## Roadmap

Stripe para clientes no exterior, régua de cobrança no WhatsApp, recorrência automática com `pg_cron`, câmbio PTAX diário e um analista com IA no terminal. Visão completa em [`docs/ROADMAP.md`](docs/ROADMAP.md).

## ☁️ Versão hospedada

Não quer configurar Supabase, GitHub e hospedagem? Estamos avaliando o **Panóptico Cloud**: pronto para usar, com atualizações e backups.
👉 [Entre na lista de espera](https://github.com/alexfiorotti-af/panoptico/issues/new?template=versao-hospedada.yml) (leva 1 minuto; suas respostas definem preço e prioridades).

Agências e contadores que querem o Panóptico com a própria marca para os clientes: abra uma [discussão](https://github.com/alexfiorotti-af/panoptico/discussions).

## Contribuir

Correções, testes, documentação e ideias são bem-vindos. Leia o [`CONTRIBUTING.md`](CONTRIBUTING.md). Todo pull request precisa do aceite do [CLA](CLA.md) (uma caixa no modelo do PR).

## Licença

[GNU AGPL-3.0](LICENSE). Use, estude, modifique e rode para sua empresa à vontade. Se oferecer uma versão modificada como serviço para terceiros, publique o código das suas alterações sob a mesma licença. O nome e o logo seguem o [`TRADEMARK.md`](TRADEMARK.md). Componentes de terceiros em [`NOTICE.md`](NOTICE.md).

Criado por **Alex Fiorotti** · AF Tecnologia e Marketing.

---

## In English

**Panóptico** is an open-source client and invoice dashboard built for Brazilian service businesses: a full revenue funnel (lead → quote → forecast → to invoice → invoiced → paid), one-click **Pix/boleto charges and automatic NFS-e (Brazilian service invoices) through Asaas**, BRL + USD in one view, and a natural-language command bar.

Security comes first: Postgres Row Level Security, AES-256 field encryption with Supabase Vault, database-enforced TOTP 2FA, an append-only audit log, column-level grants so only the server can mark invoices as paid, and a strict CSP. No build step and no framework: plain JavaScript modules.

- **Live demo** (fake data, runs fully in your browser): https://alexfiorotti-af.github.io/panoptico/
- **Self-hosting**: Supabase (free tier) + any static host with HTTPS. See `docs/DEPLOY.md` (Portuguese).
- **Tests**: `npm ci && npm test` (127 tests, including database security tests on real Postgres via PGlite).
- **License**: AGPL-3.0. Contributions require accepting the CLA (`CLA.md`, checkbox in the PR template).

The UI and docs are in Brazilian Portuguese. Translations are welcome.
