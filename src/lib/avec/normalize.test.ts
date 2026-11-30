import { describe, expect, it } from 'vitest'
import {
  defaultCadenceDaysForCategory,
  defaultCadenceDaysForServiceName,
  guessServiceCategory,
  isHairService,
  isNailService,
  normalize0011ReactivationRow,
  normalizeAppointmentRow,
  normalizeAttendanceRow,
  normalizeP1AcquisitionRow,
  normalizeP1OccupancyRow,
  normalizeCommission8123Row,
  normalizeCommission0029Row,
  normalizeP2ChannelRow,
  normalizePhone,
  normalizeRevenueRow,
  parseAvecDateTime,
  parseOptionalMoney,
  parseSignedOptionalMoney,
  parseServiceTempoMinutes,
} from '@/lib/avec/normalize'

describe('parseAvecDateTime', () => {
  it('interpreta hora BR como America/Sao_Paulo (não UTC do servidor)', () => {
    const iso = parseAvecDateTime('10/03/2026', '14:00')
    expect(iso).toBeTruthy()
    // 14:00 BRT = 17:00 UTC
    expect(iso).toBe('2026-03-10T17:00:00.000Z')
  })

  it('ISO sem offset também usa fuso do salão', () => {
    expect(parseAvecDateTime('2026-03-10', '14:00')).toBe('2026-03-10T17:00:00.000Z')
  })
})

describe('normalizePhone', () => {
  it('normaliza celular BR com DDD', () => {
    expect(normalizePhone('(11) 99999-8888')).toBe('+5511999998888')
  })

  it('mantém número já com código do país', () => {
    expect(normalizePhone('+5511988887777')).toBe('+5511988887777')
  })

  it('não trata +1 NANP como BR', () => {
    expect(normalizePhone('+17866224690')).toBe('+17866224690')
  })

  it('aceita 55 sem + quando já tem DDI completo', () => {
    expect(normalizePhone('5511999998888')).toBe('+5511999998888')
  })

  it('retorna null para número curto', () => {
    expect(normalizePhone('12345')).toBeNull()
  })
})

describe('parseOptionalMoney', () => {
  it('parseia valor BR (string)', () => {
    expect(parseOptionalMoney('R$ 450,00')).toBe(450)
  })

  it('parseia number puro sem tratar o ponto como separador de milhar (API Avec)', () => {
    expect(parseOptionalMoney(1234.56)).toBe(1234.56)
    expect(parseOptionalMoney(120)).toBe(120)
  })

  it('retorna null quando ausente ou inválido', () => {
    expect(parseOptionalMoney(null)).toBeNull()
    expect(parseOptionalMoney('')).toBeNull()
    expect(parseOptionalMoney(0)).toBeNull()
    expect(parseOptionalMoney(-5)).toBeNull()
  })
})

describe('parseSignedOptionalMoney', () => {
  it('aceita zero e negativos (abatimentos 8123)', () => {
    expect(parseSignedOptionalMoney(0)).toBe(0)
    expect(parseSignedOptionalMoney(-150)).toBe(-150)
    expect(parseSignedOptionalMoney('-114,12')).toBe(-114.12)
    expect(parseSignedOptionalMoney(6032.64)).toBe(6032.64)
  })

  it('ausente → null', () => {
    expect(parseSignedOptionalMoney(null)).toBeNull()
    expect(parseSignedOptionalMoney('')).toBeNull()
  })
})

describe('normalizeCommission8123Row', () => {
  it('espelha campos do fechamento líquido', () => {
    const row = normalizeCommission8123Row({
      nome: 'JEFFERSON POLICARPO DOS SANTOS',
      cargo: 'MULTIPLICADOR',
      valor_cobrado: 12000,
      desconto_assistente: -150,
      gasto_produtos: -114.12,
      descontos: -707.19,
      a_pagar: 6032.64,
      valor_casa: 4000,
      caixinha: 50,
    })
    expect(row?.name).toBe('JEFFERSON POLICARPO DOS SANTOS')
    expect(row?.assistant_discount).toBe(-150)
    expect(row?.product_spend).toBe(-114.12)
    expect(row?.net_payable).toBe(6032.64)
    expect(row?.card_fee).toBeNull()
    expect(row?.tip).toBe(50)
  })

  it('sem nome → null', () => {
    expect(normalizeCommission8123Row({ a_pagar: 100 })).toBeNull()
  })

  it('lê taxa cartão com cabeçalho Avec (espaço, acento, camelCase)', () => {
    const spaced = normalizeCommission8123Row({
      nome: 'ALISON ALVAREZ',
      'Taxa Cartão': -588.01,
    })
    expect(spaced?.card_fee).toBe(-588.01)
    const camel = normalizeCommission8123Row({
      nome: 'ALISON ALVAREZ',
      taxaCartao: '-114,12',
    })
    expect(camel?.card_fee).toBe(-114.12)
  })
})

describe('normalizeCommission0029Row', () => {
  it('espelha categoria + valor (Desconto Assistente)', () => {
    const row = normalizeCommission0029Row({
      categoria: 'Desconto Assistente',
      descricao: 'Meio a meio — Ana',
      valor: -60,
      data: '05/09/2026',
    })
    expect(row?.category).toBe('Desconto Assistente')
    expect(row?.description).toBe('Meio a meio — Ana')
    expect(row?.amount).toBe(-60)
    expect(row?.day).toBeTruthy()
  })

  it('aceita zero real e rejeita linha vazia', () => {
    expect(normalizeCommission0029Row({ categoria: 'Bônus', valor: 0 })?.amount).toBe(0)
    expect(normalizeCommission0029Row({})).toBeNull()
    expect(normalizeCommission0029Row({ foo: 1 })).toBeNull()
  })
})

describe('normalizeAppointmentRow price/professional', () => {
  it('extrai profissional e preço (string BR)', () => {
    const row = normalizeAppointmentRow({
      cliente_id: '1',
      nome_cliente: 'Ana',
      servico: 'Corte',
      data: '10/03/2026',
      hora: '14:00',
      profissional: 'Dani',
      valor: '120,00',
    })
    expect(row?.professional).toBe('Dani')
    expect(row?.price).toBe(120)
  })

  it('extrai preço quando a API manda number puro', () => {
    const row = normalizeAppointmentRow({
      cliente_id: '1',
      nome_cliente: 'Ana',
      servico: 'Corte',
      data: '10/03/2026',
      hora: '14:00',
      profissional: 'Dani',
      valor: 120.5,
    })
    expect(row?.price).toBe(120.5)
  })
})

describe('normalizeAttendanceRow price', () => {
  it('extrai preço quando presente', () => {
    const row = normalizeAttendanceRow({
      cliente_id: '1',
      nome_cliente: 'Ana',
      servico: 'Coloração',
      data: '10/03/2026',
      valor: '450,00',
      profissional: 'Walter',
    })
    expect(row?.price).toBe(450)
    expect(row?.professional).toBe('Walter')
  })

  it('lê total_visitas e ultima_visita do 0002', () => {
    const row = normalizeAttendanceRow({
      nome: 'ANA SILVIA',
      celular: '11912710555',
      total_visitas: 3,
      total_faturado: 1500,
      ultima_visita: '2026-07-24',
    })
    expect(row?.totalVisits).toBe(3)
    expect(row?.lastVisitDay).toBe('2026-07-24')
  })
})

describe('normalizeAppointmentRow 0051/0248', () => {
  it('converte hora_ini em minutos e status 0.6 → Faltou', () => {
    const row = normalizeAppointmentRow({
      salao_cliente_id: 123,
      cliente_nome: 'Maiara',
      data: '2026-07-18',
      hora_ini: 1020,
      status: 0.6,
      apelido: 'DIEGO',
      servico: 'ESCOVA - 220,00',
    })
    expect(row?.status).toBe('Faltou')
    expect(row?.professional).toBe('DIEGO')
    // 17:00 parede SP → 20:00 UTC (não depende do TZ do runner).
    expect(row?.scheduledAt).toBe('2026-07-18T20:00:00.000Z')
  })

  it('comanda/encaixe com data e sem hora ainda gera scheduledAt no dia', () => {
    const row = normalizeAppointmentRow({
      salao_cliente_id: 99,
      cliente_nome: 'Walk-in',
      data: '2026-07-29',
      status: 'Em Atendimento',
      servico: 'Corte',
    })
    expect(row?.appointmentDay).toBe('2026-07-29')
    expect(row?.scheduledAt).toBe('2026-07-29T15:00:00.000Z')
  })
})

describe('parseServiceTempoMinutes', () => {
  it('aceita minutos e hh:mm', () => {
    expect(parseServiceTempoMinutes(45)).toBe(45)
    expect(parseServiceTempoMinutes('1:30')).toBe(90)
    expect(parseServiceTempoMinutes(null)).toBeNull()
    expect(parseServiceTempoMinutes(0)).toBeNull()
  })
})

describe('isNailService', () => {
  it('reconhece manicure e pedicure', () => {
    expect(isNailService('Manicure completa')).toBe(true)
    expect(isNailService('Pedicure spa')).toBe(true)
    expect(isNailService('Blindagem de unhas')).toBe(true)
    expect(isNailService('Corte feminino')).toBe(false)
  })
})


describe('defaultCadenceDaysForCategory', () => {
  it('retorna cadências estáveis por categoria / nome', () => {
    // Fallback de categoria alinhado à tabela oficial ROM (quando o nome não casa).
    expect(defaultCadenceDaysForCategory('corte')).toBe(150)
    expect(defaultCadenceDaysForCategory('coloracao')).toBe(15)
    expect(defaultCadenceDaysForCategory('tratamento')).toBe(7)
    expect(defaultCadenceDaysForCategory('bem_estar')).toBe(7)
    expect(defaultCadenceDaysForCategory('outro')).toBe(30)
    // Nome conhecido → mapa oficial (não o fallback de categoria).
    expect(defaultCadenceDaysForServiceName('Corte feminino')).toBe(150)
    expect(defaultCadenceDaysForServiceName('Atendimento')).toBeNull()
    expect(defaultCadenceDaysForServiceName('Serviço')).toBeNull()
    expect(guessServiceCategory('Hidratação profunda')).toBe('tratamento')
  })
})

describe('isHairService', () => {
  it('reconhece corte e coloração, não unha', () => {
    expect(isHairService('Corte feminino')).toBe(true)
    expect(isHairService('Coloração completa')).toBe(true)
    expect(isHairService('Escova modelada')).toBe(true)
    expect(isHairService('Manicure completa')).toBe(false)
  })
})

describe('normalize0011ReactivationRow', () => {
  it('extrai cliente no formato Excel 0011 (Title Case)', () => {
    const row = normalize0011ReactivationRow({
      Cliente: 'GABRIELLA VASSOLER',
      'E-mail': '',
      Telefone: '',
      Celular: '11964541122',
      Sexo: 'NAO ESPECIFICADO',
      'Data ultima comanda': '13/03/2026',
      Profissional: 'Dani Mariniello',
    })
    expect(row?.name).toBe('GABRIELLA VASSOLER')
    expect(row?.lastVisit).toBe('2026-03-13')
    expect(row?.professional).toBe('Dani Mariniello')
  })

  it('extrai cliente com chaves lower/snake', () => {
    const row = normalize0011ReactivationRow({
      cliente: 'GABRIELLA VASSOLER',
      email: null,
      telefone: null,
      celular: '11964541122',
      sexo: 'NAO ESPECIFICADO',
      data_ultima_comanda: '13/03/2026',
      profissional: 'Dani Mariniello',
    })
    expect(row?.name).toBe('GABRIELLA VASSOLER')
    expect(row?.mobile).toBe('11964541122')
    expect(row?.lastVisit).toBe('2026-03-13')
    expect(row?.professional).toBe('Dani Mariniello')
  })

  it('aceita linha só com taxa', () => {
    const row = normalize0011ReactivationRow({
      profissional: 'Vitor M',
      taxa_retorno: '42%',
    })
    expect(row?.returnRate).toBeCloseTo(0.42)
    expect(row?.professional).toBe('Vitor M')
  })

  it('ignora flag retorno=1 em linha de cliente (não é taxa)', () => {
    const row = normalize0011ReactivationRow({
      Cliente: 'ANA TESTE',
      Celular: '11999990000',
      'Data ultima comanda': '10/05/2026',
      Profissional: 'Geyza Melo De Araujo',
      retorno: 1,
      taxa: 1,
      rate: '1',
    })
    expect(row?.name).toBe('ANA TESTE')
    expect(row?.returnRate).toBeNull()
  })
})

describe('normalizeP1OccupancyRow 0126', () => {
  it('lê apelido + ocupacao percentual', () => {
    const row = normalizeP1OccupancyRow({
      apelido: 'DIEGO',
      ocupacao: 67.79,
    })
    expect(row?.name).toBe('DIEGO')
    expect(row?.occupancy).toBeCloseTo(0.6779)
  })
})

describe('normalizeP1AcquisitionRow 0003', () => {
  it('usa Não informado quando canal vazio mas há clientes', () => {
    const row = normalizeP1AcquisitionRow({
      como_conheceu: null,
      qtd_clientes: 12,
    })
    expect(row).toEqual({ channel: 'Não informado', clients: 12 })
  })

  it('descarta linha sem clientes', () => {
    expect(normalizeP1AcquisitionRow({ como_conheceu: 'Instagram', qtd_clientes: 0 })).toBeNull()
  })
})

describe('normalizeP2ChannelRow 0056', () => {
  it('usa Não informado quando canal vazio mas há quantidade', () => {
    expect(normalizeP2ChannelRow({ quantidade: 40 })).toEqual({
      channel: 'Não informado',
      count: 40,
    })
  })

  it('lê tipoAgendamento', () => {
    expect(
      normalizeP2ChannelRow({ tipoAgendamento: 'Online', quantidade: 12 }),
    ).toEqual({ channel: 'Online', count: 12 })
  })
})

describe('normalizeRevenueRow 0088', () => {
  it('prioriza faturamento/comandaQtd sobre valor/total auxiliares', () => {
    const row = normalizeRevenueRow({
      faturamento: 1334,
      comandaQtd: 1,
      valor: 0.01,
      total: 0.01,
      data: '2026-07-31',
    })
    expect(row).toEqual({ day: '2026-07-31', revenue: 1334, attended: 1 })
  })
})
