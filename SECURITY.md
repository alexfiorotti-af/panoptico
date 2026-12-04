# Política de segurança

O Panóptico guarda dados financeiros e documentos (CPF/CNPJ) de clientes. Falhas de segurança são tratadas com prioridade máxima.

## Como reportar uma vulnerabilidade

**Não abra issue pública.** Use o canal privado do GitHub:

👉 **[Reportar vulnerabilidade](https://github.com/alexfiorotti-af/panoptico/security/advisories/new)** (aba *Security → Report a vulnerability*)

Inclua, se possível: versão/commit, passo a passo para reproduzir, impacto esperado e sugestão de correção.

| Etapa | Prazo-alvo |
|---|---|
| Confirmação de recebimento | até 3 dias úteis |
| Avaliação inicial e severidade | até 7 dias úteis |
| Correção de falha crítica/alta | o quanto antes, com aviso público depois do conserto |

Agradecemos (com crédito, se você quiser) a quem reportar de forma responsável. Não há programa de recompensa em dinheiro.

## Escopo

Dentro: código deste repositório (app, migrações SQL, funções do Supabase, workflows).
Fora: instalações de terceiros mal configuradas, a demo pública (dados fictícios, sem backend), serviços externos (Supabase, Asaas, GitHub).

## Versões suportadas

Só a última versão da branch `main` recebe correções.

## Para quem instala o Panóptico

Você é o responsável pelos dados da sua instalação (controlador, na LGPD). Siga o checklist de `docs/DEPLOY.md` (seção *Checagem de segurança*) e leia `docs/SEGURANCA.md`. Nunca coloque a `secret`/`service_role` do Supabase no navegador, no `config.json` ou no Git.
