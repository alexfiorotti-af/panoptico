# Visão tecnológica · PANÓPTICO

> Hoje: um painel para você enxergar a receita inteira, do primeiro contato ao dinheiro na conta.
> Amanhã: um sistema que **vigia o fluxo sozinho** e só te chama quando algo sai do trilho.

O nome não é decoração. O panóptico é a torre de onde se vê tudo sem ser visto. Aqui, a torre é você olhando seu caixa; e, na fase seguinte, é o próprio sistema observando os sinais e agindo antes de você perceber.

## Fase 1 · Controle ✅

- Ciclo completo: **Oportunidade → Orçamento → Previsto → A faturar → Faturado → Recebido** (e Perdido).
- Visão macro com filtros por período, serviço e origem; duas moedas (BRL/USD) consolidadas pelo câmbio.
- Terminal em linguagem natural: `fatura 1500 site Padaria Aurora vence 20/11`.
- Projeção ponderada (valor × probabilidade) + recorrência mensal (MRR).
- Sinais automáticos: faturas vencidas, itens a faturar atrasados, orçamentos parados, dependência de um único cliente.
- Segurança de produção desde o dia 1 (ver `docs/SEGURANCA.md`).

## Fase 2 · Automação (o painel começa a agir)

| Integração | O que acontece | Como |
|---|---|---|
| ✅ **Pix / boleto / cartão (Asaas)** | Botão no lançamento gera o link; pagamento confirmado move o card para *Recebido* sozinho. | Pronto · `docs/COBRANCA-NF.md`. |
| ✅ **NFS-e (Asaas, emissor nacional)** | Ao pagar, a nota é pedida; nº, PDF e XML voltam para o lançamento. | Pronto · mesmo webhook. |
| **Stripe** (EUA) | Mesmo fluxo para clientes em USD. | Edge Function de webhook com verificação de assinatura. |
| **Régua de cobrança no WhatsApp** | D-3 lembrete, D0 vencimento, D+3 cobrança. Você só vê quem não pagou depois disso. | WhatsApp Business Cloud API ou Edge Function + `pg_cron`. |
| **Recorrência automática** | Dia X de cada mês, as manutenções (ex.: R$ 197) viram fatura sozinhas. | `pg_cron` no Supabase. |
| **Câmbio diário** | USD→BRL atualizado pela PTAX do Banco Central. | `pg_cron` + API pública do BCB. |
| **Leads do seu site** | Formulário do site cria uma *Oportunidade* com origem preenchida. | Webhook autenticado → Edge Function. |
| **Meta Ads** | Custo de aquisição por origem → **CAC, LTV e LTV/CAC** por cidade e serviço. | Conector Meta Ads ou Supermetrics. |

## Fase 3 · Inteligência (o terminal vira analista)

- **Comandos complexos com IA**: "quanto Newark me deu este trimestre comparado ao anterior?" ou "crie as faturas de manutenção de dezembro". Claude via Edge Function, sem chave no navegador.
- **Briefing semanal** no WhatsApp/e-mail: o que entrou, o que venceu, quem cobrar, previsão do mês.
- **Follow-up sugerido**: para cada orçamento parado, um rascunho de mensagem no tom certo.
- **Detecção de anomalia**: queda de recorrência, cliente que atrasou pela 1ª vez, serviço perdendo margem.
- **Previsão de caixa** de 90 dias com intervalo de confiança.

## Fase 4 · White-label / SaaS

O banco **já nasce multi-tenant**: `orgs`, `org_members` com papéis, `org_settings` com marca, cores, logo, moeda e meta. Cada organização é isolada pela RLS. Falta:

1. Convite de membros (RPC `invite_member` + e-mail).
2. Cobrança da assinatura (Stripe Billing) e limites por plano.
3. Upload da logo no Supabase Storage (com política por org).
4. Subdomínio por cliente (`cliente.seudominio.app`) ou domínio próprio do cliente.
5. Onboarding guiado, termos de uso e política de privacidade (LGPD).
6. Trocar `brand_owner` para "um produto da …" de quem revender, ou esconder.

**Encaixe natural**: todo nicho de serviços (estúdios, consultórios, escritórios, agências) precisa de "quem me deve, quanto entra, de onde vem o cliente". O mesmo motor serve a todos; muda o catálogo de serviços e o vocabulário.

## Decisões técnicas que preparam isso

- **Sem build, sem framework**: o front é JS puro em módulos. Qualquer hospedagem estática serve, e a superfície de ataque é mínima.
- **Store com interface única** (`SupabaseStore` / `DemoStore`): trocar de backend ou ligar um modo offline não toca nas telas.
- **Métricas em função pura** (`metrics.js`): dá para mover o cálculo para uma RPC no banco quando o volume crescer, sem mudar a interface.
- **Realtime já ligado**: lançou no celular, o painel do computador atualiza sozinho.
