import type { Company } from '@/lib/flow/types'
import type { RomPanelId } from '@/lib/brand'

/** Sócios — só Henrique Tenório e Romeu Felipe veem no Flow. */
export const HENRIQUE_ROMEO_COMPANY_ID = 'cmp_henrique_romeo'

const HENRIQUE_E_ROMEO: Company = {
  id: HENRIQUE_ROMEO_COMPANY_ID,
  name: 'Henrique e Romeo',
  legal_name: 'Henrique e Romeo',
  slug: 'henrique-e-romeo',
  initials: 'HR',
  color: '#B08B57',
  is_active: true,
}

function personMatchKey(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Card "Henrique e Romeo" no seletor do Flow.
 * Aceita só Romeu* ou Henrique Tenório — nunca Pedro/Carlos/Antonio Henrique.
 */
export function canAccessHenriqueRomeoCompany(personName: string | null | undefined): boolean {
  const key = personMatchKey(personName)
  if (!key) return false
  const tokens = key.split(/\s+/).filter(Boolean)
  const first = tokens[0] ?? ''
  if (first === 'romeu') return true
  if (first === 'henrique' && tokens.includes('tenorio')) return true
  return false
}

export function filterCompanyIdsForFlowUser(
  companyIds: readonly string[],
  personName: string | null | undefined,
): string[] {
  const allowHr = canAccessHenriqueRomeoCompany(personName)
  return companyIds.filter((id) => id !== HENRIQUE_ROMEO_COMPANY_ID || allowHr)
}

export function filterCompaniesForFlowUser<T extends { id: string }>(
  companies: readonly T[],
  personName: string | null | undefined,
): T[] {
  const allowHr = canAccessHenriqueRomeoCompany(personName)
  return companies.filter((c) => c.id !== HENRIQUE_ROMEO_COMPANY_ID || allowHr)
}

const BRASIL_COMPANIES: Company[] = [
  {
    id: 'cmp_baru_brasil',
    name: 'Baru Bistro Brasil',
    legal_name: 'Baru Bistro Brasil Ltda.',
    slug: 'baru-bistro-brasil',
    initials: 'BBB',
    color: '#C4A574',
    is_active: true,
  },
  {
    id: 'cmp_concept_brasil',
    name: 'Rom Concept Brasil',
    legal_name: 'Rom Concept Brasil Ltda.',
    slug: 'rom-concept-brasil',
    initials: 'RCB',
    color: '#8C6B4A',
    is_active: true,
  },
  HENRIQUE_E_ROMEO,
]

const IGUATEMI_COMPANIES: Company[] = [
  {
    id: 'cmp_baru_iguatemi',
    name: 'Baru Bistro Iguatemi',
    legal_name: 'Baru Bistro Iguatemi Ltda.',
    slug: 'baru-bistro-iguatemi',
    initials: 'BBI',
    color: '#C4A574',
    is_active: true,
  },
  {
    id: 'cmp_concept_iguatemi',
    name: 'Rom Concept Iguatemi',
    legal_name: 'Rom Concept Iguatemi Ltda.',
    slug: 'rom-concept-iguatemi',
    initials: 'RCI',
    color: '#8C6B4A',
    is_active: true,
  },
  HENRIQUE_E_ROMEO,
]

export const FLOW_CATEGORIES = [
  { id: 'cat_viagem', name: 'Viagem', color: '#8C6B4A', is_active: true },
  { id: 'cat_alim', name: 'Alimentação', color: '#C4A574', is_active: true },
  { id: 'cat_esc', name: 'Escritório', color: '#6B5A48', is_active: true },
  { id: 'cat_soft', name: 'Software', color: '#9A7B52', is_active: true },
  { id: 'cat_outros', name: 'Outros', color: '#7A7268', is_active: true },
] as const

/** Empresas do RomFlow visíveis nesta intranet — nunca as da outra unidade. */
export function companiesForPanel(panel: RomPanelId): Company[] {
  return panel === 'iguatemi' ? IGUATEMI_COMPANIES : BRASIL_COMPANIES
}

export function isCompanyAllowedOnPanel(panel: RomPanelId, companyId: string): boolean {
  return companiesForPanel(panel).some((company) => company.id === companyId)
}
