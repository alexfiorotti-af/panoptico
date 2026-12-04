# Cobrança Pix/boleto + nota fiscal automática (Asaas)

```
Você ── "Gerar cobrança" ──▶ função cobranca ──▶ Asaas cria a fatura (Pix/boleto/cartão)
                                                         │ link
Cliente ◀──────────── WhatsApp / e-mail ─────────────────┘
Cliente paga ──▶ Asaas ──webhook──▶ função asaas-webhook ──▶ lançamento vira PAGO
                                                         └─▶ pede a NFS-e ──▶ NF autorizada ──▶ nº, PDF e XML no lançamento
```

- **O navegador nunca vê** a chave do Asaas nem a chave secreta do Supabase. Elas ficam no cofre do Supabase (Edge Functions → Secrets), gravadas pelo robô do GitHub.
- **Só o servidor marca "pago" e grava NF.** O banco recusa essas colunas vindas do app (permissão por coluna, testado).
- **Webhook autenticado** por token comparado em tempo constante; cada evento é registrado uma vez (`payment_events`). O Asaas entrega o mesmo aviso mais de uma vez e fora de ordem: o sistema ignora repetidos e nunca rebaixa um estado final.
- **Nunca duas notas** para o mesmo lançamento (reserva atômica no banco antes de chamar o Asaas).
- **Com cobrança emitida**, valor, moeda e cliente ficam travados (o link no Asaas não mudaria junto). Para mudar: *Cancelar cobrança* e gerar outra.
- **USD** continua com baixa manual (Asaas cobra só em reais).

Custos Asaas (conferir na sua conta): Pix e boleto R$ 1,99 por cobrança paga (R$ 0,99 nos 3 primeiros meses), NFS-e R$ 0,49, sem mensalidade. Valor mínimo por cobrança: R$ 5,00.

---

## Passo a passo (uma vez só)

### 1 · Banco
Supabase → **SQL Editor → New query** → cole `supabase/migrations/20261203000000_cobranca_nf.sql` → **Run**.
(Se ainda não rodou, rode também a `20261202000000_keepalive.sql`.)

### 2 · Conta Asaas
Comece pelo **sandbox** (ambiente de teste, conta separada em `sandbox.asaas.com`). Depois repita os passos 2, 4 e 6 na conta real.
1. **Integrações → Chaves de API → Gerar chave.** Copie e guarde só no GitHub (passo 4). Ela aparece uma vez.
2. **Notas fiscais → Configurações**: dados da empresa, regime **Simples Nacional (ME/EPP)** e emissão pelo **Emissor Nacional (NFS-e nacional)**, que é obrigatório para ME/EPP desde 01/11/2026. Siga o assistente do Asaas e o que ele pedir (inscrição municipal, credenciais ou certificado).
3. Confira **Configurações → Notificações**: o Asaas avisa o cliente por e-mail sobre a cobrança. Desligue canais pagos (SMS/WhatsApp do Asaas) se não quiser custo extra.

### 3 · Token do webhook
Invente uma senha longa só para o webhook. No PowerShell:
```powershell
[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
```

### 4 · GitHub → Settings → Secrets and variables → Actions

| Aba | Nome | Valor |
|---|---|---|
| Secrets | `SUPABASE_ACCESS_TOKEN` | supabase.com → avatar → **Account preferences → Access Tokens → Generate** |
| Secrets | `ASAAS_API_KEY` | chave do passo 2.1 |
| Secrets | `ASAAS_WEBHOOK_TOKEN` | token do passo 3 |
| Variables | `ASAAS_ENV` | `sandbox` (troque para `production` quando for usar de verdade) |
| Variables | `APP_ORIGIN` | endereço do seu app, ex.: `https://app.seudominio.com` (libera o navegador a chamar a função) |

`SUPABASE_URL` já existe (é o mesmo do deploy).

### 5 · Publicar as funções
**Actions → Funções de cobrança (Supabase) → Run workflow.** Os dois jobs ficam verdes e o último passo mostra:
```
webhook com token errado → HTTP 401
cobranca sem sessão → HTTP 401
```
A URL do webhook aparece no log e também em **Configurações → Cobrança e nota fiscal** no app:
`https://SEU-PROJETO.supabase.co/functions/v1/asaas-webhook`

### 6 · Webhook no Asaas
**Integrações → Webhooks → Adicionar**
- URL: a do passo 5
- Token de autenticação: o do passo 3
- Versão da API: v3 · Fila: ativa · E-mail para avisos de falha: o seu
- Eventos: **Cobranças** (todos os `PAYMENT_*`) e **Notas fiscais** (todos os `INVOICE_*`)

### 7 · No app
1. **Configurações → Cobrança e nota fiscal**: código do serviço, descrição do serviço municipal e alíquota de ISS (a contabilidade informa os três). Salvar.
2. Em cada cliente que vai pagar pelo Asaas: **Dados → CPF/CNPJ** (e telefone/e-mail, para o botão de WhatsApp).
3. A partir de **01/01/2027**, o Simples passa a exigir os campos da reforma tributária na NF: preencha em *Reforma tributária (JSON)*, ex.: `{"nbsCode":"…","taxSituationCode":"…","taxClassificationCode":"…","operationIndicatorCode":"…"}`.

### 8 · Teste no sandbox
1. Lance uma fatura de **R$ 5,00** para um cliente com CPF válido → abra → **Gerar cobrança Pix / boleto**.
2. No painel do sandbox do Asaas, abra essa cobrança e confirme o pagamento (o sandbox tem opção de simular).
3. Em segundos o app mostra *Pagamento recebido*, o card vai para **Recebido** e a NF fica *processando* → *NF nº…* com PDF.

### 9 · Virar a chave para produção
Conta real: passo 2 + webhook (passo 6) → no GitHub troque `ASAAS_API_KEY` pela chave de produção e `ASAAS_ENV` para `production` → rode o workflow do passo 5 de novo.

---

## Dia a dia
- Lançamento em **BRL** → abrir → **Gerar cobrança** → *Copiar link* ou *WhatsApp*.
- Pagou → baixa e NF sozinhas (aviso na tela, mesmo em outra aba do app).
- Webhook falhou ou demorou → no lançamento, **Atualizar** consulta o Asaas na hora.
- NF com erro (ex.: código de serviço errado) → corrija em Configurações → **Tentar de novo** no lançamento.
- Cliente desistiu → **Cancelar cobrança** (some do Asaas; o lançamento volta a ser editável).
- Estorno no Asaas → o lançamento volta sozinho para **Faturado**. A NF já emitida é cancelada no painel do Asaas.

## Problemas comuns

| Sintoma | Causa provável | Resolver |
|---|---|---|
| "Cobrança ainda não ativada" | funções não publicadas | passo 5 |
| "Integração Asaas não configurada" | falta `ASAAS_API_KEY` | passo 4 e rodar o passo 5 |
| "Falta rodar a migração de cobrança" | migração 004 | passo 1 |
| Pagou e não deu baixa | webhook não cadastrado, token diferente ou fila pausada no Asaas | Asaas → Webhooks → ver fila/logs; no app, **Atualizar** |
| "Cadastre um CPF/CNPJ válido" | cliente sem documento | Clientes → Dados |
| NF com erro de município/serviço | configuração fiscal | Asaas → Notas fiscais + Configurações do app |

Eventos recebidos ficam em `public.payment_events` (Supabase → Table Editor), com o resultado de cada um.

## Arquivos
- `supabase/migrations/20261203000000_cobranca_nf.sql`: colunas, eventos, permissões por coluna, trava de coerência
- `supabase/functions/_shared/asaas-core.js`: regras (testadas em `tests/asaas.test.mjs`, 43 cenários)
- `supabase/functions/cobranca`, `supabase/functions/asaas-webhook`, `supabase/config.toml`
- `.github/workflows/supabase-functions.yml`: testa, grava segredos e publica

Referências: [Asaas · notas fiscais](https://docs.asaas.com/docs/notas-fiscais) · [Asaas · webhooks](https://docs.asaas.com/docs/sobre-os-webhooks) · [Supabase · secrets das funções](https://supabase.com/docs/guides/functions/secrets)
