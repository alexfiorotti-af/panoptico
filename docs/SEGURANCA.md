# Segurança · PANÓPTICO

Modelo: **o navegador não é confiável**. Toda regra de acesso mora no banco. O front-end só desenha.

## Camadas

| # | Camada | Onde | O que garante |
|---|---|---|---|
| 1 | HTTPS + HSTS | `.htaccess` | Nada trafega em texto aberto; navegador nunca volta para http. |
| 2 | CSP estrita | `.htaccess` | `script-src 'self'`: sem script inline, sem CDN. Um XSS injetado não executa. Conexões só com `*.supabase.co`. |
| 3 | Escape de saída | `util.js → esc()` | Todo dado vindo do banco é escapado antes de virar HTML. Testado com payload `<img onerror>`. |
| 4 | Anti-clickjacking | `X-Frame-Options DENY` + `frame-ancestors 'none'` | O painel não pode ser embutido em outro site. |
| 5 | Autenticação | Supabase Auth | Cadastro público desligado. Senha forte. Sessão em `sessionStorage` (morre ao fechar a aba). |
| 6 | 2FA (TOTP) | Supabase Auth + RLS | Com "Exigir 2FA" ligado, **o banco** recusa dados a sessões sem 2FA (`aal2`). Não é só uma tela. |
| 7 | Bloqueio por inatividade | `main.js` | Após N minutos sem uso, a sessão é encerrada. |
| 8 | Row Level Security | Postgres | Cada linha pertence a uma organização. Usuário só vê/edita a própria. `anon` não vê nada. |
| 9 | Papéis | `org_members.role` | owner / admin / member / viewer. Auditoria e configurações só para owner/admin. |
| 10 | Criptografia em repouso | pgcrypto + Vault | E-mail, telefone, CPF/CNPJ/EIN e notas do cliente são cifrados com **AES-256**. A chave é gerada dentro do banco, guardada no **Supabase Vault**, e nunca sai do servidor. |
| 11 | Escrita controlada | RPC `client_upsert` | Insert/update direto em `clients` é revogado; só a função (que cifra e valida) escreve. |
| 12 | Integridade | Constraints + FKs compostas | Valores ≥ 0, moedas e estágios válidos, `created_by` não falsificável, impossível referenciar serviço/cliente de outra org. |
| 13 | Auditoria imutável | trigger `private.audit` | Toda inclusão/alteração/exclusão gera linha com autor, data e de→para. A API não consegue inserir, editar ou apagar a trilha. Campos cifrados aparecem como `[cifrado]`. |
| 14 | Funções blindadas | `SECURITY DEFINER` + `search_path = ''` | Imune a sequestro de search_path. Helpers ficam no schema `private`, que a API não expõe. |
| 15 | CSV seguro | `csvCell()` | Exportação neutraliza injeção de fórmula no Excel (`=`, `+`, `-`, `@`). |
| 16 | Segredos de cobrança fora do navegador | Edge Functions + cofre do Supabase | Chave do Asaas e token do webhook só existem no servidor. O app chama a função com a sessão do usuário; a função lê o lançamento **sob RLS + 2FA** antes de agir. CORS restrito ao domínio do app (`APP_ORIGIN`). |
| 17 | Pagamento não falsificável | permissão por coluna | O papel `authenticated` não grava `payment_*` nem `nf_*`: só o servidor. Valor/moeda/cliente travados com cobrança emitida; não se exclui lançamento com cobrança aberta. |
| 18 | Webhook blindado | `asaas-webhook` | Token comparado em tempo constante, corpo limitado, evento registrado uma vez (idempotência), links só `https://`, eventos fora de ordem não rebaixam estado final, nunca duas NFs para o mesmo lançamento. |

## "Mas a chave do Supabase fica no navegador?"

Fica a **publishable/anon key**, e ela é pública por design (vale para qualquer app Supabase). Ela só identifica o projeto; sozinha não lê nada, porque a RLS exige um usuário logado e vinculado à organização. O que **nunca** pode ir para o navegador é a `service_role`/`secret key`, e ela não aparece em nenhum arquivo deste projeto.

Por isso a URL e a chave ficam num `config.json` criado no servidor, fora do código e fora do Git: trocar de projeto Supabase ou de cliente (white-label) não exige mexer em código.

## Testes automatizados

```bash
npm run test:db     # 57 testes de segurança do banco em Postgres real (PGlite)
npm run test:asaas  # 43 cenários de cobrança/webhook/NF com Asaas simulado
npm run test:cmd    # 11 testes do terminal de lançamento
```

Cobrem: isolamento entre organizações, anon bloqueado, chave inacessível até para usuário logado, coluna cifrada ilegível, escrita direta negada, auditoria imutável e sem vazamento, 2FA obrigatório, FK cruzada, `created_by` falsificado, `logo_url` com `javascript:`.

## Chave de criptografia: cuidados

- Fica em `vault.secrets` com o nome `panoptico_data_key`. **Não apague.** Sem ela, os campos cifrados ficam irrecuperáveis.
- Os backups diários do Supabase incluem o Vault (cifrado pela chave-raiz da Supabase).
- Rotação de chave (futuro): criar `panoptico_data_key_v2`, recifrar via função administrativa, remover a v1.

## LGPD / privacidade

- Dados pessoais de clientes (contato, documento, notas) ficam cifrados.
- Exclusão: excluir o cliente remove os dados; a auditoria guarda só nomes de campos alterados, nunca o conteúdo cifrado.
- O app não usa cookies de rastreio, analytics, nem fontes ou scripts de terceiros (tudo self-hosted).

## Checklist periódico (mensal)

- [ ] Supabase → *Security Advisor* sem alertas.
- [ ] Revisar *Authentication → Users*: só quem deve.
- [ ] Revisar a trilha de *Auditoria* no app.
- [ ] Atualizar `supabase.min.js` se houver release de segurança (`npm i @supabase/supabase-js@latest` e copiar o `dist/umd/supabase.js`).
