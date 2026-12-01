import type { ClientService } from '@/lib/services'
import { isCadencePlaceholderServiceName } from '@/lib/salon/cadence-placeholder'
import { DAY_MS, DUE_SOON_DAYS, SCHEDULED_SOON_DAYS } from '@/lib/salon/constants'
import { fmtSchedule } from '@/lib/salon/format'

export type ServiceState = 'overdue' | 'due_soon' | 'ok' | 'no_cadence'

export interface EnrichedService extends ClientService {
  next_due_at: string | null
  days_until: number | null
  state: ServiceState
}

export type RecommendationType = 'overdue' | 'due_soon' | 'scheduled' | 'upsell' | 'crosssell'

export interface Recommendation {
  type: RecommendationType
  title: string
  detail: string
}

// Enriquece cada serviço com o próximo vencimento e o estado (atrasado/vencendo/ok).
// Baseline = só last_done_at real. Sem visita registrada não inventa atraso
// (nem usa created_at do sync — isso gerava "há 60 dias" falso).
export function enrichServices(services: ClientService[]): EnrichedService[] {
  const now = Date.now()
  return services.map((s) => {
    // "Atendimento" e similares = fallback Avec, não ciclo de retorno real.
    if (!s.cadence_days || isCadencePlaceholderServiceName(s.name)) {
      return { ...s, next_due_at: null, days_until: null, state: 'no_cadence' as const }
    }

    if (!s.last_done_at) {
      return { ...s, next_due_at: null, days_until: null, state: 'ok' as const }
    }

    const baseline = new Date(s.last_done_at).getTime()
    const nextDue = baseline + s.cadence_days * DAY_MS
    const daysUntil = Math.round((nextDue - now) / DAY_MS)
    const state: ServiceState =
      daysUntil < 0 ? 'overdue' : daysUntil <= DUE_SOON_DAYS ? 'due_soon' : 'ok'
    return { ...s, next_due_at: new Date(nextDue).toISOString(), days_until: daysUntil, state }
  })
}

// Gera recomendações guiadas de ação (o que fazer AGORA com esse cliente).
export function computeRecommendations(enriched: EnrichedService[]): Recommendation[] {
  const recs: Recommendation[] = []
  const has = (cat: string) => enriched.some((s) => s.category === cat)
  const now = Date.now()

  // 0) Agendamentos confirmados nos próximos N dias
  for (const s of enriched) {
    if (!s.scheduled_at) continue
    const t = new Date(s.scheduled_at).getTime()
    if (t < now) continue
    const daysUntil = Math.round((t - now) / DAY_MS)
    if (daysUntil <= SCHEDULED_SOON_DAYS) {
      recs.push({
        type: 'scheduled',
        title: `${s.name} agendado`,
        detail:
          daysUntil === 0
            ? `${fmtSchedule(s.scheduled_at)} — confirme com o cliente e prepare a equipe.`
            : `${fmtSchedule(s.scheduled_at)} — em ${daysUntil} dia(s).`,
      })
    }
  }

  // 1) Recorrências atrasadas / vencendo (prioridade máxima) — só com visita real
  for (const s of enriched) {
    if (s.state === 'overdue') {
      recs.push({
        type: 'overdue',
        title: `${s.name} atrasado`,
        detail: `Previsto há ${Math.abs(s.days_until ?? 0)} dia(s). Priorize reagendar${
          s.product ? ` e reponha ${s.product}` : ''
        }.`,
      })
    } else if (s.state === 'due_soon') {
      recs.push({
        type: 'due_soon',
        title: `${s.name} vencendo`,
        detail: `Vence em ${s.days_until} dia(s). Bom momento pra confirmar o próximo horário.`,
      })
    }
  }

  // 2) Up-sell: se faz corte e tem tratamento, encaixar o tratamento no mesmo horário
  const tratamento = enriched.find((s) => s.category === 'tratamento')
  if (has('corte') && tratamento) {
    recs.push({
      type: 'upsell',
      title: 'Up-sell no corte',
      detail: `No corte, ofereça ${tratamento.product ?? tratamento.name} — combina com a rotina do cliente.`,
    })
  }

  // 3) Cross-sell: bem-estar (massagem etc.) pra agendar junto
  const bemEstar = enriched.find((s) => s.category === 'bem_estar')
  if (bemEstar) {
    recs.push({
      type: 'crosssell',
      title: 'Cross-sell de bem-estar',
      detail: `Sugira encaixar ${bemEstar.name}${
        bemEstar.days_until !== null && bemEstar.days_until <= 14 ? ' — já está perto do ciclo.' : '.'
      }`,
    })
  }

  // 4) Cross-sell: faz corte mas não tem coloração cadastrada
  if (has('corte') && !has('coloracao')) {
    recs.push({
      type: 'crosssell',
      title: 'Oportunidade de coloração',
      detail: 'Cliente faz corte e não registra coloração — vale oferecer uma avaliação.',
    })
  }

  return recs
}

const PRIMARY_REC_ORDER: RecommendationType[] = [
  'overdue',
  'due_soon',
  'scheduled',
  'upsell',
  'crosssell',
]

/** Uma ação só para a ficha Contatos — evita repetir atraso 3×. */
export function pickPrimaryRecommendation(
  recs: Recommendation[],
): Recommendation | null {
  if (recs.length === 0) return null
  for (const type of PRIMARY_REC_ORDER) {
    const hit = recs.find((r) => r.type === type)
    if (hit) return hit
  }
  return recs[0] ?? null
}

