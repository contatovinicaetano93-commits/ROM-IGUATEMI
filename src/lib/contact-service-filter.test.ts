import { beforeEach, describe, expect, it, vi } from 'vitest'

const sqlMock = vi.fn()

vi.mock('@/lib/db', () => ({
  getSql: () => sqlMock,
}))

function isHelperCall(first: unknown): first is unknown[] {
  return Array.isArray(first) && !Object.prototype.hasOwnProperty.call(first, 'raw')
}

describe('mapContactsByServiceLastDone — escopo do profissional', () => {
  beforeEach(() => {
    sqlMock.mockReset()
    sqlMock.mockImplementation((first: unknown) => {
      if (isHelperCall(first)) return first
      return Promise.resolve([])
    })
  })

  it('lista vazia não consulta a base sem filtro de profissional', async () => {
    const { mapContactsByServiceLastDone } = await import('@/lib/contact-service-filter')
    const map = await mapContactsByServiceLastDone(['c1'], {
      serviceFamily: 'corte',
      professionalNameVariants: [],
    })
    expect(map.size).toBe(0)
    expect(sqlMock).not.toHaveBeenCalled()
  })

  it('nome combinado da Avec entra no IN (não é descartado)', async () => {
    const { mapContactsByServiceLastDone } = await import('@/lib/contact-service-filter')
    await mapContactsByServiceLastDone(['c1'], {
      serviceFamily: 'corte',
      professionalNameVariants: ['ALINE,ROMEU FELIPE', 'ROMEU FELIPE'],
    })
    const helpers = sqlMock.mock.calls
      .filter((call) => isHelperCall(call[0]))
      .map((call) => call[0])
    expect(helpers).toContainEqual(['ALINE,ROMEU FELIPE', 'ROMEU FELIPE'])
    const texto = sqlMock.mock.calls
      .map((call) => (Array.isArray(call[0]) ? (call[0] as string[]).join(' ') : ''))
      .join('\n')
    expect(texto).toContain('professional_name')
  })

  it('null mantém o ramo sem filtro de profissional', async () => {
    const { mapContactsByServiceLastDone } = await import('@/lib/contact-service-filter')
    await mapContactsByServiceLastDone(['c1'], {
      serviceFamily: 'corte',
      professionalNameVariants: null,
    })
    const texto = sqlMock.mock.calls
      .map((call) => (Array.isArray(call[0]) ? (call[0] as string[]).join(' ') : ''))
      .join('\n')
    expect(texto).not.toContain('professional_name')
    expect(sqlMock).toHaveBeenCalled()
  })
})

describe('listServiceFamilyOptions — escopo do profissional', () => {
  beforeEach(() => {
    sqlMock.mockReset()
    sqlMock.mockImplementation((first: unknown) => {
      if (isHelperCall(first)) return first
      return Promise.resolve([])
    })
  })

  it('variantes vazias não listam serviço de outro profissional', async () => {
    const { listServiceFamilyOptions } = await import('@/lib/contact-service-filter')
    await expect(
      listServiceFamilyOptions({ contactIds: ['c1'], professionalNameVariants: [] }),
    ).resolves.toEqual([])
    expect(sqlMock).not.toHaveBeenCalled()
  })
})
