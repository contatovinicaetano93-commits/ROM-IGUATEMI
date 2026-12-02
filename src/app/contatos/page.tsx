'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Plus,
  X,
  Phone,
  Search,
  AlertTriangle,
  Clock,
  Calendar,
  MessageSquare,
  UserPlus,
  HelpCircle,
  Loader2,
  Target,
} from 'lucide-react'
import posthog from 'posthog-js'
import { Avatar, PrimaryButton } from '../_components/ui'
import { useClientSession } from '../_components/SessionProvider'
import { apiFetch } from '@/lib/api-client'
import {
  fmtSchedule,
  fmtScheduleParts,
  todayIso,
  toSalonDateIso,
  whatsAppUrl,
} from '@/lib/salon/format'
import { serviceFamilyLabel } from '@/lib/salon/service-family'
import {
  CATEGORY_LABEL,
  DUE_SOON_DAYS,
  NOVOS_WINDOW_DAYS,
  SCHEDULED_SOON_DAYS,
} from '@/lib/salon/constants'
import { buildClientWhatsAppMessage } from '@/lib/whatsapp/client-message'

interface Contact {
  id: string
  name: string | null
  phone: string | null
  channel: string
  status: string
  created_at: string
  overdue: number
  max_overdue_days: number
  due_soon: number
  scheduled_soon: number
  pending_actions: number
  urgency_score: number
  top_action: string | null
  next_scheduled_at?: string | null
  outreach_at?: string | null
  /** Presente quando a busca filtra por família de serviço. */
  service_last_done_at?: string | null
}

type ServiceFamilyOption = { key: string; label: string; count: number }
type ServiceDatePreset = 'any' | '30' | '60' | '90' | 'custom'

function addIsoDaysLocal(isoDay: string, days: number): string {
  const [y, m, d] = isoDay.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

function rangeForServicePreset(preset: ServiceDatePreset): { from: string | null; to: string | null } {
  if (preset === 'any' || preset === 'custom') return { from: null, to: null }
  const to = todayIso()
  const days = Number(preset)
  return { from: addIsoDaysLocal(to, -days), to }
}

type ListMode = 'reactivate' | 'ativados' | 'novos' | 'sem_servicos' | 'search'
type ReactivateQueue = 'overdue' | 'due_soon' | 'scheduled' | 'no_cadence'
/** Shell da carteira do pro — esconde abas lead (Novos/Ativados/Sem serviço). */
type ProShell = 'pra_ligar' | 'todos' | 'por_servico' | 'buscar'

type ContactsSyncMeta = {
  agenda_stale?: boolean
  agenda_created_at?: string | null
  fast_stale?: boolean
  never_synced?: boolean
}

function contactQueue(c: Contact): ReactivateQueue | null {
  if (c.overdue > 0) return 'overdue'
  if (c.due_soon > 0) return 'due_soon'
  if (c.scheduled_soon > 0) return 'scheduled'
  return null
}

function serviceLine(c: Contact, queue: ReactivateQueue | null): string {
  const action = c.top_action?.trim()
  if (queue === 'overdue') {
    const days = c.max_overdue_days
    const base = action?.replace(/\s+atrasado$/i, '').trim() || 'Serviço'
    return days > 0 ? `${base} · há ${days} dia${days === 1 ? '' : 's'}` : `${base} atrasado`
  }
  if (queue === 'due_soon') {
    const base = action?.replace(/\s+vencendo$/i, '').trim() || 'Serviço'
    return `${base} · em até ${DUE_SOON_DAYS} dias`
  }
  if (queue === 'scheduled') {
    if (c.next_scheduled_at) return fmtSchedule(c.next_scheduled_at)
    return action || 'Retorno agendado'
  }
  if (queue === 'no_cadence') {
    const days = c.max_overdue_days
    if (action) return action
    return days > 0 ? `Sem ritmo · há ${days}d` : 'Sem ritmo'
  }
  return action || 'Sem sinal de retorno'
}

function urgencyBadge(queue: ReactivateQueue | null | 'novos' | 'sem_servicos' | 'ativados') {
  if (queue === 'ativados') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[0.65rem] font-semibold text-sky-800">
        <Clock size={10} /> Aguardando agenda
      </span>
    )
  }
  if (queue === 'novos') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-gold/15 px-2 py-0.5 text-[0.65rem] font-semibold text-gold">
        <UserPlus size={10} /> Novo cliente
      </span>
    )
  }
  if (queue === 'sem_servicos') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted/15 px-2 py-0.5 text-[0.65rem] font-semibold text-muted">
        <HelpCircle size={10} /> Sem retorno
      </span>
    )
  }
  if (queue === 'no_cadence') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-gold/15 px-2 py-0.5 text-[0.65rem] font-semibold text-gold">
        <Target size={10} /> Sem ritmo
      </span>
    )
  }
  if (queue === 'overdue') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-danger/15 px-2 py-0.5 text-[0.65rem] font-semibold text-danger">
        <AlertTriangle size={10} /> Atrasado
      </span>
    )
  }
  if (queue === 'due_soon') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[0.65rem] font-semibold text-warning">
        <Clock size={10} /> Vencendo
      </span>
    )
  }
  if (queue === 'scheduled') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[0.65rem] font-semibold text-sky-800">
        <Calendar size={10} /> Agendado
      </span>
    )
  }
  return null
}

function channelLabel(channel: string): string {
  switch (channel) {
    case 'whatsapp':
      return 'WhatsApp'
    case 'telegram':
      return 'Telegram'
    case 'instagram':
      return 'Instagram'
    case 'manual':
      return 'Manual'
    case 'avec':
      return 'Avec'
    default:
      return channel || '—'
  }
}

/** Aceita number ou string numérica (drivers às vezes serializam count como string). */
function asQueueCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

function logOutreach(contactId: string, listMode: 'reactivate' | 'sem_servicos' | 'novos') {
  void apiFetch('/api/reactivation/outreach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contactId,
      surface: 'contact_list',
      listMode,
      lastDoneAtAtSend: null,
    }),
  }).catch(() => {})
}

function daysSinceOutreach(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000))
}

function whatsappHrefFor(c: Contact): string | null {
  if (!c.phone) return null
  const text = buildClientWhatsAppMessage({
    contact: { name: c.name },
    daysSinceVisit: c.max_overdue_days > 0 ? c.max_overdue_days : null,
  })
  return whatsAppUrl(c.phone, text)
}

const URL_CHANNELS = new Set(['whatsapp', 'telegram', 'instagram', 'manual', 'avec'])
const URL_STATUSES = new Set(['novo', 'em_atendimento', 'agendado', 'convertido', 'perdido'])

function initialQueryFromSearch(searchParams: URLSearchParams): string {
  return searchParams.get('q')?.trim() ?? ''
}

function initialReactivateQueueFromSearch(searchParams: URLSearchParams): ReactivateQueue {
  const queue = searchParams.get('queue')
  if (
    queue === 'due_soon' ||
    queue === 'scheduled' ||
    queue === 'overdue' ||
    queue === 'no_cadence'
  ) {
    return queue
  }
  return 'overdue'
}

function initialModeFromSearch(searchParams: URLSearchParams): ListMode {
  if (initialQueryFromSearch(searchParams)) return 'search'
  if (searchParams.get('queue') === 'novos') return 'novos'
  if (searchParams.get('queue') === 'ativados') return 'ativados'
  if (searchParams.get('queue') === 'sem_servicos') return 'sem_servicos'
  const ch = searchParams.get('channel')?.trim().toLowerCase() ?? ''
  const st = searchParams.get('status')?.trim().toLowerCase() ?? ''
  if (URL_CHANNELS.has(ch) || URL_STATUSES.has(st)) return 'search'
  return 'reactivate'
}

export default function ContatosPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-5 px-5 py-6">
          <div className="h-3 w-20 animate-pulse rounded bg-gold/25" />
          <div className="mt-1 h-7 w-40 animate-pulse rounded-lg bg-card" />
          <div className="h-12 w-full animate-pulse rounded-2xl bg-card" />
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
            Carregando contatos…
          </div>
        </main>
      }
    >
      <ContatosPageContent />
    </Suspense>
  )
}

function ContatosPageContent() {
  const searchParams = useSearchParams()
  const { session } = useClientSession()
  const canOpenVisao =
    session != null && (!session.auth_enabled || Boolean(session.can_view_revenue))
  const [ignoreUrlFilters, setIgnoreUrlFilters] = useState(false)
  const [mode, setMode] = useState<ListMode>(() => initialModeFromSearch(searchParams))
  const [queue, setQueue] = useState<ReactivateQueue>(() => initialReactivateQueueFromSearch(searchParams))
  const [contacts, setContacts] = useState<Contact[]>([])
  const [queueCounts, setQueueCounts] = useState<{
    overdue: number
    due_soon: number
    scheduled: number
    no_cadence: number
    novos: number
    sem_servicos: number
    ativados: number
    base_ativa: number
  }>({
    overdue: 0,
    due_soon: 0,
    scheduled: 0,
    no_cadence: 0,
    novos: 0,
    sem_servicos: 0,
    ativados: 0,
    base_ativa: 0,
  })
  const [totalInBase, setTotalInBase] = useState<number | null>(null)
  const [syncMeta, setSyncMeta] = useState<ContactsSyncMeta | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [query, setQuery] = useState(() => initialQueryFromSearch(searchParams))
  const [debouncedQuery, setDebouncedQuery] = useState(() => initialQueryFromSearch(searchParams))
  const [serviceFamily, setServiceFamily] = useState<string | null>(null)
  const [serviceOptions, setServiceOptions] = useState<ServiceFamilyOption[]>([])
  const [serviceDatePreset, setServiceDatePreset] = useState<ServiceDatePreset>('any')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [proShell, setProShell] = useState<ProShell>(() => {
    const m = initialModeFromSearch(searchParams)
    if (m === 'search') return 'buscar'
    return 'pra_ligar'
  })

  const dayParam = searchParams.get('day')
  const novosDay =
    dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : null
  const channelParam = searchParams.get('channel')?.trim().toLowerCase() ?? ''
  const statusParam = searchParams.get('status')?.trim().toLowerCase() ?? ''
  /** Deep-link Hoje WA: ?channel=whatsapp&status=novo (não é a fila Novos Avec). */
  const urlChannel =
    !ignoreUrlFilters && URL_CHANNELS.has(channelParam) ? channelParam : null
  const urlStatus =
    !ignoreUrlFilters && URL_STATUSES.has(statusParam) ? statusParam : null

  const isProWallet = Boolean(session?.professionalName?.trim())
  const serviceDateRange =
    serviceDatePreset === 'custom'
      ? {
          from: /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? customFrom : null,
          to: /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? customTo : null,
        }
      : rangeForServicePreset(serviceDatePreset)
  const hasServiceFilter = Boolean(serviceFamily)

  function selectMode(next: ListMode) {
    setIgnoreUrlFilters(true)
    // Não zera a lista aqui — o efeito troca os dados; evita flash em branco nas abas.
    setLoading(true)
    setMode(next)
    if (next === 'reactivate') setProShell('pra_ligar')
    else if (next === 'search') setProShell((s) => (s === 'por_servico' ? s : 'buscar'))
  }

  function selectProShell(next: ProShell) {
    setIgnoreUrlFilters(true)
    setLoading(true)
    setProShell(next)
    if (next === 'pra_ligar') {
      setMode('reactivate')
      setServiceFamily(null)
      setServiceDatePreset('any')
      setQuery('')
      return
    }
    setMode('search')
    if (next === 'todos') {
      setServiceFamily(null)
      setServiceDatePreset('any')
      setQuery('')
      return
    }
    if (next === 'por_servico') {
      setQuery('')
      return
    }
    setServiceFamily(null)
    setServiceDatePreset('any')
  }

  const listingTodos = isProWallet && proShell === 'todos'

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 300)
    return () => window.clearTimeout(t)
  }, [query])

  useEffect(() => {
    if (!isProWallet) {
      setServiceOptions([])
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await apiFetch('/api/contacts?service_options=1', { cache: 'no-store' })
        const json = await res.json()
        if (cancelled) return
        setServiceOptions(Array.isArray(json.data) ? (json.data as ServiceFamilyOption[]) : [])
      } catch {
        if (!cancelled) setServiceOptions([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isProWallet])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const hasUrlFilter = Boolean(urlChannel || urlStatus)
        // Buscar/por serviço vazios: só contagens. Aba Todos lista a carteira inteira (A–Z).
        if (
          mode === 'search' &&
          !debouncedQuery &&
          !hasUrlFilter &&
          !hasServiceFilter &&
          !listingTodos
        ) {
          // Ainda puxa contagem de novos para o card.
          const countsRes = await apiFetch('/api/contacts?counts=1', { cache: 'no-store' })
          const countsJson = await countsRes.json()
          if (cancelled) return
          setError(null)
          setContacts([])
          setTotalInBase(null)
          const q = countsJson.meta?.queues as Record<string, unknown> | undefined
          if (countsJson.meta?.sync) setSyncMeta(countsJson.meta.sync as ContactsSyncMeta)
          if (q) {
            setQueueCounts((prev) => ({
              overdue: asQueueCount(q.overdue) ?? prev.overdue,
              due_soon: asQueueCount(q.due_soon) ?? prev.due_soon,
              scheduled: asQueueCount(q.scheduled) ?? prev.scheduled,
              no_cadence: asQueueCount(q.no_cadence) ?? prev.no_cadence,
              novos: asQueueCount(q.novos) ?? prev.novos,
              sem_servicos: asQueueCount(q.sem_servicos) ?? prev.sem_servicos,
              ativados: asQueueCount(q.ativados) ?? prev.ativados,
              base_ativa: asQueueCount(q.base_ativa) ?? prev.base_ativa,
            }))
          }
          return
        }
        const params = new URLSearchParams({
          sort:
            listingTodos ||
            mode === 'novos' ||
            mode === 'sem_servicos' ||
            (mode === 'search' && (hasUrlFilter || hasServiceFilter || listingTodos))
              ? 'name'
              : 'urgency',
          limit: listingTodos ? '500' : mode === 'search' ? '100' : '250',
        })
        if (mode === 'reactivate') {
          params.set('queue', queue)
          if (queue !== 'no_cadence') params.set('pending', 'true')
        } else if (mode === 'ativados') {
          params.set('queue', 'ativados')
        } else if (mode === 'novos') {
          params.set('queue', 'novos')
          if (novosDay) params.set('day', novosDay)
        } else if (mode === 'sem_servicos') {
          params.set('no_services', '1')
          if (novosDay) params.set('day', novosDay)
        } else {
          if (debouncedQuery) params.set('q', debouncedQuery)
          if (urlChannel) params.set('channel', urlChannel)
          if (urlStatus) params.set('status', urlStatus)
          if (hasUrlFilter || listingTodos) params.set('limit', listingTodos ? '500' : '250')
          if (serviceFamily) {
            params.set('service', serviceFamily)
            if (serviceDateRange.from) params.set('last_done_from', serviceDateRange.from)
            if (serviceDateRange.to) params.set('last_done_to', serviceDateRange.to)
            params.set('limit', '250')
          }
        }
        // Badges: counts=1 em paralelo + queues no meta da lista.
        // Fila ativa: meta.total da lista filtrada é a fonte de verdade do badge.
        const countsPromise =
          mode === 'reactivate' || mode === 'novos' || mode === 'sem_servicos' || mode === 'ativados'
            ? apiFetch('/api/contacts?counts=1', { cache: 'no-store' })
                .then((r) => r.json())
                .catch(() => null)
            : Promise.resolve(null)
        const res = await apiFetch(`/api/contacts?${params}`, { cache: 'no-store' })
        const json = await res.json()
        const countsJson = await countsPromise
        if (cancelled) return
        if (json.error) setError(json.error)
        else {
          setError(null)
          if (json.meta?.sync) setSyncMeta(json.meta.sync as ContactsSyncMeta)
          setContacts(json.data ?? [])
          const total = asQueueCount(json.meta?.total)
          setTotalInBase(total)
          const q = (countsJson?.meta?.queues ?? json.meta?.queues) as
            | Record<string, unknown>
            | undefined
          setQueueCounts((prev) => {
            const next = { ...prev }
            if (q) {
              const overdue = asQueueCount(q.overdue)
              const dueSoon = asQueueCount(q.due_soon)
              const scheduled = asQueueCount(q.scheduled)
              const noCadence = asQueueCount(q.no_cadence)
              const novos = asQueueCount(q.novos)
              const semServicos = asQueueCount(q.sem_servicos)
              const ativados = asQueueCount(q.ativados)
              const baseAtiva = asQueueCount(q.base_ativa)
              if (overdue != null) next.overdue = overdue
              if (dueSoon != null) next.due_soon = dueSoon
              if (scheduled != null) next.scheduled = scheduled
              if (noCadence != null) next.no_cadence = noCadence
              if (novos != null) next.novos = novos
              if (semServicos != null) next.sem_servicos = semServicos
              if (ativados != null) next.ativados = ativados
              if (baseAtiva != null) next.base_ativa = baseAtiva
            }
            // Badge da fila/aba ativa = total da resposta (bate com a lista).
            if (total != null) {
              if (mode === 'reactivate') next[queue] = total
              else if (mode === 'novos') next.novos = total
              else if (mode === 'sem_servicos') next.sem_servicos = total
              else if (mode === 'ativados') next.ativados = total
              else if (listingTodos) next.base_ativa = total
            }
            return next
          })
        }
      } catch (e) {
        if (!cancelled) setError(String(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    mode,
    debouncedQuery,
    queue,
    novosDay,
    urlChannel,
    urlStatus,
    serviceFamily,
    serviceDatePreset,
    customFrom,
    customTo,
    hasServiceFilter,
    serviceDateRange.from,
    serviceDateRange.to,
    listingTodos,
  ])

  const visible = contacts
  const hasUrlFilter = Boolean(urlChannel || urlStatus)

  const countLabel =
    listingTodos
      ? `${visible.length} contato${visible.length === 1 ? '' : 's'}${
          totalInBase != null && totalInBase > visible.length ? ` de ${totalInBase}` : ''
        } · A–Z`
      : mode === 'search'
      ? debouncedQuery || hasUrlFilter || hasServiceFilter
        ? `${visible.length} contato${visible.length === 1 ? '' : 's'}${
            totalInBase != null && totalInBase > visible.length ? ` de ${totalInBase}` : ''
          }`
        : 'busque na base'
      : mode === 'novos'
        ? `${visible.length} novo${visible.length === 1 ? '' : 's'} cliente${visible.length === 1 ? '' : 's'} · ${NOVOS_WINDOW_DAYS} dias${
            totalInBase != null && totalInBase > visible.length ? ` de ${totalInBase}` : ''
          }`
        : mode === 'sem_servicos'
          ? `${visible.length} sem serviço${
              totalInBase != null && totalInBase > visible.length ? ` de ${totalInBase}` : ''
            }`
          : mode === 'ativados'
            ? `${visible.length} ativado${visible.length === 1 ? '' : 's'}${
                totalInBase != null && totalInBase > visible.length ? ` de ${totalInBase}` : ''
              }`
            : `${visible.length} na fila${
              totalInBase != null && totalInBase > visible.length ? ` · ${totalInBase} no total` : ''
            }`

  const emptyCopy =
    listingTodos
      ? 'Nenhum contato na sua carteira ainda.'
      : mode === 'search'
      ? debouncedQuery || hasUrlFilter || hasServiceFilter
        ? hasServiceFilter
          ? `Ninguém da sua carteira fez ${serviceFamilyLabel(serviceFamily || '')} nesse período.`
          : 'Nenhum contato encontrado.'
        : isProWallet && proShell === 'por_servico'
          ? 'Escolha um serviço acima para listar quem veio pela última vez.'
          : isProWallet
            ? 'Digite um nome ou telefone da sua carteira.'
            : 'Digite um nome ou telefone para buscar na base.'
      : mode === 'novos'
        ? `Nenhum cadastro de novos clientes nos últimos ${NOVOS_WINDOW_DAYS} dias.`
        : mode === 'sem_servicos'
          ? 'Ninguém fora do funil — todo contato tem retorno previsto.'
          : mode === 'ativados'
            ? 'Ninguém aguardando retorno — use Reativar na fila ao lado.'
            : queue === 'overdue'
            ? 'Nenhum atrasado (cadência vencida com visita registrada).'
            : queue === 'due_soon'
              ? `Nenhum vencendo nos próximos ${DUE_SOON_DAYS} dias.`
              : queue === 'no_cadence'
                ? 'Ninguém com visita sem cadência — inventário Avec já tem ritmo de retorno.'
                : `Nenhum agendado hoje ou nos próximos ${SCHEDULED_SOON_DAYS} dias.`

  return (
    <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-5 px-5 py-6 lg:gap-6 lg:px-8 lg:py-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[0.65rem] uppercase tracking-[0.25em] text-gold lg:hidden">Contatos</p>
          <h1 className="mt-1 text-xl font-semibold lg:mt-0 lg:text-2xl">Contatos</h1>
          <p className="mt-0.5 text-xs text-muted">
            {isProWallet && proShell === 'pra_ligar'
              ? queue === 'no_cadence'
                ? 'Visita sem ritmo — defina cadência e chame no WhatsApp'
                : 'Pra ligar: atrasados, vencendo (14d) e agendados da sua carteira'
              : isProWallet && proShell === 'todos'
                ? 'Toda a sua carteira, sem filtro de cadência · ordem A–Z'
              : isProWallet && proShell === 'por_servico'
                ? hasServiceFilter
                  ? `${serviceFamilyLabel(serviceFamily || '')}${
                      serviceDatePreset === 'any'
                        ? ''
                        : serviceDatePreset === 'custom'
                          ? ' · período personalizado'
                          : ` · últimos ${serviceDatePreset} dias`
                    }`
                  : 'Escolha o serviço e quando a cliente veio pela última vez'
                : isProWallet && proShell === 'buscar'
                  ? 'Busque por nome ou telefone na sua carteira'
                  : mode === 'reactivate'
                    ? queue === 'no_cadence'
                      ? 'Visita na Avec sem cadência — defina o ritmo e ative o retorno'
                      : 'Reative quem está atrasado, vencendo ou agendado'
                    : mode === 'ativados'
                      ? 'Chamados pelo painel — aguardando agenda ou visita na Avec (30 dias)'
                      : mode === 'novos'
                        ? `Lead dos últimos ${NOVOS_WINDOW_DAYS} dias sem cliente cadastrado na Avec ainda (Novos clientes)`
                        : mode === 'sem_servicos'
                          ? 'Passou dos 30 dias e segue sem retorno previsto — triar ou marcar perdido'
                          : hasServiceFilter
                            ? `Serviço ${serviceFamilyLabel(serviceFamily || '')}${
                                serviceDatePreset === 'any'
                                  ? ''
                                  : serviceDatePreset === 'custom'
                                    ? ' · período personalizado'
                                    : ` · últimos ${serviceDatePreset} dias`
                              }`
                            : hasUrlFilter
                              ? `Filtro${urlChannel ? ` ${channelLabel(urlChannel)}` : ''}${
                                  urlStatus ? ` · status ${urlStatus}` : ''
                                }`
                              : 'Busque por nome ou telefone em toda a base'}
            {' · '}
            {countLabel}
          </p>
          {queueCounts.base_ativa > 0 ? (
            <p className="mt-1 text-[0.7rem] text-muted">
              Entrada no mês: {queueCounts.base_ativa.toLocaleString('pt-BR')}
              {canOpenVisao ? (
                <>
                  {' · '}
                  <Link
                    href="/dashboard"
                    className="text-gold/90 underline-offset-2 hover:underline"
                  >
                    ver Funil CRM
                  </Link>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <div className="shrink-0 lg:w-72">
          <PrimaryButton onClick={() => setFormOpen(true)}>
            <Plus size={20} strokeWidth={2.4} />
            Novo contato
          </PrimaryButton>
        </div>
      </div>

      {!isProWallet ? (
        <button
          type="button"
          onClick={() => selectMode('novos')}
          aria-pressed={mode === 'novos'}
          className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${
            mode === 'novos'
              ? 'border-gold/50 bg-gold/10'
              : 'border-border bg-card hover:border-gold/30'
          }`}
        >
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <UserPlus size={16} className="text-gold" />
              Novos clientes
            </p>
            <p className="mt-0.5 text-[0.7rem] leading-snug text-muted">
              Últimos {NOVOS_WINDOW_DAYS} dias — ainda sem vínculo no banco Avec
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-gold/15 px-3 py-1 text-sm font-semibold tabular-nums text-gold">
            {queueCounts.novos}
          </span>
        </button>
      ) : null}

      {isProWallet ? (
        <div
          role="tablist"
          aria-label="Carteira do profissional"
          className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-card p-1 sm:grid-cols-4"
        >
          {(
            [
              {
                id: 'pra_ligar' as const,
                label: 'Pra ligar',
                count: queueCounts.overdue + queueCounts.due_soon,
              },
              {
                id: 'todos' as const,
                label: 'Todos',
                count: queueCounts.base_ativa,
              },
              { id: 'por_servico' as const, label: 'Por serviço' },
              { id: 'buscar' as const, label: 'Buscar' },
            ] as const
          ).map((tab) => {
            const active = proShell === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectProShell(tab.id)}
                className={`rounded-xl py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
                  active ? 'bg-gold/15 text-gold' : 'text-muted active:text-foreground'
                }`}
              >
                {tab.label}
                {'count' in tab && typeof tab.count === 'number' ? (
                  <span className="ml-1 tabular-nums opacity-80">{tab.count}</span>
                ) : null}
              </button>
            )
          })}
        </div>
      ) : (
        <div
          role="tablist"
          aria-label="Modo da lista"
          className="grid grid-cols-2 gap-1 rounded-2xl border border-border bg-card p-1 sm:grid-cols-5"
        >
          {(
            [
              { id: 'reactivate' as const, label: 'Reativar' },
              { id: 'ativados' as const, label: 'Ativados', count: queueCounts.ativados },
              { id: 'novos' as const, label: 'Novos clientes' },
              { id: 'sem_servicos' as const, label: 'Sem serviço' },
              { id: 'search' as const, label: 'Buscar' },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectMode(tab.id)}
                className={`rounded-xl py-2.5 text-xs font-semibold transition-colors sm:text-sm ${
                  active ? 'bg-gold/15 text-gold' : 'text-muted active:text-foreground'
                }`}
              >
                {tab.label}
                {'count' in tab && typeof tab.count === 'number' ? (
                  <span className="ml-1 tabular-nums opacity-80">{tab.count}</span>
                ) : tab.id === 'novos' ? (
                  <span className="ml-1 tabular-nums opacity-80">{queueCounts.novos}</span>
                ) : tab.id === 'sem_servicos' ? (
                  <span className="ml-1 tabular-nums opacity-80">{queueCounts.sem_servicos}</span>
                ) : null}
              </button>
            )
          })}
        </div>
      )}

      {mode === 'ativados' && (
        <p className="px-0.5 text-[0.7rem] leading-snug text-muted/80">
          Entra aqui ao clicar Reativar (fila Reativar ou ficha) ou Chamar em Sem serviço. Sai
          automaticamente quando o sync Avec registrar agenda ou visita — ou após 30 dias sem
          retorno.
        </p>
      )}

      {mode === 'reactivate' && (
        <div className="flex flex-col gap-2">
          <div className="no-scrollbar flex gap-2 overflow-x-auto">
            {(
              [
                { id: 'overdue' as const, label: 'Atrasados', count: queueCounts.overdue },
                { id: 'due_soon' as const, label: 'Vencendo', count: queueCounts.due_soon },
                { id: 'scheduled' as const, label: 'Agendados', count: queueCounts.scheduled },
                {
                  id: 'no_cadence' as const,
                  label: isProWallet ? 'Sem ritmo' : 'Sem cadência',
                  count: queueCounts.no_cadence,
                },
              ] as const
            ).map((q) => {
              const active = queue === q.id
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    setLoading(true)
                    setQueue(q.id)
                  }}
                  aria-pressed={active}
                  className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-gold bg-gold/15 text-gold'
                      : 'border-border bg-card text-muted active:text-foreground'
                  }`}
                >
                  {q.label}
                  <span className="ml-1.5 tabular-nums opacity-80">{q.count}</span>
                </button>
              )
            })}
          </div>
          <p className="px-0.5 text-[0.7rem] leading-snug text-muted/80">
            {queue === 'overdue'
              ? 'Atrasados: cadência já passou — visita registrada e sem retorno no prazo.'
              : queue === 'due_soon'
                ? `Vencendo: retorno previsto nos próximos ${DUE_SOON_DAYS} dias (ainda não atrasou).`
                : queue === 'no_cadence'
                  ? isProWallet
                    ? 'Sem ritmo: visita registrada, mas sem ciclo de retorno. Abra a ficha, defina a cadência do serviço real e chame no WhatsApp.'
                    : 'Sem cadência: tem visita (inclui Atendimento/backfill Avec), mas nenhum serviço ativo gera data de retorno. Abra a ficha, defina a cadência do serviço real e use Ativar no WhatsApp — aí a pessoa entra no funil Atrasados/Vencendo.'
                  : `Agendados: agenda Avec + comanda aberta do dia (mesmo sem horário de booking), hoje até +${SCHEDULED_SOON_DAYS}d — janela vem do sync full/agenda (fast cobre só ontem→amanhã). Conta pessoa.`}
          </p>
        </div>
      )}

      {mode === 'novos' && (
        <p className="px-0.5 text-[0.7rem] leading-snug text-muted/80">
          Novos clientes: lead que chegou pela Avec (agenda/atendimento), mas o ROM abriu cadastro
          porque o cliente ainda não existe no banco Avec (`avec_client_id` vazio). Não é “1ª
          visita no salão” do Cérebro/Visão. Fica aqui por {NOVOS_WINDOW_DAYS} dias; sai antes se
          fizer um serviço com cadência, e aí passa a aparecer em Vencendo/Atrasados.
        </p>
      )}

      {mode === 'sem_servicos' && (
        <p className="px-0.5 text-[0.7rem] leading-snug text-muted/80">
          Sem serviço: passou dos {NOVOS_WINDOW_DAYS} dias e continua sem retorno previsto (nenhum
          serviço ativo com visita e cadência). Ninguém vai cobrar essas pessoas sozinho — ou você
          reativa, ou marca como Perdido na ficha, que é o que tira da lista.
        </p>
      )}

      {mode === 'search' && (
        <div className="flex flex-col gap-3">
          {(!isProWallet || proShell === 'buscar') && (
            <div className="relative">
              <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoFocus
                aria-label="Buscar por nome ou telefone"
                placeholder="Nome ou telefone"
                className="w-full rounded-2xl border border-border bg-card py-3.5 pl-12 pr-12 text-base outline-none focus:border-gold"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted active:text-foreground"
                >
                  <X size={18} />
                </button>
              )}
            </div>
          )}

          {isProWallet && serviceOptions.length > 0 && proShell === 'por_servico' ? (
            <div className="flex flex-col gap-2">
              <p className="px-0.5 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-muted">
                Serviço · última vez
              </p>
              <div className="no-scrollbar flex gap-2 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true)
                    setServiceFamily(null)
                    setServiceDatePreset('any')
                  }}
                  aria-pressed={!serviceFamily}
                  className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                    !serviceFamily
                      ? 'border-gold bg-gold/15 text-gold'
                      : 'border-border bg-card text-muted active:text-foreground'
                  }`}
                >
                  Todos
                </button>
                {serviceOptions.map((opt) => {
                  const active = serviceFamily === opt.key
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        setLoading(true)
                        setServiceFamily(opt.key)
                      }}
                      aria-pressed={active}
                      className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-gold bg-gold/15 text-gold'
                          : 'border-border bg-card text-muted active:text-foreground'
                      }`}
                    >
                      {opt.label}
                      <span className="ml-1.5 tabular-nums opacity-80">{opt.count}</span>
                    </button>
                  )
                })}
              </div>

              {serviceFamily ? (
                <div className="flex flex-col gap-2">
                  <div className="no-scrollbar flex gap-2 overflow-x-auto">
                    {(
                      [
                        { id: 'any' as const, label: 'Qualquer data' },
                        { id: '30' as const, label: '30 dias' },
                        { id: '60' as const, label: '60 dias' },
                        { id: '90' as const, label: '90 dias' },
                        { id: 'custom' as const, label: 'Personalizado' },
                      ] as const
                    ).map((p) => {
                      const active = serviceDatePreset === p.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setLoading(true)
                            setServiceDatePreset(p.id)
                          }}
                          aria-pressed={active}
                          className={`shrink-0 rounded-full border px-3 py-1.5 text-[0.7rem] font-semibold transition-colors ${
                            active
                              ? 'border-gold bg-gold/15 text-gold'
                              : 'border-border bg-card text-muted active:text-foreground'
                          }`}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                  {serviceDatePreset === 'custom' ? (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1 text-[0.65rem] text-muted">
                        De
                        <input
                          type="date"
                          value={customFrom}
                          onChange={(e) => {
                            setLoading(true)
                            setCustomFrom(e.target.value)
                          }}
                          className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-gold"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[0.65rem] text-muted">
                        Até
                        <input
                          type="date"
                          value={customTo}
                          onChange={(e) => {
                            setLoading(true)
                            setCustomTo(e.target.value)
                          }}
                          className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-gold"
                        />
                      </label>
                    </div>
                  ) : null}
                  <p className="px-0.5 text-[0.7rem] leading-snug text-muted/80">
                    Lista quem fez {serviceFamilyLabel(serviceFamily)} com você
                    {serviceDatePreset === 'any'
                      ? ' — ordenado pela última vez.'
                      : serviceDatePreset === 'custom'
                        ? ' no período escolhido.'
                        : ` nos últimos ${serviceDatePreset} dias.`}
                  </p>
                </div>
              ) : (
                <p className="px-0.5 text-[0.7rem] leading-snug text-muted/80">
                  Escolha um serviço para ver quem fez pela última vez — dá para limitar por
                  período (30/60/90 dias).
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}

      {syncMeta?.agenda_stale && (
        <div className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground/90">
          {syncMeta.never_synced
            ? 'Nenhum sync Avec registrado — agendados até +7d podem estar vazios até o primeiro full/agenda.'
            : 'Agenda +7d pode estar incompleta: full/agenda desatualizado. O fast cobre só ontem/hoje/amanhã; agendamentos da semana dependem do cron full/agenda (1×/dia) ou do botão Admin.'}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted">
          Não foi possível carregar ({error}). Confirme se o banco está configurado.
        </div>
      )}

      <div
        className={`overflow-hidden rounded-2xl border border-border bg-card transition-opacity duration-200 ${
          loading && visible.length > 0 ? 'opacity-60' : 'opacity-100'
        }`}
      >
        {loading && visible.length === 0 && (
          <div className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-muted">
            <Loader2 size={16} className="animate-spin text-gold" />
            Carregando…
          </div>
        )}

        {!error && visible.length === 0 && !loading && (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <p className="text-sm text-muted">{emptyCopy}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {(mode === 'reactivate' || mode === 'novos') && (
                <button
                  type="button"
                  onClick={() => {
                    setIgnoreUrlFilters(true)
                    setLoading(true)
                    setMode('search')
                  }}
                  className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-gold"
                >
                  Buscar contato
                </button>
              )}
              <button
                type="button"
                onClick={() => setFormOpen(true)}
                className="rounded-full border border-gold/40 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold"
              >
                Novo contato
              </button>
            </div>
          </div>
        )}

        {visible.length > 0 &&
          visible.map((c, i) => {
            const q = contactQueue(c)
            const wa = whatsappHrefFor(c)
            const dayKey =
              mode === 'reactivate' && queue === 'scheduled' && c.next_scheduled_at
                ? toSalonDateIso(c.next_scheduled_at)
                : null
            const prevDayKey =
              i > 0 &&
              mode === 'reactivate' &&
              queue === 'scheduled' &&
              visible[i - 1]?.next_scheduled_at
                ? toSalonDateIso(visible[i - 1]!.next_scheduled_at!)
                : null
            const dayHeader =
              dayKey && dayKey !== prevDayKey && c.next_scheduled_at
                ? fmtScheduleParts(c.next_scheduled_at).day
                : null
            const createdParts =
              mode === 'novos' || mode === 'sem_servicos'
                ? fmtScheduleParts(c.created_at)
                : null
            const serviceDoneParts = c.service_last_done_at
              ? fmtScheduleParts(c.service_last_done_at)
              : null
            const secondaryLine = listingTodos
              ? c.top_action?.trim() || 'Na carteira'
              : mode === 'search' && hasServiceFilter && serviceDoneParts
                ? `${serviceFamilyLabel(serviceFamily || '')} · ${serviceDoneParts.date}`
                : mode === 'ativados' && c.outreach_at
                ? `Ativado há ${daysSinceOutreach(c.outreach_at)}d · ${serviceLine(c, q)}`
                : mode === 'novos'
                ? `${channelLabel(c.channel)}${createdParts ? ` · ${createdParts.date} ${createdParts.time}` : ''}`
                : mode === 'sem_servicos'
                  ? `${channelLabel(c.channel)}${createdParts ? ` · entrou ${createdParts.date}` : ''}`
                  : serviceLine(c, mode === 'reactivate' ? queue : q)
            const outreachListMode: 'reactivate' | 'sem_servicos' | 'novos' =
              mode === 'novos'
                ? 'novos'
                : mode === 'sem_servicos'
                  ? 'sem_servicos'
                  : 'reactivate'
            return (
              <div key={c.id}>
                {dayHeader && (
                  <div className="border-b border-border bg-surface/60 px-3 py-2 sm:px-4">
                    <p className="text-[0.65rem] font-semibold uppercase tracking-[0.18em] text-muted">
                      {dayHeader}
                    </p>
                  </div>
                )}
                <div className="flex items-stretch gap-2 border-b border-border px-3 py-3 last:border-0 sm:px-4">
                  <Link
                    href={`/contatos/${c.id}?returnTo=${encodeURIComponent('/contatos')}`}
                    className="flex min-w-0 flex-1 items-center gap-3 active:opacity-90"
                  >
                    <Avatar name={c.name || c.phone || '?'} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium">{c.name || c.phone || 'Sem nome'}</p>
                        {listingTodos
                          ? null
                          : urgencyBadge(
                              mode === 'ativados'
                                ? 'ativados'
                                : mode === 'novos'
                                  ? 'novos'
                                  : mode === 'sem_servicos'
                                    ? 'sem_servicos'
                                    : mode === 'reactivate'
                                      ? queue
                                      : q,
                            )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {c.phone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone size={11} />
                            {c.phone}
                          </span>
                        ) : (
                          'Sem telefone'
                        )}
                        <span aria-hidden> · </span>
                        <span className="text-foreground/80">{secondaryLine}</span>
                      </p>
                    </div>
                  </Link>
                  {wa ? (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => logOutreach(c.id, outreachListMode)}
                      aria-label={
                        mode === 'novos' || mode === 'sem_servicos'
                          ? `Chamar ${c.name || 'contato'} no WhatsApp`
                          : mode === 'reactivate' && queue === 'no_cadence'
                            ? `Ativar ${c.name || 'contato'} no WhatsApp`
                            : `Reativar ${c.name || 'contato'} no WhatsApp`
                      }
                      className="flex shrink-0 items-center justify-center gap-1.5 self-center rounded-xl border border-success/40 bg-success/10 px-3.5 py-3 text-xs font-semibold text-success active:scale-[0.98] sm:min-w-[7.5rem]"
                    >
                      <MessageSquare size={14} />
                      <span className="hidden sm:inline">
                        {isProWallet
                          ? 'WhatsApp'
                          : mode === 'novos' || mode === 'sem_servicos'
                            ? 'Chamar'
                            : mode === 'reactivate' && queue === 'no_cadence'
                              ? 'Ativar'
                              : 'Reativar'}
                      </span>
                    </a>
                  ) : (
                    <span className="flex shrink-0 items-center self-center px-2 text-[0.65rem] text-muted">
                      Sem WA
                    </span>
                  )}
                </div>
              </div>
            )
          })}
      </div>

      {formOpen && (
        <NewContactSheet
          onClose={() => setFormOpen(false)}
          onCreated={(createdName) => {
            selectProShell('buscar')
            setQuery(createdName)
            setDebouncedQuery(createdName.trim())
          }}
        />
      )}
    </main>
  )
}

function NewContactSheet({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (name: string) => void
}) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [serviceName, setServiceName] = useState('')
  const [serviceCategory, setServiceCategory] = useState('corte')
  const [cadence, setCadence] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setFormError(null)
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 8) {
      setFormError('Telefone com pelo menos 8 dígitos')
      setSubmitting(false)
      return
    }
    try {
      const services =
        serviceName.trim().length > 0
          ? [
              {
                name: serviceName.trim(),
                category: serviceCategory,
                cadenceDays: cadence ? Number(cadence) : undefined,
              },
            ]
          : undefined

      const res = await apiFetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, notes: notes || undefined, services }),
      })
      const json = await res.json()
      if (!res.ok || json.error) {
        setFormError(json.error ?? 'Erro ao salvar')
        return
      }
      posthog.capture('contact_created', {
        has_service: serviceName.trim().length > 0,
        service_category: serviceName.trim().length > 0 ? serviceCategory : undefined,
        has_cadence: cadence.length > 0,
      })
      onCreated(name.trim())
      onClose()
    } catch (err) {
      setFormError(String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center lg:p-6" onClick={onClose}>
      <div className="animate-fade-in absolute inset-0 bg-black/60" />
      <div
        className="animate-slide-up relative w-full max-w-md rounded-t-2xl border-t border-border bg-card-elevated p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] lg:animate-rise lg:max-w-lg lg:rounded-2xl lg:border lg:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border" />
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">Novo contato</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-muted active:text-foreground">
            <X size={22} />
          </button>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label="Nome">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
              className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-base outline-none focus:border-gold"
              placeholder="Nome do cliente"
            />
          </Field>
          <Field label="Telefone (mín. 8 dígitos)">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              type="tel"
              inputMode="tel"
              className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-base outline-none focus:border-gold"
              placeholder="(11) 90000-0000"
            />
          </Field>
          <Field label="Observações (opcional)">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              className="w-full resize-none rounded-xl border border-border bg-surface px-4 py-3 text-base outline-none focus:border-gold"
              placeholder="Ex.: quer agendar coloração"
            />
          </Field>

          <div className="rounded-xl border border-border bg-surface/50 p-4">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-muted">Serviço inicial (opcional)</p>
            <div className="flex flex-col gap-3">
              <input
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                placeholder="Ex.: Corte feminino"
                className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-base outline-none focus:border-gold"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={serviceCategory}
                  onChange={(e) => setServiceCategory(e.target.value)}
                  className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-base outline-none focus:border-gold"
                >
                  {Object.entries(CATEGORY_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
                <input
                  value={cadence}
                  onChange={(e) => setCadence(e.target.value)}
                  type="number"
                  placeholder="Cadência (dias)"
                  className="w-full rounded-xl border border-border bg-surface px-4 py-3 text-base outline-none focus:border-gold"
                />
              </div>
            </div>
          </div>

          {formError && <p className="text-sm text-danger">{formError}</p>}

          <PrimaryButton type="submit" disabled={submitting}>
            {submitting ? 'Salvando…' : 'Salvar contato'}
          </PrimaryButton>
        </form>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs uppercase tracking-wide text-muted">{label}</span>
      {children}
    </label>
  )
}
