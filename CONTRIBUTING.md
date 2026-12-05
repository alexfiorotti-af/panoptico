# Como contribuir

Obrigado por querer melhorar o Panóptico! Toda ajuda conta: código, testes, documentação, tradução, relato de bug.

## Antes de começar

1. Procure nas [issues](https://github.com/alexfiorotti-af/panoptico/issues) se o assunto já existe.
2. Para mudanças grandes, abra uma issue primeiro e combine a abordagem.
3. Falha de segurança **não** vai em issue: veja `SECURITY.md`.

## Rodando localmente

```bash
git clone https://github.com/alexfiorotti-af/panoptico.git
cd panoptico
npm ci
npm test          # banco (PGlite), Asaas simulado, séries e terminal
npm run demo      # abre o app em modo demo (sem banco, dados fictícios)
```

O front-end é JavaScript puro em módulos, **sem build**. Edite `public/assets/js/*.js` e recarregue a página.

## Regras da casa

- **Segurança primeiro.** Nada de segredo no navegador. Regra de acesso mora no banco (RLS), não na tela. Todo dado do banco passa por `esc()` antes de virar HTML.
- **Mudou o banco?** Crie uma migração nova em `supabase/migrations/` (idempotente: pode rodar duas vezes) e testes em `supabase/tests/run_tests.mjs`.
- **Mudou regra de negócio?** Teste junto. PR sem teste para lógica nova volta.
- **Sem dependência nova** no front sem conversar antes (a CSP é `script-src 'self'`).
- Textos da interface em português do Brasil, simples e diretos.
- Nunca use dados reais de clientes em testes, prints ou issues.

## Pull request

1. Faça um fork e crie uma branch (`feat/minha-melhoria`, `fix/bug-x`).
2. `npm test` precisa passar.
3. Descreva o quê e o porquê no PR (o modelo já pede).
4. **Assine o CLA**: leia o [`CLA.md`](CLA.md) e marque a caixa de aceite no modelo do PR (ou comente a frase do fim do CLA). PR sem aceite não é revisado.

### Por que um CLA?

Você continua dono do que escreveu. O CLA só permite que o projeto distribua sua contribuição sob a AGPL-3.0 **e** sob licenças comerciais (por exemplo, para a versão hospedada). Isso mantém o projeto sustentável e aberto ao mesmo tempo.

## Código de conduta

Ao participar, você concorda com o [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
