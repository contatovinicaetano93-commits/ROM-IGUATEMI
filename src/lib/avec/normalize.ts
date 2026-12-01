import { createHash } from 'crypto'
import { isCadencePlaceholderServiceName } from '@/lib/salon/cadence-placeholder'
import { resolveOfficialCadenceDays } from '@/lib/salon/cadence-official'
import { toSalonDateIso } from '@/lib/salon/format'

export { isCadencePlaceholderServiceName } from '@/lib/salon/cadence-placeholder'

// Normalização defensiva — colunas dos relatórios Avec variam por unidade/versão.

function pick(row: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = row[k]
    if (v === null || v === undefined) continue
    const s = String(v).trim()
    if (s) return s
  }
  // Fallback case-insensitive (Excel/export Avec às vezes manda "Cliente", "E-mail")
  const lowerMap = new Map<string, unknown>()
  for (const [rk, rv] of Object.entries(row)) {
    lowerMap.set(rk.toLowerCase().trim(), rv)
  }
  for (const k of keys) {
    const v = lowerMap.get(k.toLowerCase())
    if (v === null || v === undefined) continue
    const s = String(v).trim()
    if (s) return s
  }
  return null
}

/** "Taxa Cartão" / taxaCartao / taxa_cartão → taxacartao */
function avecHeaderSlug(key: string): string {
  return key
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '')
}

function pickRawPresent(v: unknown): boolean {
  if (v === null || v === undefined) return false
  if (typeof v === 'string' && v.trim() === '') return false
  return true
}

/**
 * Como pick(), mas preserva o tipo original (sem stringificar) — usado para
 * valores monetários, onde a API JSON da Avec manda number puro (ex: 1234.56)
 * e uma string BR (ex: "1.234,56") tem que ser tratada de forma diferente.
 */
function pickRaw(row: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    const v = row[k]
    if (!pickRawPresent(v)) continue
    return v
  }
  const lowerMap = new Map<string, unknown>()
  for (const [rk, rv] of Object.entries(row)) {
    lowerMap.set(rk.toLowerCase().trim(), rv)
  }
  for (const k of keys) {
    const v = lowerMap.get(k.toLowerCase())
    if (!pickRawPresent(v)) continue
    return v
  }
  const slugMap = new Map<string, unknown>()
  for (const [rk, rv] of Object.entries(row)) {
    const slug = avecHeaderSlug(rk)
    if (!slug || slugMap.has(slug)) continue
    slugMap.set(slug, rv)
  }
  for (const k of keys) {
    const v = slugMap.get(avecHeaderSlug(k))
    if (!pickRawPresent(v)) continue
    return v
  }
  return null
}

function pickNested(row: Record<string, unknown>, paths: string[][]): string | null {
  for (const path of paths) {
    let cur: unknown = row
    for (const p of path) {
      if (!cur || typeof cur !== 'object') {
        cur = null
        break
      }
      cur = (cur as Record<string, unknown>)[p]
    }
    if (cur !== null && cur !== undefined) {
      const s = String(cur).trim()
      if (s) return s
    }
  }
  return null
}

export function normalizePhone(raw: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  const hasPlus = trimmed.startsWith('+')
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length < 10) return null
  // Já veio com DDI explícito (+1 NANP, +55 BR, etc.) — não forçar 55.
  if (hasPlus) return `+${digits}`
  if (digits.startsWith('55') && digits.length >= 12) return `+${digits}`
  // Local BR (DDD+número) sem + no input.
  if (digits.length === 10 || digits.length === 11) return `+55${digits}`
  return `+${digits}`
}

export interface NormalizedAvecClient {
  avecClientId: string
  name: string | null
  email: string | null
  phone: string | null
}

export interface NormalizedAvecAppointment {
  avecClientId: string | null
  clientName: string | null
  phone: string | null
  email: string | null
  serviceName: string | null
  scheduledAt: string | null
  /** Dia civil da agenda (YYYY-MM-DD), mesmo quando o horário veio vazio. */
  appointmentDay: string | null
  /** true se a Avec mandou hora (hora_ini / horário) — false = encaixe/comanda sem clock. */
  hasClockTime: boolean
  professional: string | null
  price: number | null
  status: string | null
}

export interface NormalizedAvecAttendance {
  avecClientId: string | null
  clientName: string | null
  phone: string | null
  serviceName: string | null
  attendedAt: string | null
  professional: string | null
  price: number | null
  /** Início/fim reais do atendimento — só preenchido se a Avec mandar os dois (Sprint 1 TM). */
  startedAt: string | null
  endedAt: string | null
  /** null quando não dá pra calcular (falta início/fim, ou intervalo fora do razoável). */
  durationMinutes: number | null
  /** 0002 — visitas no período do relatório (não lifetime se o range for curto). */
  totalVisits: number | null
  /** 0002 — YYYY-MM-DD da última visita no período. */
  lastVisitDay: string | null
}

/**
 * Duração só é aceita entre 1 min e 8h — fora disso é mais provável erro de
 * dado (ex: fim sem data, cruzando meia-noite mal parseado) do que atendimento real.
 */
const MIN_DURATION_MINUTES = 1
const MAX_DURATION_MINUTES = 8 * 60

function computeDurationMinutes(startedAt: string | null, endedAt: string | null): number | null {
  if (!startedAt || !endedAt) return null
  const start = new Date(startedAt).getTime()
  const end = new Date(endedAt).getTime()
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  const minutes = (end - start) / 60000
  if (minutes < MIN_DURATION_MINUTES || minutes > MAX_DURATION_MINUTES) return null
  return Math.round(minutes)
}

export interface NormalizedAvecRevenue {
  day: string | null
  revenue: number
  attended: number
}

export interface NormalizedAvecCancellation {
  day: string | null
  cancelled: number
  noShow: number
  /** Para contar cabeças (DISTINCT) em rates vs Agendados. */
  avecClientId?: string | null
}

/** Brasil sem horário de verão desde 2019 — wall-clock Avec = UTC−3. */
const SALON_FIXED_OFFSET = '-03:00'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Monta instante UTC a partir de data/hora de parede em America/Sao_Paulo. */
function saoPauloWallToIso(
  year: number,
  monthIndex: number,
  day: number,
  hh: number,
  mm: number,
  ss: number,
): string | null {
  const iso = `${year}-${pad2(monthIndex + 1)}-${pad2(day)}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}${SALON_FIXED_OFFSET}`
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function normalizeTimeParts(time: string): [number, number, number] {
  const [hh, mm, ss] = time.split(':').map(Number)
  return [hh || 0, mm || 0, ss || 0]
}

// Tenta parsear data/hora em formatos comuns BR + ISO.
// Sem timezone explícito: interpreta como horário do salão (SP), não do servidor (UTC na Vercel).
export function parseAvecDateTime(datePart: string | null, timePart?: string | null): string | null {
  if (!datePart) return null
  const d = datePart.trim()
  const t = timePart?.trim()

  if (/^\d{4}-\d{2}-\d{2}/.test(d)) {
    const dateOnly = d.split('T')[0]!
    // Já tem Z ou offset → respeita.
    if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(d) && !t) {
      const parsed = new Date(d)
      return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
    }
    const timeRaw = t ?? (d.includes('T') ? d.split('T')[1]?.replace(/[zZ]|[+-]\d{2}:?\d{2}$/, '') : null) ?? '12:00:00'
    const time = timeRaw.length === 5 ? `${timeRaw}:00` : timeRaw
    const [y, mo, day] = dateOnly.split('-').map(Number)
    const [hh, mm, ss] = normalizeTimeParts(time)
    return saoPauloWallToIso(y!, mo! - 1, day!, hh, mm, ss)
  }

  const m = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?/)
  if (m) {
    const day = Number(m[1])
    const month = Number(m[2]) - 1
    let year = Number(m[3])
    if (year < 100) year += 2000
    const time = t ?? m[4] ?? '12:00'
    const [hh, mm, ss] = normalizeTimeParts(time)
    return saoPauloWallToIso(year, month, day, hh || 12, mm, ss)
  }

  const parsed = new Date(d)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function normalizeClientRow(row: Record<string, unknown>): NormalizedAvecClient | null {
  const avecClientId =
    pick(row, [
      'cliente_id',
      'client_id',
      'id_cliente',
      'codigo_cliente',
      'cod_cliente',
      'id',
      'codigo',
      'importacao_id',
    ]) ?? pickNested(row, [['cliente', 'id'], ['client', 'id']])

  if (!avecClientId) return null

  const name = pick(row, ['nome', 'name', 'cliente', 'nome_cliente', 'cliente_nome'])
  const email = pick(row, ['email', 'e_mail', 'e-mail'])
  const phone = normalizePhone(
    pick(row, ['celular', 'telefone', 'phone', 'mobile', 'fone', 'tel']) ??
      pickNested(row, [['cliente', 'celular'], ['cliente', 'telefone']])
  )

  return { avecClientId, name, email, phone }
}

/** 0051 manda `hora_ini` em minutos desde meia-noite (ex: 1020 → 17:00). */
function pickAppointmentTimePart(row: Record<string, unknown>): string | null {
  const asClock = pick(row, ['hora', 'horario', 'horário', 'time', 'hora_agendamento'])
  if (asClock) return asClock

  const raw = pickRaw(row, ['hora_ini', 'hora_inicio', 'horario_inicio'])
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < 24 * 60) {
    const hh = Math.floor(raw / 60)
    const mm = Math.round(raw % 60)
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw)
    if (n >= 0 && n < 24 * 60) {
      const hh = Math.floor(n / 60)
      const mm = Math.round(n % 60)
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    }
  }
  return null
}

/** Status Avec: texto (0051) ou código numérico (0248 — Faltou = 0.6). */
function normalizeAppointmentStatus(raw: string | null): string | null {
  if (!raw) return null
  const t = raw.trim().toLowerCase()
  if (t === '0.6' || t === 'faltou' || t === 'falta') return 'Faltou'
  return raw.trim()
}

export function normalizeAppointmentRow(row: Record<string, unknown>): NormalizedAvecAppointment | null {
  const avecClientId = pick(row, [
    'cliente_id',
    'client_id',
    'id_cliente',
    'codigo_cliente',
    'cod_cliente',
    'salao_cliente_id',
  ])
  const clientName = pick(row, ['cliente', 'nome', 'nome_cliente', 'cliente_nome', 'name'])
  const phone = normalizePhone(
    pick(row, ['celular', 'telefone', 'phone', 'fone', 'cliente_tel', 'tel']),
  )
  const email = pick(row, ['email', 'e_mail'])
  const serviceName = pick(row, [
    'servico',
    'serviço',
    'procedimento',
    'service',
    'nome_servico',
    'servico_nome',
    'descricao',
  ])
  const datePart = pick(row, ['data', 'data_agendamento', 'agendamento', 'dia', 'date'])
  const timePart = pickAppointmentTimePart(row)
  const hasClockTime = Boolean(timePart)
  const appointmentDay = (() => {
    if (!datePart) return null
    const d = datePart.trim()
    const iso = d.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
    const br = d.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
    if (br) {
      let year = Number(br[3])
      if (year < 100) year += 2000
      return `${year}-${String(br[2]).padStart(2, '0')}-${String(br[1]).padStart(2, '0')}`
    }
    return null
  })()
  let scheduledAt = parseAvecDateTime(datePart, timePart)
  if (!scheduledAt && appointmentDay) {
    scheduledAt = saoPauloWallToIso(
      Number(appointmentDay.slice(0, 4)),
      Number(appointmentDay.slice(5, 7)) - 1,
      Number(appointmentDay.slice(8, 10)),
      12,
      0,
      0,
    )
  }
  const professional = pick(row, [
    'profissional',
    'profissional_nome',
    'nome_profissional',
    'apelido',
  ])
  const price = parseOptionalMoney(
    pickRaw(row, ['valor', 'preco', 'preço', 'valor_servico', 'valor_serviço', 'price', 'amount', 'total'])
  )
  const status = normalizeAppointmentStatus(pick(row, ['status', 'situacao', 'situação']))

  if (!avecClientId && !clientName && !phone) return null

  return {
    avecClientId,
    clientName,
    phone,
    email,
    serviceName,
    scheduledAt,
    appointmentDay,
    hasClockTime,
    professional,
    price,
    status,
  }
}

export function normalizeAttendanceRow(row: Record<string, unknown>): NormalizedAvecAttendance | null {
  const avecClientId = pick(row, ['cliente_id', 'client_id', 'id_cliente', 'codigo_cliente'])
  const clientName = pick(row, ['cliente', 'nome', 'nome_cliente', 'cliente_nome'])
  const phone = normalizePhone(pick(row, ['celular', 'telefone', 'phone']))
  const serviceName = pick(row, ['servico', 'serviço', 'procedimento', 'service', 'item', 'descricao'])
  const lastVisitDay = parseIsoDateOnly(
    pick(row, ['ultima_visita', 'última visita', 'last_visit', 'data_ultima_comanda']),
  )
  const datePart =
    pick(row, ['data', 'data_atendimento', 'data_realizacao', 'dia', 'date']) ?? lastVisitDay
  const timePart = pick(row, ['hora', 'horario', 'horário'])
  const attendedAt = parseAvecDateTime(datePart, timePart)
  const professional = pick(row, [
    'profissional',
    'profissional_nome',
    'nome_profissional',
    'todas_os_profissionais',
  ])
  const price = parseOptionalMoney(
    pickRaw(row, [
      'valor',
      'preco',
      'preço',
      'valor_servico',
      'valor_serviço',
      'price',
      'amount',
      'total',
      'total_faturado',
    ]),
  )
  const totalVisitsRaw = pickRaw(row, ['total_visitas', 'visitas', 'qtd_visitas'])
  const totalVisits =
    totalVisitsRaw == null || totalVisitsRaw === ''
      ? null
      : Number(totalVisitsRaw)
  const totalVisitsSafe =
    totalVisits != null && Number.isFinite(totalVisits) && totalVisits >= 0
      ? Math.round(totalVisits)
      : null

  // Nomes especulativos — a Avec pode não mandar nenhum destes hoje (é exatamente
  // a dúvida do Sprint 1). Se não vier, startedAt/endedAt ficam null e durationMinutes
  // também — sem inventar dado.
  const startTimePart = pick(row, [
    'hora_inicio',
    'horario_inicio',
    'horário_inicio',
    'inicio',
    'início',
    'check_in',
    'checkin',
    'hora_entrada',
    'hora_chegada',
    'entrada',
  ])
  const endTimePart = pick(row, [
    'hora_fim',
    'horario_fim',
    'horário_fim',
    'fim',
    'termino',
    'término',
    'check_out',
    'checkout',
    'hora_saida',
    'hora_saída',
    'saida',
    'saída',
    'hora_conclusao',
    'hora_conclusão',
  ])
  const startedAt = startTimePart ? parseAvecDateTime(datePart, startTimePart) : null
  const endedAt = endTimePart ? parseAvecDateTime(datePart, endTimePart) : null
  let durationMinutes = computeDurationMinutes(startedAt, endedAt)
  // 0223 — campo `tempo` (minutos) quando a unidade preenche duração do serviço.
  if (durationMinutes == null) {
    durationMinutes = parseServiceTempoMinutes(pickRaw(row, ['tempo', 'duracao', 'duração', 'duration']))
  }

  if (!avecClientId && !clientName && !phone) return null

  return {
    avecClientId,
    clientName,
    phone,
    serviceName,
    attendedAt,
    professional,
    price,
    startedAt,
    endedAt,
    durationMinutes,
    totalVisits: totalVisitsSafe,
    lastVisitDay,
  }
}

/** 0223 `tempo` — aceita minutos numéricos ou strings "45", "45 min", "1:30". */
export function parseServiceTempoMinutes(raw: unknown): number | null {
  if (raw == null || raw === '') return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < MIN_DURATION_MINUTES || raw > MAX_DURATION_MINUTES) return null
    return Math.round(raw)
  }
  const s = String(raw).trim().toLowerCase()
  if (!s) return null
  const hm = s.match(/^(\d{1,2}):(\d{2})$/)
  if (hm) {
    const minutes = Number(hm[1]) * 60 + Number(hm[2])
    if (minutes < MIN_DURATION_MINUTES || minutes > MAX_DURATION_MINUTES) return null
    return minutes
  }
  const n = Number(s.replace(/[^\d.,]/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n < MIN_DURATION_MINUTES || n > MAX_DURATION_MINUTES) return null
  return Math.round(n)
}

function parseMoney(raw: unknown): number {
  return parseOptionalMoney(raw) ?? 0
}

/**
 * Preço unitário — null se ausente ou inválido (não trata 0 como valor).
 * Aceita number puro (API JSON da Avec) sem tratar o ponto decimal como
 * separador de milhar, e string BR ("1.234,56") vinda de export/planilha.
 */
export function parseOptionalMoney(raw: unknown): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null
  }
  const str = String(raw).trim()
  if (str === '') return null
  const cleaned = str.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.')
  const n = Number(cleaned)
  if (!Number.isFinite(n) || n <= 0) return null
  return n
}

/**
 * Valor monetário com sinal (comissões 8123: abatimentos negativos, a_pagar ≥ 0).
 * Campo ausente/inválido → null. Zero real da API → 0 (não vira null).
 */
export function parseSignedOptionalMoney(raw: unknown): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null
  }
  const str = String(raw).trim()
  if (str === '') return null
  const cleaned = str.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.')
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return null
  return n
}

export function normalizeRevenueRow(row: Record<string, unknown>): NormalizedAvecRevenue | null {
  // 0088 manda `faturamento` / `comandaQtd` — priorizar antes de `valor`/`total` genéricos
  // (alguns payloads trazem lixo em campos auxiliares e distorciam o KPI).
  const revenue = parseMoney(
    pickRaw(row, ['faturamento', 'receita', 'valor_total', 'valor', 'total', 'amount', 'liquido'])
  )
  const attended =
    Number(pick(row, ['comandaQtd', 'atendimentos', 'comandas', 'qtd', 'quantidade', 'count']) ?? 0) ||
    0
  const datePart = pick(row, ['data', 'dia', 'date', 'periodo'])
  const day = datePart ? toSalonDateIso(parseAvecDateTime(datePart)) : null
  if (revenue <= 0 && attended <= 0) return null
  return { day, revenue, attended }
}

export function normalizeCancellationRow(row: Record<string, unknown>): NormalizedAvecCancellation | null {
  const status = (pick(row, ['status', 'situacao', 'situação']) ?? '').toLowerCase()
  const datePart = pick(row, ['data', 'data_agendamento', 'dia', 'date'])
  const day = datePart ? toSalonDateIso(parseAvecDateTime(datePart)) : null
  const avecClientId = pick(row, ['cliente_id', 'client_id', 'id_cliente', 'codigo_cliente'])
  const isNoShow = status.includes('falta') || status.includes('no-show') || status.includes('noshow')
  const isCancelled = status.includes('cancel')

  // Relatório 0052: uma linha por agendamento cancelado — sem status → conta como cancelado
  if (!status && (datePart || pick(row, ['cliente_id', 'cliente', 'nome', 'nome_cliente']))) {
    return { day, cancelled: 1, noShow: 0, avecClientId }
  }

  if (!isCancelled && !isNoShow) return null
  return {
    day,
    cancelled: isCancelled && !isNoShow ? 1 : 0,
    noShow: isNoShow ? 1 : 0,
    avecClientId,
  }
}

/** Serviço de unha / manicure / pedicure — usado para preferência de manicure. */
export function isNailService(name: string | null | undefined): boolean {
  if (!name) return false
  const n = name.toLowerCase()
  return (
    n.includes('mani') ||
    n.includes('pedi') ||
    n.includes('unha') ||
    n.includes('nail') ||
    n.includes('esmalte') ||
    n.includes('gel') ||
    n.includes('fibra') ||
    n.includes('blindagem') ||
    n.includes('spa dos pés') ||
    n.includes('spa das mãos')
  )
}

/** Serviço de cabelo — usado para preferência de cabeleireiro. */
export function isHairService(name: string | null | undefined): boolean {
  if (!name) return false
  if (isNailService(name)) return false
  const n = name.toLowerCase()
  return (
    n.includes('corte') ||
    n.includes('cabeleir') ||
    n.includes('color') ||
    n.includes('mecha') ||
    n.includes('tintura') ||
    n.includes('luzes') ||
    n.includes('balayage') ||
    n.includes('escova') ||
    n.includes('hidrat') ||
    n.includes('nutri') ||
    n.includes('progressiva') ||
    n.includes('botox') ||
    n.includes('selagem') ||
    n.includes('penteado') ||
    n.includes('finaliza') ||
    n.includes('shampoo') ||
    n.includes('barba') ||
    n.includes('bigode')
  )
}


function parsePct(raw: string | null): number | null {
  if (!raw) return null
  const cleaned = raw.replace(/%/g, '').replace(',', '.').trim()
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return null
  return n > 1 ? n / 100 : n
}

export interface NormalizedP1Professional {
  name: string
  revenue: number
  attended: number
  ticketAvg: number
  occupancy: number | null
}

export interface NormalizedP1Service {
  name: string
  quantity: number
  revenue: number
}

export interface NormalizedP1Acquisition {
  channel: string
  clients: number
}

export interface NormalizedP2Channel {
  channel: string
  count: number
}

export interface NormalizedP2Package {
  name: string
  quantity: number
  revenue: number
}

export interface NormalizedP2Rating {
  score: number
  count: number
}

export interface NormalizedP2Payment {
  method: string
  amount: number
}

/** 0021 — faturamento / ticket por profissional */
export function normalizeP1ProfessionalRevenueRow(
  row: Record<string, unknown>,
): NormalizedP1Professional | null {
  const name = pick(row, ['profissional', 'nome', 'nome_profissional', 'colaborador', 'funcionario'])
  if (!name) return null
  const revenue = parseMoney(
    pickRaw(row, ['faturamento', 'valor', 'total', 'receita', 'valor_total', 'amount']),
  )
  const attended =
    Number(
      pick(row, [
        'atendimentos',
        'comandas',
        'comandaQtd',
        'comanda_qtd',
        'total_servicos',
        'qtd',
        'quantidade',
        'clientes',
        'count',
      ]) ?? 0,
    ) || 0
  const ticketRaw = parseMoney(
    pickRaw(row, [
      'ticket',
      'ticket_medio',
      'ticket médio',
      'mediaFaturamento',
      'media_faturamento',
      'media',
      'média',
    ]),
  )
  const ticketAvg = ticketRaw > 0 ? ticketRaw : attended > 0 ? revenue / attended : 0
  if (revenue <= 0 && attended <= 0) return null
  return { name, revenue, attended, ticketAvg, occupancy: null }
}

/** 0126 — ocupação / produtividade por profissional */
export function normalizeP1OccupancyRow(
  row: Record<string, unknown>,
): Pick<NormalizedP1Professional, 'name' | 'occupancy'> | null {
  // 0126 costuma mandar o nome em `apelido` (mesmo campo de 0051/0248).
  const name = pick(row, [
    'profissional',
    'apelido',
    'nome',
    'nome_profissional',
    'colaborador',
    'funcionario',
  ])
  if (!name) return null
  const occupancy = parsePct(
    pick(row, ['ocupacao', 'ocupação', 'produtividade', 'taxa', 'percentual', 'percent']),
  )
  return { name, occupancy }
}

/** 0032 — serviços mais vendidos */
export function normalizeP1ServiceRow(row: Record<string, unknown>): NormalizedP1Service | null {
  const name = pick(row, ['servico', 'serviço', 'nome', 'procedimento', 'item', 'descricao'])
  if (!name) return null
  const quantity =
    Number(pick(row, ['quantidade', 'qtd', 'vendas', 'count', 'atendimentos']) ?? 0) || 0
  const revenue = parseMoney(pickRaw(row, ['faturamento', 'valor', 'total', 'receita', 'valor_total']))
  if (quantity <= 0 && revenue <= 0) return null
  return { name, quantity, revenue }
}

/** 0003 — como nos conheceram */
export function normalizeP1AcquisitionRow(
  row: Record<string, unknown>,
): NormalizedP1Acquisition | null {
  const channelRaw = pick(row, [
    'como_conheceu',
    'como conheceu',
    'origem',
    'canal',
    'fonte',
    'indicacao',
    'indicação',
    'descricao',
    'nome',
  ])
  // CRM Avec frequentemente deixa o canal vazio — ainda assim conta clientes.
  const clients =
    Number(
      pick(row, ['qtd_clientes', 'clientes', 'quantidade', 'qtd', 'total', 'count']) ?? 0,
    ) || 0
  if (clients <= 0) return null
  const channel = channelRaw ?? 'Não informado'
  return { channel, clients }
}

/** Linha do report 8123 — espelho do fechamento de comissão (não recalcula %). */
export type NormalizedCommissionRow = {
  name: string
  role: string | null
  charged: number | null
  service_share: number | null
  product_share: number | null
  other_share: number | null
  tip: number | null
  product_spend: number | null
  card_fee: number | null
  admin_fee: number | null
  assistant_discount: number | null
  other_discounts: number | null
  net_payable: number | null
  house_share: number | null
}

/** 8123 — profissionais e comissões (detalhado / líquido). */
export function normalizeCommission8123Row(
  row: Record<string, unknown>,
): NormalizedCommissionRow | null {
  const name = pick(row, [
    'nome',
    'profissional',
    'nome_profissional',
    'colaborador',
    'funcionario',
    'apelido',
  ])
  if (!name) return null
  const role = pick(row, ['cargo', 'funcao', 'função', 'role'])
  return {
    name,
    role,
    charged: parseSignedOptionalMoney(pickRaw(row, ['valor_cobrado', 'cobrado', 'faturamento'])),
    service_share: parseSignedOptionalMoney(pickRaw(row, ['rateio_servico', 'rateio_servicos'])),
    product_share: parseSignedOptionalMoney(pickRaw(row, ['rateio_produtos', 'rateio_produto'])),
    other_share: parseSignedOptionalMoney(pickRaw(row, ['rateio_outros', 'rateio_outro'])),
    tip: parseSignedOptionalMoney(pickRaw(row, ['caixinha', 'gorjeta'])),
    product_spend: parseSignedOptionalMoney(pickRaw(row, ['gasto_produtos', 'gastos_produtos'])),
    card_fee: parseSignedOptionalMoney(
      pickRaw(row, ['taxa_cartao', 'taxa_cartão', 'taxa cartao', 'taxa cartão', 'tx_cartao']),
    ),
    admin_fee: parseSignedOptionalMoney(pickRaw(row, ['taxa_adm', 'taxa_administrativa'])),
    assistant_discount: parseSignedOptionalMoney(
      pickRaw(row, ['desconto_assistente', 'desconto_assistentes']),
    ),
    other_discounts: parseSignedOptionalMoney(pickRaw(row, ['descontos', 'desconto'])),
    net_payable: parseSignedOptionalMoney(pickRaw(row, ['a_pagar', 'apagar', 'liquido', 'líquido'])),
    house_share: parseSignedOptionalMoney(pickRaw(row, ['valor_casa', 'casa'])),
  }
}

/** Linha do report 0029 — descontos/bônus linha a linha (exige profissional_id). */
export type NormalizedCommissionDiscountLine = {
  category: string | null
  description: string | null
  amount: number | null
  day: string | null
}

/**
 * 0029 — quadro Descontos e Bônus detalhado.
 * Precisa de categoria, descrição ou valor; senão descarta.
 */
export function normalizeCommission0029Row(
  row: Record<string, unknown>,
): NormalizedCommissionDiscountLine | null {
  const category = pick(row, [
    'categoria',
    'tipo',
    'tipo_desconto',
    'tipoDesconto',
    'grupo',
    'classificacao',
    'classificação',
  ])
  const description = pick(row, [
    'descricao',
    'descrição',
    'historico',
    'histórico',
    'observacao',
    'observação',
    'motivo',
    'detalhe',
    'cliente',
    'nome_cliente',
    'nome',
  ])
  const amount = parseSignedOptionalMoney(
    pickRaw(row, [
      'valor',
      'desconto',
      'valor_desconto',
      'valorDesconto',
      'amount',
      'total',
      'liquido',
      'líquido',
    ]),
  )
  const datePart = pick(row, ['data', 'dia', 'date', 'periodo', 'período', 'data_lancamento'])
  const day = datePart ? toSalonDateIso(parseAvecDateTime(datePart)) : null
  if (!category && !description && amount == null) return null
  return { category, description, amount, day }
}

/** 0056 — agendamentos por canal */
export function normalizeP2ChannelRow(row: Record<string, unknown>): NormalizedP2Channel | null {
  const channelRaw = pick(row, [
    'tipoAgendamento',
    'tipo_agendamento',
    'tipo de agendamento',
    'canal',
    'canal_agendamento',
    'canalAgendamento',
    'origem',
    'fonte',
    'meio',
    'tipo',
    'descricao',
    'descrição',
    'nome',
    'channel',
    'label',
  ])
  const countRaw = pickRaw(row, [
    'quantidade',
    'qtd',
    'agendamentos',
    'qtd_agendamentos',
    'total',
    'count',
    'clientes',
    'qtd_clientes',
    'valor',
  ])
  const count = Number(countRaw ?? 0) || 0
  if (count <= 0) return null
  // Comme 0003: canal vazio ainda conta (Avec manda só totais).
  return { channel: channelRaw ?? 'Não informado', count }
}

/** 0061 — pacotes vendidos */
export function normalizeP2PackageRow(row: Record<string, unknown>): NormalizedP2Package | null {
  const name = pick(row, ['pacote', 'nome', 'descricao', 'produto', 'item', 'servico', 'serviço'])
  if (!name) return null
  const quantity =
    Number(pick(row, ['quantidade', 'qtd', 'vendas', 'vendidos', 'ativos', 'count']) ?? 0) || 0
  const revenue = parseMoney(pickRaw(row, ['faturamento', 'valor', 'total', 'receita', 'valor_total']))
  if (quantity <= 0 && revenue <= 0) return null
  return { name, quantity: quantity || 1, revenue }
}

/** 0104 — avaliações */
export function normalizeP2RatingRow(row: Record<string, unknown>): NormalizedP2Rating | null {
  const scoreRaw = pick(row, [
    'nota',
    'avaliacao',
    'avaliação',
    'score',
    'rating',
    'media',
    'média',
    'estrelas',
  ])
  const score = scoreRaw ? Number(String(scoreRaw).replace(',', '.')) : NaN
  if (!Number.isFinite(score) || score <= 0) return null
  const count =
    Number(pick(row, ['quantidade', 'qtd', 'total', 'count', 'avaliacoes', 'avaliações']) ?? 1) || 1
  return { score, count }
}

/** 0081 — formas de pagamento */
export function normalizeP2PaymentRow(row: Record<string, unknown>): NormalizedP2Payment | null {
  const method = pick(row, [
    'formaPagamento',
    'forma_pagamento',
    'forma de pagamento',
    'pagamento',
    'metodo',
    'método',
    'tipo',
    'descricao',
    'nome',
  ])
  if (!method) return null
  const amount = parseMoney(
    pickRaw(row, ['faturamento', 'valor', 'total', 'amount', 'receita', 'valor_total']),
  )
  if (amount <= 0) return null
  return { method, amount }
}

/** 0001 — aniversariantes (conta linhas) */
export function normalizeP2BirthdayRow(row: Record<string, unknown>): boolean {
  return Boolean(
    pick(row, ['cliente', 'nome', 'nome_cliente', 'cliente_id', 'id', 'telefone', 'celular']),
  )
}

/** Linha de cliente do relatório 0011 (lista de reativação / sem retorno). */
export interface Normalized0011Client {
  name: string
  email: string | null
  phone: string | null
  mobile: string | null
  gender: string | null
  lastVisit: string | null // YYYY-MM-DD
  professional: string | null
  /** Taxa agregada se a linha for resumo (0..1). */
  returnRate: number | null
}

function parseIsoDateOnly(raw: string | null): string | null {
  if (!raw) return null
  const iso = raw.match(/(\d{4}-\d{2}-\d{2})/)
  if (iso) return iso[1]!
  const br = raw.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
  if (br) {
    let y = Number(br[3])
    if (y < 100) y += 2000
    return `${y}-${String(br[2]).padStart(2, '0')}-${String(br[1]).padStart(2, '0')}`
  }
  const dt = parseAvecDateTime(raw)
  return dt ? toSalonDateIso(dt) : null
}

/** 0011 — cliente a reativar (ou linha de resumo com taxa). */
export function normalize0011ReactivationRow(
  row: Record<string, unknown>,
): Normalized0011Client | null {
  // Só campos explícitos de taxa. `retorno`/`taxa`/`rate` sozinhos pegam flag 0/1
  // nas linhas de cliente e inventavam 100% de retorno no relatório gerência.
  const returnRate = parsePct(
    pick(row, [
      'taxa_retorno',
      'taxa de retorno',
      'percentual_retorno',
      'percentual retorno',
      'percentual_de_retorno',
      'pct_retorno',
      'pct retorno',
    ]),
  )

  const name = pick(row, [
    'cliente',
    'nome',
    'nome_cliente',
    'cliente_nome',
    'name',
  ])
  const professional = pick(row, [
    'profissional',
    'profissional_nome',
    'nome_profissional',
    'colaborador',
    'funcionario',
  ])

  // Linha só de taxa (sem cliente)
  if (!name && returnRate != null) {
    return {
      name: professional ?? '—',
      email: null,
      phone: null,
      mobile: null,
      gender: null,
      lastVisit: null,
      professional,
      returnRate,
    }
  }

  if (!name) return null

  const email = pick(row, ['email', 'e_mail', 'e-mail'])
  const phoneRaw = pick(row, ['telefone', 'phone', 'fone', 'tel'])
  const mobileRaw = pick(row, ['celular', 'mobile', 'cel'])
  const gender = pick(row, ['sexo', 'genero', 'gênero', 'gender'])
  const lastVisit = parseIsoDateOnly(
    pick(row, [
      'data_ultima_comanda',
      'data ultima comanda',
      'ultima_comanda',
      'última comanda',
      'ultima_visita',
      'última visita',
      'last_visit',
      'data',
      'dt_ultima',
    ]),
  )

  return {
    name,
    email,
    phone: phoneRaw,
    mobile: mobileRaw,
    gender,
    lastVisit,
    professional,
    returnRate,
  }
}

/** 0007 — taxa de retorno (0..1) */
export function normalizeP3ReturnRateRow(row: Record<string, unknown>): number | null {
  const raw = pick(row, [
    'taxaRetorno',
    'taxa_retorno',
    'taxa de retorno',
    'percentualRetorno',
    'percentual_retorno',
    'retorno',
    'taxa',
    'percentual',
    'percent',
    'rate',
    'media',
    'média',
  ])
  const pct = parsePct(raw)
  if (pct == null || pct < 0) return null
  return pct
}

/** Linha de 0007 = cliente sem retorno no período 2 (lista, sem taxa). */
export function isP3NonReturnerRow(row: Record<string, unknown>): boolean {
  if (normalizeP3ReturnRateRow(row) != null) return false
  return Boolean(pick(row, ['cliente', 'nome', 'nome_cliente', 'cliente_id', 'id', 'telefone', 'celular', 'email']))
}

/** 0017 — novos clientes no período (contagem por linha ou campo) */
export function normalizeP3NewClientsRow(row: Record<string, unknown>): number | null {
  const countRaw = pick(row, [
    'novos',
    'novos_clientes',
    'quantidade',
    'qtd',
    'total',
    'count',
    'clientes',
  ])
  if (countRaw) {
    const n = Number(String(countRaw).replace(/\D/g, '')) || Number(countRaw)
    if (Number.isFinite(n) && n > 0) return n
  }
  // Lista: 1 cliente por linha
  if (pick(row, ['cliente', 'nome', 'nome_cliente', 'cliente_id', 'id', 'telefone'])) return 1
  return null
}

/** 0088 — evolução diária do faturamento */
export function normalizeP3CurveRow(
  row: Record<string, unknown>,
): { day: string; revenue: number } | null {
  const dayRaw = pick(row, ['data', 'dia', 'day', 'date', 'periodo', 'período'])
  let day: string | null = null
  if (dayRaw) {
    const m = dayRaw.match(/(\d{4}-\d{2}-\d{2})/)
    if (m) day = m[1]!
    else {
      const br = dayRaw.match(/(\d{2})\/(\d{2})\/(\d{4})/)
      if (br) day = `${br[3]}-${br[2]}-${br[1]}`
    }
  }
  const revenue = parseMoney(pickRaw(row, ['faturamento', 'valor', 'total', 'receita', 'amount']))
  if (!day || revenue < 0) return null
  if (revenue === 0 && !dayRaw) return null
  return { day, revenue }
}

// ---------------------------------------------------------------------------
// Estoque — normalizadores para os relatórios nativos de estoque da Avec
// (0149, 0046, 0044, 0323, 0045, 0242, 0243, 0142). Avec é fonte da verdade;
// nomes de coluna variam por unidade/versão, então tudo aqui é defensivo
// (mesmo padrão de pick/pickRaw usado acima para clientes/agendamentos).
// ---------------------------------------------------------------------------

export interface NormalizedStockPosition {
  avecProductId: string
  sku: string | null
  name: string
  categoryName: string | null
  brandName: string | null
  locationId: string | null
  quantity: number
  unitCost: number | null
  unitPrice: number | null
  minimumQty: number | null
}

/** Qtd Avec: number puro, "7.000000", ou texto "7 unidades" / "0 unidades e 10 g". */
export function parseAvecQty(raw: unknown): number {
  if (raw == null) return 0
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0
  const s = String(raw).trim()
  if (!s) return 0
  const direct = Number(s.replace(',', '.'))
  if (Number.isFinite(direct)) return direct
  const m = s.replace(',', '.').match(/-?\d+(?:\.\d+)?/)
  if (!m) return 0
  const n = Number(m[0])
  return Number.isFinite(n) ? n : 0
}

/** 0149 — Posição de Estoque (saldo por produto numa data). */
export function normalizeStockPositionRow(row: Record<string, unknown>): NormalizedStockPosition | null {
  const avecProductId = pick(row, ['produto_id', 'id_produto', 'codigo_produto', 'codigo', 'id'])
  const name = pick(row, ['produto', 'nome', 'nome_produto', 'descricao', 'name'])
  if (!avecProductId || !name) return null

  const sku = pick(row, ['sku', 'codigo_barras', 'cod_barra', 'referencia', 'referência'])
  const categoryName = pick(row, ['categoria', 'linha', 'category'])
  const brandName = pick(row, ['marca', 'brand'])
  const locationId = pick(row, ['local_estoque_id', 'local_estoque', 'estoque_id', 'local'])
  // Avec manda estoque_atual / total (numérico); "quantidade" às vezes é texto "7 unidades".
  const quantity = parseAvecQty(
    pickRaw(row, ['estoque_atual', 'total', 'qtd_estoque', 'quantidade', 'estoque', 'saldo', 'qtd']),
  )
  const unitCost = parseOptionalMoney(
    pickRaw(row, ['custo_medio', 'custo médio', 'custo_medio_p', 'custo_unitario', 'custo']),
  )
  const unitPrice = parseOptionalMoney(
    pickRaw(row, ['preco_venda', 'preço_venda', 'valor_venda', 'valor', 'preco', 'preço']),
  )
  const minimumQty = parseAvecQty(
    pickRaw(row, ['estoque_minimo', 'quantidade_minima', 'minimo', 'mínimo']),
  )

  return {
    avecProductId,
    sku,
    name,
    categoryName,
    brandName,
    locationId,
    quantity,
    unitCost,
    unitPrice,
    minimumQty: minimumQty > 0 ? minimumQty : null,
  }
}

export interface NormalizedStockAlert {
  avecProductId: string | null
  name: string
  categoryName: string | null
  currentQty: number
  minimumQty: number
  suggestedReposition: number | null
}

/** 0046 — Produtos abaixo do estoque mínimo (Avec já calcula a sugestão de reposição). */
export function normalizeStockAlertRow(row: Record<string, unknown>): NormalizedStockAlert | null {
  const name = pick(row, ['produto', 'nome', 'nome_produto', 'descricao', 'name'])
  if (!name) return null
  // 0046 frequentemente não traz id — resolve por nome no apply.
  const avecProductId = pick(row, ['produto_id', 'id_produto', 'codigo_produto', 'codigo', 'id'])

  const categoryName = pick(row, ['categoria', 'linha', 'marca', 'category'])
  const currentQty = parseAvecQty(
    pickRaw(row, ['atual', 'quantidade_atual', 'estoque_atual', 'quantidade', 'estoque', 'saldo']),
  )
  const minimumQty = parseAvecQty(
    pickRaw(row, ['estoque_minimo', 'quantidade_minima', 'minimo', 'mínimo']),
  )
  const suggestedRepositionRaw = pickRaw(row, [
    'sugestao',
    'sugestao_reposicao',
    'sugestão de reposição',
    'sugestao_compra',
    'sugestão',
    'reposicao',
    'reposição',
    'quantidade_sugerida',
  ])
  const suggestedReposition =
    suggestedRepositionRaw == null || suggestedRepositionRaw === ''
      ? null
      : parseAvecQty(suggestedRepositionRaw) || null

  return { avecProductId, name, categoryName, currentQty, minimumQty, suggestedReposition }
}

export interface NormalizedStockMovement {
  avecProductId: string
  name: string
  type: 'entrada' | 'saida'
  quantity: number
  cost: number | null
  reason: string | null
  occurredAt: string | null
  /** Fingerprint estável da linha 0044 para dedup entre syncs e imports em lote. */
  dedupKey: string
}

const ENTRADA_HINTS = ['entrada', 'compra', 'recebimento', 'devolucao', 'devolução', 'ajuste_positivo']
const SAIDA_HINTS = ['saida', 'saída', 'venda', 'consumo', 'perda', 'quebra', 'uso', 'ajuste_negativo']

function inferMovementType(row: Record<string, unknown>): 'entrada' | 'saida' | null {
  const explicit = (pick(row, ['tipo', 'movimento', 'entrada_saida', 'operacao', 'operação']) ?? '').toLowerCase()
  if (explicit) {
    if (ENTRADA_HINTS.some((h) => explicit.includes(h))) return 'entrada'
    if (SAIDA_HINTS.some((h) => explicit.includes(h))) return 'saida'
  }
  // Sem coluna de tipo — infere pelo motivo (heurística, mesmo padrão de guessServiceCategory)
  const reason = (pick(row, ['motivo', 'motivo_movimento', 'razao', 'razão']) ?? '').toLowerCase()
  if (ENTRADA_HINTS.some((h) => reason.includes(h))) return 'entrada'
  if (SAIDA_HINTS.some((h) => reason.includes(h))) return 'saida'
  return null
}

function stableStockMovementText(value: string | null): string {
  return (value ?? '').trim().toLowerCase()
}

function stableStockMovementNumber(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return ''
  return String(Math.round(value * 1_000_000) / 1_000_000)
}

function stockMovementDedupKey(input: {
  avecProductId: string
  type: 'entrada' | 'saida'
  quantity: number
  datePart: string | null
  timePart: string | null
  reason: string | null
  cost: number | null
}): string {
  const stable = [
    stableStockMovementText(input.avecProductId),
    input.type,
    stableStockMovementNumber(input.quantity),
    stableStockMovementText(input.datePart),
    stableStockMovementText(input.timePart),
    stableStockMovementText(input.reason),
    stableStockMovementNumber(input.cost),
  ].join('|')
  return `avec_0044:${createHash('sha1').update(stable).digest('hex')}`
}

/** 0044 — Entradas e saídas por motivos (fonte mestra do histórico de movimentação). */
export function normalizeStockMovementRow(row: Record<string, unknown>): NormalizedStockMovement | null {
  const avecProductId = pick(row, ['produto_id', 'id_produto', 'codigo_produto', 'codigo', 'id'])
  const name = pick(row, ['produto', 'nome', 'nome_produto', 'descricao', 'name'])
  if (!avecProductId || !name) return null

  // Preferir qtd_absoluta (signed): negativo = saída, positivo = entrada.
  const absRaw = pickRaw(row, ['qtd_absoluta', 'quantidade_absoluta'])
  let type = inferMovementType(row)
  let quantity = 0
  if (absRaw != null && absRaw !== '') {
    const signed = typeof absRaw === 'number' ? absRaw : Number(String(absRaw).replace(',', '.'))
    if (Number.isFinite(signed) && signed !== 0) {
      quantity = Math.abs(signed)
      if (!type) type = signed < 0 ? 'saida' : 'entrada'
    }
  }
  if (quantity <= 0) {
    quantity = parseAvecQty(pickRaw(row, ['quantidade', 'qtd', 'quantidade_movimentada']))
  }
  if (quantity <= 0) return null
  if (!type) {
    // Sem tipo explícito: recebimento/compra → entrada; resto com qty positiva → saída (consumo típico).
    const reason = (pick(row, ['motivo', 'motivo_movimento', 'razao', 'razão']) ?? '').toLowerCase()
    type = ENTRADA_HINTS.some((h) => reason.includes(h)) ? 'entrada' : 'saida'
  }

  const cost = parseOptionalMoney(pickRaw(row, ['custo', 'custo_unitario', 'custo_medio', 'valor', 'valor_total']))
  const reason = pick(row, ['motivo', 'motivo_movimento', 'razao', 'razão'])
  const datePart = pick(row, ['data', 'data_movimento', 'dia', 'date', 'datacad'])
  const timePart = pick(row, ['hora', 'horario', 'horário'])
  const occurredAt = parseAvecDateTime(datePart, timePart)
  const dedupKey = stockMovementDedupKey({
    avecProductId,
    type,
    quantity,
    datePart,
    timePart,
    reason,
    cost,
  })

  return { avecProductId, name, type, quantity, cost, reason, occurredAt, dedupKey }
}

export interface NormalizedStockPurchase {
  avecProductId: string
  name: string
  quantity: number
  cost: number | null
  occurredAt: string | null
}

/** 0323 — Produtos que deram entrada por pedido de compra (enriquece a origem da entrada). */
export function normalizeStockPurchaseRow(row: Record<string, unknown>): NormalizedStockPurchase | null {
  const avecProductId = pick(row, ['produto_id', 'id_produto', 'codigo_produto', 'codigo', 'id'])
  const name = pick(row, ['produto', 'nome', 'nome_produto', 'descricao', 'name'])
  if (!avecProductId || !name) return null

  const quantity = Number(pick(row, ['quantidade', 'qtd']) ?? 0) || 0
  if (quantity <= 0) return null

  const cost = parseOptionalMoney(pickRaw(row, ['custo', 'valor', 'valor_total', 'valor_unitario']))
  const datePart = pick(row, ['data', 'data_entrada', 'data_pedido', 'dia', 'date'])
  const occurredAt = parseAvecDateTime(datePart)

  return { avecProductId, name, quantity, cost, occurredAt }
}

export interface NormalizedStockValuation {
  key: string
  totalCost: number
  percentage: number | null
}

/** 0045/0242/0243/0142 — valorização agregada (custo total por produto/marca/categoria). */
export function normalizeStockValuationRow(row: Record<string, unknown>): NormalizedStockValuation | null {
  const key = pick(row, ['produto', 'marca', 'categoria', 'linha', 'nome', 'descricao', 'name'])
  if (!key) return null
  const totalCost = parseMoney(
    pickRaw(row, ['custo_total', 'valor_total', 'custo', 'valor', 'total'])
  )
  if (totalCost <= 0) return null
  const percentage = parsePct(pick(row, ['percentual', 'percent', '%']))
  return { key, totalCost, percentage }
}

export type AvecServiceCategory = 'corte' | 'tratamento' | 'coloracao' | 'bem_estar' | 'outro'

// Mapeia nome de serviço Avec → categoria ROM (heurística simples).
export function guessServiceCategory(name: string): AvecServiceCategory {
  const n = name.toLowerCase()
  if (n.includes('corte') || n.includes('cabeleir')) return 'corte'
  if (n.includes('color') || n.includes('mecha') || n.includes('tintura')) return 'coloracao'
  if (isNailService(n) || n.includes('massag') || n.includes('spa')) return 'bem_estar'
  if (n.includes('hidrat') || n.includes('nutri') || n.includes('trat') || n.includes('escova')) return 'tratamento'
  return 'outro'
}

/**
 * Fallback por categoria só quando o nome não casa na cadência oficial ROM.
 * Mantido para SKUs Avec sem família conhecida.
 */
export function defaultCadenceDaysForCategory(category: AvecServiceCategory): number {
  switch (category) {
    case 'corte':
      return 150
    case 'coloracao':
      return 15
    case 'tratamento':
      return 7
    case 'bem_estar':
      return 7
    case 'outro':
      return 30
    default: {
      const _exhaustive: never = category
      return _exhaustive
    }
  }
}

/**
 * Cadência pelo nome: tabela oficial ROM primeiro; placeholder → null;
 * senão fallback por categoria.
 */
export function defaultCadenceDaysForServiceName(name: string): number | null {
  if (isCadencePlaceholderServiceName(name)) return null
  const official = resolveOfficialCadenceDays(name)
  if (official !== undefined) return official
  return defaultCadenceDaysForCategory(guessServiceCategory(name))
}
