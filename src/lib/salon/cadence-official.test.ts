import { describe, expect, it } from 'vitest'
import {
  isOfficialNoCycleServiceName,
  matchOfficialCadenceRule,
  resolveOfficialCadenceDays,
  shouldApplyOfficialCadence,
} from './cadence-official'

describe('resolveOfficialCadenceDays', () => {
  it('aplica a tabela oficial ROM', () => {
    expect(resolveOfficialCadenceDays('REFLEXO - 1390,00')).toBe(90)
    expect(resolveOfficialCadenceDays('COLORAÇAO - 430,00')).toBe(15)
    expect(resolveOfficialCadenceDays('Abertura de fundo')).toBe(15)
    expect(resolveOfficialCadenceDays('CORTE - 380,00')).toBe(150)
    expect(resolveOfficialCadenceDays('CORTE MASCULINO - 280,00')).toBe(30)
    expect(resolveOfficialCadenceDays('ESCOVA - 250,00')).toBe(7)
    expect(resolveOfficialCadenceDays('Baby liss')).toBe(7)
    expect(resolveOfficialCadenceDays('Manicure tradicional')).toBe(7)
    expect(resolveOfficialCadenceDays('Lash lift')).toBe(60)
    expect(resolveOfficialCadenceDays('Brow lamination')).toBe(60)
    expect(resolveOfficialCadenceDays('Sobrancelha design')).toBe(15)
    expect(resolveOfficialCadenceDays('Hidratação capilar')).toBe(7)
  })

  it('Make e placeholders oficiais sem ciclo', () => {
    expect(resolveOfficialCadenceDays('Make social')).toBeNull()
    expect(resolveOfficialCadenceDays('Maquiagem noiva')).toBeNull()
    expect(isOfficialNoCycleServiceName('Make social')).toBe(true)
    expect(isOfficialNoCycleServiceName('MAKE UP NOIVA')).toBe(true)
    expect(isOfficialNoCycleServiceName('Maquiagem noiva')).toBe(true)
  })

  it('null de Make não é cadência ausente — máscara, Atendimento e desconhecido ficam de fora', () => {
    expect(isOfficialNoCycleServiceName('CORTE + MÁSCARA - 450')).toBe(false)
    expect(isOfficialNoCycleServiceName('Atendimento')).toBe(false)
    expect(isOfficialNoCycleServiceName('Pacote VIP misterioso')).toBe(false)
    expect(isOfficialNoCycleServiceName('CORTE - 380,00')).toBe(false)
  })

  it('nome desconhecido → undefined (fallback categoria)', () => {
    expect(resolveOfficialCadenceDays('Pacote VIP misterioso')).toBeUndefined()
  })
})

describe('matchOfficialCadenceRule', () => {
  it('não classifica corte genérico como masculino', () => {
    expect(matchOfficialCadenceRule('CORTE CONSULTORIA MAURI')?.id).toBe('corte_feminino')
    expect(matchOfficialCadenceRule('CORTE MASCULINO')?.id).toBe('corte_masculino')
    expect(matchOfficialCadenceRule('CORTE MASC')?.id).toBe('corte_masculino')
  })

  it('máscara no nome do corte não vira masculino', () => {
    expect(matchOfficialCadenceRule('CORTE + MÁSCARA - 450')?.id).toBe('corte_feminino')
    expect(resolveOfficialCadenceDays('CORTE + MÁSCARA - 450')).toBe(150)
  })

  it('progressiva / escova progressiva não herdam 7d de escova', () => {
    expect(matchOfficialCadenceRule('Escova progressiva')?.id).toBe('progressiva')
    expect(resolveOfficialCadenceDays('PROGRESSIVA - 680,00')).toBe(90)
    expect(resolveOfficialCadenceDays('REDUCAO PROGRESSIVA - 500,00')).toBe(90)
  })

  it('abertura antes de coloração genérica', () => {
    expect(matchOfficialCadenceRule('Abertura de fundo - 800')?.id).toBe('abertura_fundo')
  })
})

describe('shouldApplyOfficialCadence', () => {
  it('preenche null e sobrescreve legado', () => {
    expect(shouldApplyOfficialCadence(null, 90)).toBe(true)
    expect(shouldApplyOfficialCadence(30, 90)).toBe(true)
    expect(shouldApplyOfficialCadence(45, 90)).toBe(true)
    expect(shouldApplyOfficialCadence(90, 90)).toBe(false)
    expect(shouldApplyOfficialCadence(21, 90)).toBe(false)
  })

  it('zera Make quando estava no legado; já-null é no-op', () => {
    expect(shouldApplyOfficialCadence(30, null)).toBe(true)
    expect(shouldApplyOfficialCadence(null, null)).toBe(false)
  })
})
