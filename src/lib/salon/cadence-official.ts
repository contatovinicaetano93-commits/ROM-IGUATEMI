/**
 * Cadência oficial ROM — retorno esperado por família de serviço.
 * Fonte: operação do salão (não heurística Avec por categoria).
 *
 * `null` = sem ciclo padrão (não gera atrasado).
 * `undefined` no resolve = família não reconhecida → cair no fallback de categoria.
 */

const PRICE_TAIL_RE =
  /\s*[-–—]?\s*(?:r\$\s*)?\d{1,5}(?:[.,]\d{2})?(?:\s*(?:tabela|tab\.?))?\s*$/i

/**
 * Família oficial sem ciclo (`days: null`). Hoje só Make.
 * `\bmake\b` não casa "máscara"; "makeup" / "maquiagem" / "make up" entram à parte.
 * A fila Sem ritmo (SQL em contact-summary) espelha estes padrões:
 * null aqui não é cadência ausente.
 */
export const OFFICIAL_NO_CYCLE_KEY_WORDS = ['make'] as const
export const OFFICIAL_NO_CYCLE_KEY_INCLUDES = ['maquiagem', 'makeup', 'make up'] as const

/** `key` já passou por `cadenceMatchKey`. */
export function cadenceKeyIsOfficialNoCycle(key: string): boolean {
  for (const word of OFFICIAL_NO_CYCLE_KEY_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(key)) return true
  }
  return OFFICIAL_NO_CYCLE_KEY_INCLUDES.some((part) => key.includes(part))
}

/** Normaliza nome Avec (tira preço, acento, pontuação) para match. */
export function cadenceMatchKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(PRICE_TAIL_RE, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export type OfficialCadenceRule = {
  /** Id estável da família. */
  id: string
  /** Rótulo humano. */
  label: string
  /** Dias até o próximo retorno; null = sem média padrão. */
  days: number | null
}

/**
 * Regras em ordem de especificidade (primeira que casar vence).
 * Cortes: homem 30d / mulher (padrão) 150d (meio de 4–6 meses).
 */
const RULES: Array<OfficialCadenceRule & { test: (key: string) => boolean }> = [
  {
    id: 'make',
    label: 'Make',
    days: null,
    test: (k) => cadenceKeyIsOfficialNoCycle(k),
  },
  {
    id: 'brow_lamination',
    label: 'Brow lamination',
    days: 60,
    test: (k) =>
      k.includes('brow lamination') ||
      k.includes('browlamination') ||
      (k.includes('lamin') && (k.includes('brow') || k.includes('sobrancelha'))),
  },
  {
    id: 'lash_lift',
    label: 'Lash lift',
    days: 60,
    test: (k) =>
      k.includes('lash lift') ||
      k.includes('lashlift') ||
      k.includes('lifting de cilios') ||
      k.includes('lifting cilios') ||
      (k.includes('cilio') && (k.includes('lift') || k.includes('lifting'))),
  },
  {
    id: 'sobrancelha',
    label: 'Sobrancelha',
    days: 15,
    test: (k) =>
      k.includes('sobrancelha') ||
      k.includes('design de sobrancelha') ||
      /\bbrow\b/.test(k),
  },
  {
    id: 'abertura_fundo',
    label: 'Abertura de fundo',
    days: 15,
    test: (k) =>
      k.includes('abertura de fundo') ||
      k.includes('abertura fundo') ||
      (k.includes('abertura') && k.includes('fundo')),
  },
  {
    id: 'reflexo',
    label: 'Reflexo',
    days: 90,
    test: (k) =>
      k.includes('reflexo') ||
      k.includes('luzes') ||
      k.includes('balayage') ||
      k.includes('mecha'),
  },
  {
    id: 'coloracao_raiz',
    label: 'Coloração (raiz)',
    days: 15,
    test: (k) =>
      k.includes('coloracao') ||
      k.includes('color') ||
      k.includes('tintura') ||
      k.includes('tonalizante') ||
      k.includes('raiz'),
  },
  {
    id: 'corte_masculino',
    label: 'Corte masculino',
    days: 30,
    // `\bmasc\b` — não usar includes('masc'): casa "máscara".
    test: (k) =>
      k.includes('barba') ||
      (k.includes('corte') &&
        (k.includes('masculino') ||
          k.includes('homem') ||
          /\bmasc\b/.test(k))),
  },
  {
    id: 'corte_feminino',
    label: 'Corte feminino',
    days: 150,
    test: (k) => k.includes('corte') || k.includes('cabeleir') || k.includes('franja'),
  },
  {
    id: 'progressiva',
    label: 'Progressiva / queratina',
    // Não está na tabela operacional curta; 90d evita cair no fallback
    // tratamento/escova (7d) via "Escova progressiva" / redução.
    days: 90,
    test: (k) =>
      k.includes('progressiva') ||
      k.includes('queratina') ||
      k.includes('keratin') ||
      k.includes('alisamento'),
  },
  {
    id: 'tratamento',
    label: 'Tratamento / hidratação',
    days: 7,
    test: (k) =>
      k.includes('tratamento') ||
      k.includes('hidrat') ||
      k.includes('nutri') ||
      k.includes('ampola') ||
      k.includes('cronograma'),
  },
  {
    id: 'escova',
    label: 'Escova',
    days: 7,
    test: (k) => k.includes('escova'),
  },
  {
    id: 'babyliss',
    label: 'Babyliss',
    days: 7,
    test: (k) =>
      k.includes('babyliss') ||
      k.includes('baby liss') ||
      k.includes('baby liz') ||
      k.includes('babyliz'),
  },
  {
    id: 'unha',
    label: 'Unha mão e pé',
    days: 7,
    test: (k) =>
      k.includes('unha') ||
      k.includes('manicure') ||
      k.includes('pedicure') ||
      k.includes('mani') ||
      k.includes('pedi') ||
      k.includes('esmalte') ||
      k.includes('blindagem') ||
      k.includes('fibra') ||
      k.includes('nail'),
  },
]

/** Resolve regra oficial; `undefined` se o nome não casa com nenhuma família. */
export function matchOfficialCadenceRule(name: string): OfficialCadenceRule | undefined {
  const key = cadenceMatchKey(name)
  if (!key) return undefined
  for (const rule of RULES) {
    if (rule.test(key)) {
      return { id: rule.id, label: rule.label, days: rule.days }
    }
  }
  return undefined
}

/**
 * Dias oficiais ou `undefined` (sem regra → fallback categoria).
 * `null` = família conhecida sem ciclo (Make).
 */
export function resolveOfficialCadenceDays(name: string): number | null | undefined {
  const rule = matchOfficialCadenceRule(name)
  if (!rule) return undefined
  return rule.days
}

/**
 * Tabela oficial disse sem ciclo (`days: null`).
 * Diferente de `undefined` (família não reconhecida) e de placeholder Atendimento.
 */
export function isOfficialNoCycleServiceName(name: string): boolean {
  return resolveOfficialCadenceDays(name) === null
}

/** Defaults antigos por categoria — candidatos a sobrescrita no backfill. */
export const LEGACY_CATEGORY_CADENCE_DAYS = new Set([28, 30, 35, 45, 60])

/**
 * Se devemos aplicar a cadência oficial num registro existente.
 * - Já no valor oficial (inclui Make null) → não
 * - Família reconhecida + cadence null → sim
 * - Família reconhecida + cadence nos defaults legados → sim (corrige Reflexo 30/45/60)
 * - Família com days null (Make) + cadence legado → zera
 * - Cadência custom (ex.: 21, 40) fora do legado → preserva
 */
export function shouldApplyOfficialCadence(
  currentCadenceDays: number | null | undefined,
  officialDays: number | null | undefined,
): boolean {
  if (officialDays === undefined) return false
  // Já no valor oficial (inclui Make: null === null) → não reescreve.
  if (currentCadenceDays === officialDays) return false
  if (currentCadenceDays == null) return true
  return LEGACY_CATEGORY_CADENCE_DAYS.has(currentCadenceDays)
}
