import { describe, expect, it } from 'vitest'
import { pickPrimaryRecommendation, type Recommendation } from './recommendations'

describe('pickPrimaryRecommendation', () => {
  it('prioriza overdue sobre upsell', () => {
    const recs: Recommendation[] = [
      { type: 'upsell', title: 'Up', detail: 'x' },
      { type: 'overdue', title: 'Reflexo atrasado', detail: 'há 10d' },
      { type: 'due_soon', title: 'Corte vencendo', detail: 'em 3d' },
    ]
    expect(pickPrimaryRecommendation(recs)?.title).toBe('Reflexo atrasado')
  })

  it('retorna null se vazio', () => {
    expect(pickPrimaryRecommendation([])).toBeNull()
  })
})
