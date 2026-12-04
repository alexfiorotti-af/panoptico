# Deploy · colocando o Panóptico no ar

> Exemplo com **Supabase (grátis)** + **hospedagem estática com FTP (ex.: Hostinger)** + **GitHub Actions**. Troque `app.seudominio.com` pelo seu domínio.
>
> Outras hospedagens estáticas com HTTPS (Netlify, Cloudflare Pages, Vercel) também servem: publique a pasta `public/`, crie o `config.json` e copie os cabeçalhos de segurança do `public/.htaccess` para o formato da plataforma.

```
Você ──git push──▶ GitHub Actions ──(127 testes ok)──▶ FTPS ──▶ Hostinger (public/ + .htaccess)
                                                               │
Navegador ──HTTPS──────────────────────────────────────────────┘──HTTPS/WSS──▶ Supabase
```

## 1 · Supabase
1. **New project** → nome `panoptico` → região **South America (São Paulo)** → senha do banco forte (guarde; não vai no app).
2. **SQL Editor → New query** → cole `supabase/migrations/20261108000000_panoptico_v1.sql` → **Run** → "Success. No rows returned".
3. **Authentication → Sign In / Providers**: desligue **Allow new users to sign up**. Em **Email**: deixe **Confirm email** ligado e senha mínima de **12** caracteres.
4. **Authentication → Users → Add user → Create new user**: seu e-mail + senha forte + **Auto Confirm User**.
5. **Authentication → URL Configuration**: Site URL `https://app.seudominio.com` · Redirect URLs `https://app.seudominio.com/**`.
6. **Settings → API Keys** (ou botão **Connect**): copie **Project URL** e **Publishable key** (`sb_publishable_…`).
   ⚠️ Nunca use a **secret key** (`sb_secret_…`) nem a `service_role`. O script de deploy recusa essas chaves.

## 2 · Hospedagem (exemplo: Hostinger)
1. Apague qualquer registro **A** `control` criado à mão no DNS (ele bloqueia a criação do site).
2. **Sites → Adicionar site → Site vazio → Usar domínio existente** → `app.seudominio.com`. A Hostinger cria `domains/app.seudominio.com/public_html`, o DNS e o SSL.
   > Só um registro A não basta: sem site cadastrado com esse nome, o servidor responde com página padrão e o SSL não sai.
3. **Segurança → SSL**: confirme o certificado de `app.seudominio.com` como **Ativo**.
4. **Sites → app.seudominio.com → Arquivos → Contas FTP** → criar conta dedicada (ex.: `deploy`) com diretório **`/public_html`**. Anote host, usuário completo (ex.: `u123456789.deploy`) e senha.

## 3 · GitHub (deploy automático)
Repositório → **Settings → Secrets and variables → Actions**

| Aba | Nome | Valor |
|---|---|---|
| Secrets | `SUPABASE_URL` | `https://xxxx.supabase.co` |
| Secrets | `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
| Secrets | `FTP_SERVER` | host FTP da Hostinger (ex.: `ftp.seudominio.com` ou o IP) |
| Secrets | `FTP_USERNAME` | usuário da conta FTP dedicada |
| Secrets | `FTP_PASSWORD` | senha da conta FTP |
| Variables *(ou Secrets)* | `DEPLOY_ENABLED` | `true` |
| *(não criar)* | `FTP_SERVER_DIR` | desnecessário com conta FTP presa à pasta. Caminho `/home/…` é ignorado |
| Variables *(opcional)* | `FTP_PROTOCOL` | `ftp` apenas se o FTPS falhar (menos seguro) |

O robô aceita os interruptores em **Variables** ou **Secrets**, limpa o host (`ftp://1.2.3.4/` → `1.2.3.4`) e **confere o destino antes de enviar**: se a pasta tiver `package.json`, `wp-config.php`, `public_html` etc., o deploy é cancelado sem tocar em nada.

Depois: **Actions → Testes e deploy → Run workflow**. Os dois jobs devem ficar verdes.

**Plano B (manual):** baixe o artefato `panoptico-public` da execução do Actions (ou o zip entregue), envie o conteúdo para a pasta do subdomínio no Gerenciador de Arquivos e crie o `config.json` à mão (modelo: `public/config.example.json`).

## 4 · Primeiro acesso
1. `https://app.seudominio.com` → entre com o usuário criado.
2. **Configurações → Financeiro**: meta anual e câmbio USD→BRL.
3. **Configurações → Segurança → Verificar status do 2FA → Ativar 2FA** → escaneie o QR → confirme o código → ligue **Exigir verificação em 2 etapas** → Salvar.
4. Primeiro lançamento no terminal: `fatura 1500 site Nome do Cliente vence 20/11`.

## 5 · Checagem de segurança
- [ ] `https://app.seudominio.com/supabase/` → **403**
- [ ] `http://…` redireciona para `https://…`
- [ ] securityheaders.com → nota **A** ou **A+**
- [ ] Aba anônima → tela de acesso restrito, nenhum dado
- [ ] Supabase → **Advisors → Security Advisor** sem alertas críticos

## 6 · Dia a dia
- Mudou código → `git add . && git commit -m "…" && git push` → publica sozinho.
- Migração nova (`supabase/migrations/…`) → rodar no SQL Editor **antes** do push.

## Cobrança Pix/boleto + NF automática
Passo a passo completo em **`docs/COBRANCA-NF.md`** (migração 004, conta Asaas, secrets, workflow "Funções de cobrança" e webhook).

## Supabase gratuito pausa após 7 dias sem uso
Sintoma: a tela de login abre, mas entrar falha ("Servidor indisponível").
- **Prevenção:** o robô `.github/workflows/keepalive.yml` chama `public.keepalive()` a cada 2 dias (só devolve a hora do banco). Requer a migração `supabase/migrations/20261202000000_keepalive.sql` rodada uma vez no SQL Editor.
- **Se pausar mesmo assim:** Supabase → projeto → **Restore project**. Leva alguns minutos; os dados são mantidos.
- **Alarme:** se o robô falhar, o GitHub envia e-mail. O GitHub desativa robôs agendados após 60 dias sem nenhum commit no repositório: se receber esse aviso, reative em Actions → Manter banco ativo → Enable.
- **Solução definitiva:** plano Pro do Supabase (não pausa e tem backups diários).

## Emergência: perdi o celular do 2FA
No Supabase → **SQL Editor** (o painel do Supabase tem login próprio):
```sql
update public.org_settings set require_mfa = false;
delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'SEU-EMAIL');
```
Entre de novo e cadastre um autenticador novo.
