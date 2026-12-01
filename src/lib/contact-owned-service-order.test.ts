import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  OFFICIAL_NO_CYCLE_KEY_INCLUDES,
  OFFICIAL_NO_CYCLE_KEY_WORDS,
  isOfficialNoCycleServiceName,
} from '@/lib/salon/cadence-official'

const sqlMock = vi.fn()

vi.mock('@/lib/db', () => ({
  getSql: () => sqlMock,
}))

function isHelperCall(first: unknown): first is unknown[] {
  return Array.isArray(first) && !Object.prototype.hasOwnProperty.call(first, 'raw')
}

function queryText(calls: unknown[][]): string {
  return calls
    .map((call) => (Array.isArray(call[0]) ? (call[0] as string[]).join(' ') : ''))
    .join('\n')
}

describe('listContactsOwnedByIds — ordem do filtro por serviço', () => {
  beforeEach(() => {
    sqlMock.mockReset()
    sqlMock.mockImplementation((first: unknown) => {
      if (isHelperCall(first)) return first
      const text = Array.isArray(first) ? (first as string[]).join(' ') : ''
      if (text.includes('from client_services')) return Promise.resolve([])
      if (text.includes('from contacts')) {
        return Promise.resolve([
          { id: 'ana', name: 'Ana' },
          { id: 'zanetti', name: 'Zanetti' },
        ])
      }
      return Promise.resolve([])
    })
  })

  it('orderBy name + limit corta quem está no fim do alfabeto', async () => {
    const { listContactsOwnedByIds } = await import('@/lib/contact-summary')
    const page = await listContactsOwnedByIds(['zanetti', 'ana'], {
      limit: 1,
      orderBy: 'name',
    })
    expect(page.total).toBe(2)
    expect(page.items.map((row) => row.id)).toEqual(['ana'])
  })

  it('orderBy ids respeita a última visita (mais recente primeiro) antes do limit', async () => {
    const { listContactsOwnedByIds } = await import('@/lib/contact-summary')
    const page = await listContactsOwnedByIds(['zanetti', 'ana'], {
      limit: 1,
      orderBy: 'ids',
    })
    expect(page.total).toBe(2)
    expect(page.items.map((row) => row.id)).toEqual(['zanetti'])
  })
})

describe('Sem ritmo — Make sem ciclo', () => {
  beforeEach(() => {
    sqlMock.mockReset()
    sqlMock.mockImplementation((first: unknown) => {
      if (isHelperCall(first)) return first
      const text = Array.isArray(first) ? (first as string[]).join(' ') : ''
      if (text.includes('count(*)')) return Promise.resolve([{ n: 0 }])
      return Promise.resolve([])
    })
  })

  it('exclui visita que é só Make e mantém o placeholder Atendimento', async () => {
    const { countContactsWithoutCadence, listContactsWithoutCadence } = await import(
      '@/lib/contact-summary'
    )
    await countContactsWithoutCadence()
    await countContactsWithoutCadence({ contactIds: ['c1'] })
    await listContactsWithoutCadence()
    await listContactsWithoutCadence({ contactIds: ['c1'] })

    const texto = queryText(sqlMock.mock.calls as unknown[][])
    for (const part of OFFICIAL_NO_CYCLE_KEY_INCLUDES) {
      expect(texto).toContain(part)
    }
    for (const word of OFFICIAL_NO_CYCLE_KEY_WORDS) {
      expect(texto).toContain(`(^| )${word}( |$)`)
    }
    expect(texto).toContain("not in ('atendimento'")
    // count, count(ids), list (count+lista), list(ids) — cada um carrega o predicado.
    expect(texto.split('maquiagem').length - 1).toBe(6)
    expect(texto.split('(^| )make( |$)').length - 1).toBe(6)
  })
})

/** Espelha o `translate` + `regexp_replace` de `sqlExistsVisitNeedingCadence`. */
function sqlStyleNoCycle(name: string): boolean {
  const from = 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ'
  const to = 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'
  let folded = ''
  for (const ch of name.trim()) {
    const at = from.indexOf(ch)
    folded += at >= 0 ? to[at]! : ch
  }
  const key = folded
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  if (new RegExp(`(^| )make( |$)`).test(key)) return true
  return OFFICIAL_NO_CYCLE_KEY_INCLUDES.some((part) => key.includes(part))
}

describe('predicado SQL de Make acompanha a tabela oficial', () => {
  it('casa os mesmos nomes que isOfficialNoCycleServiceName', () => {
    const samples = [
      'Make social',
      'MAKE - 180,00',
      'Maquiagem noiva',
      'MAKE UP NOIVA',
      'makeup social',
      'CORTE + MÁSCARA - 450',
      'Atendimento',
      'Escova progressiva',
      'remake',
      'CORTE - 380,00',
    ]
    for (const name of samples) {
      expect(sqlStyleNoCycle(name), name).toBe(isOfficialNoCycleServiceName(name))
    }
  })
})
