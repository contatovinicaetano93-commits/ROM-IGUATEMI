import { isIntranetPath } from '@/lib/intranet/paths'
import { hasPanelModule, type GrantableModuleKey } from '@/lib/intranet/modules'
import {
  isProfessionalHiddenPath,
  isProfessionalStaff,
} from '@/lib/intranet/professional-nav'
import type { AuthRole } from '@/lib/auth'

function isFinanceAllowedAdminApi(pathname: string) {
  return (
    pathname === '/api/admin/revenue-backfill' ||
    pathname === '/api/admin/analytics-backfill' ||
    pathname === '/api/admin/cadence-official-backfill'
  )
}

export function isFinancePath(pathname: string) {
  return (
    pathname === '/financeiro' ||
    pathname.startsWith('/financeiro/') ||
    pathname.startsWith('/api/financeiro/') ||
    isFinanceAllowedAdminApi(pathname)
  )
}

export function isRelatoriosPath(pathname: string) {
  return (
    pathname === '/relatorios' ||
    pathname.startsWith('/relatorios/') ||
    pathname.startsWith('/api/relatorios/')
  )
}

export function isStockPath(pathname: string) {
  return pathname === '/estoque' || pathname.startsWith('/estoque/') || pathname.startsWith('/api/estoque/')
}

export function isOnboardingPath(pathname: string) {
  return pathname === '/onboarding' || pathname.startsWith('/onboarding/') || pathname.startsWith('/api/onboarding/')
}

export function isHojePath(pathname: string) {
  return pathname === '/hoje' || pathname.startsWith('/api/hoje')
}

export function isPipelinePath(pathname: string) {
  return pathname === '/pipeline' || pathname.startsWith('/api/pipeline')
}

export function isContatosPath(pathname: string) {
  return (
    pathname === '/contatos' ||
    pathname.startsWith('/contatos/') ||
    pathname.startsWith('/api/contacts') ||
    pathname.startsWith('/api/services') ||
    pathname.startsWith('/api/schedule') ||
    pathname.startsWith('/api/recommendations') ||
    pathname.startsWith('/api/reactivation')
  )
}

export function isDashboardPath(pathname: string) {
  if (pathname === '/api/kpis/meu-faturamento' || pathname.startsWith('/api/kpis/meu-faturamento/')) {
    return false
  }
  if (pathname === '/api/kpis/resumo-do-dia' || pathname.startsWith('/api/kpis/resumo-do-dia/')) {
    return false
  }
  return pathname === '/dashboard' || pathname.startsWith('/api/kpis')
}

export function isAtivacoesPath(pathname: string) {
  return (
    pathname === '/ativacoes' ||
    pathname.startsWith('/ativacoes/') ||
    pathname === '/api/ativacoes' ||
    pathname.startsWith('/api/ativacoes/')
  )
}

export function isChecksDiarioPath(pathname: string) {
  return (
    pathname === '/checks-diario' ||
    pathname.startsWith('/checks-diario/') ||
    pathname === '/api/checks-diario' ||
    pathname.startsWith('/api/checks-diario/')
  )
}

export function isCurriculosPath(pathname: string) {
  return (
    pathname === '/curriculos' ||
    pathname.startsWith('/curriculos/') ||
    pathname === '/api/curriculos' ||
    pathname.startsWith('/api/curriculos/')
  )
}

export function isSalaReuniaoPath(pathname: string) {
  return (
    pathname === '/sala-reuniao' ||
    pathname.startsWith('/sala-reuniao/') ||
    pathname === '/api/sala-reuniao' ||
    pathname.startsWith('/api/sala-reuniao/')
  )
}

export function isFolhaPath(pathname: string) {
  return (
    pathname === '/folha' ||
    pathname.startsWith('/folha/') ||
    pathname === '/api/folha' ||
    pathname.startsWith('/api/folha/')
  )
}

export function isMeuFaturamentoPath(pathname: string) {
  return (
    pathname === '/meu-faturamento' ||
    pathname.startsWith('/meu-faturamento/') ||
    pathname === '/api/kpis/meu-faturamento' ||
    pathname.startsWith('/api/kpis/meu-faturamento/')
  )
}

export function isResumoDoDiaPath(pathname: string) {
  return (
    pathname === '/resumo-do-dia' ||
    pathname.startsWith('/resumo-do-dia/') ||
    pathname === '/api/kpis/resumo-do-dia' ||
    pathname.startsWith('/api/kpis/resumo-do-dia/')
  )
}

function isLgpdAnonymizePath(pathname: string) {
  return /^\/api\/contacts\/[^/]+\/anonymize$/.test(pathname)
}

export function isAdminOpsPath(pathname: string) {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/api/avec/sync' ||
    pathname.startsWith('/api/avec/sync/') ||
    pathname === '/api/avec/purge-snapshots' ||
    pathname === '/api/avec/refresh-token' ||
    pathname === '/api/seed' ||
    (pathname.startsWith('/api/admin/') && !isFinanceAllowedAdminApi(pathname)) ||
    pathname === '/api/lgpd/purge' ||
    isLgpdAnonymizePath(pathname) ||
    pathname === '/observability' ||
    pathname.startsWith('/api/observability') ||
    pathname === '/auditoria' ||
    pathname.startsWith('/auditoria/') ||
    pathname === '/api/intranet/audit'
  )
}

function isSessionApiPath(pathname: string) {
  return pathname === '/api/auth/session' || pathname === '/api/auth/logout'
}

/** Gestão de usuários — só admin (espelha `canSeeNavHref` em modules.ts). */
export function isPessoasPath(pathname: string) {
  return (
    pathname === '/pessoas' ||
    pathname.startsWith('/pessoas/') ||
    pathname === '/api/employees' ||
    pathname.startsWith('/api/employees/')
  )
}

export function canAccessProtectedPath(
  pathname: string,
  role: AuthRole | null | undefined,
  extras: readonly GrantableModuleKey[] = [],
  opts?: { professionalName?: string | null },
): boolean {
  if (!role) return false
  if (isSessionApiPath(pathname)) return true
  if (role === 'admin') return true
  if (isAdminOpsPath(pathname)) return false
  // Antes do allow amplo de isIntranetPath — staff não entra em /pessoas via URL direta.
  if (isPessoasPath(pathname)) return false
  if (isProfessionalStaff(role, opts?.professionalName) && isProfessionalHiddenPath(pathname)) {
    return false
  }
  if (isIntranetPath(pathname) || pathname === '/' || isOnboardingPath(pathname) || isHojePath(pathname)) {
    return true
  }
  if (isMeuFaturamentoPath(pathname)) return true
  if (isResumoDoDiaPath(pathname)) return true
  if (isPipelinePath(pathname)) return hasPanelModule(role, extras, 'pipeline')
  if (isContatosPath(pathname)) return hasPanelModule(role, extras, 'contatos')
  if (isFinancePath(pathname)) return hasPanelModule(role, extras, 'financeiro')
  if (isRelatoriosPath(pathname)) return hasPanelModule(role, extras, 'relatorios')
  if (isStockPath(pathname)) return hasPanelModule(role, extras, 'estoque')
  if (isDashboardPath(pathname)) return hasPanelModule(role, extras, 'dashboard')
  if (isAtivacoesPath(pathname)) return hasPanelModule(role, extras, 'ativacoes')
  if (isFolhaPath(pathname)) return hasPanelModule(role, extras, 'folha')
  if (isChecksDiarioPath(pathname)) return hasPanelModule(role, extras, 'checks_diario')
  if (isCurriculosPath(pathname)) return hasPanelModule(role, extras, 'curriculos')
  if (isSalaReuniaoPath(pathname)) {
    if (isProfessionalStaff(role, opts?.professionalName)) return false
    return hasPanelModule(role, extras, 'sala_reuniao')
  }
  return false
}
