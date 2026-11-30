import 'server-only'

import { getSql } from '@/lib/db'
import {
  matchOfficialCadenceRule,
  shouldApplyOfficialCadence,
} from '@/lib/salon/cadence-official'

export type CadenceOfficialBackfillStats = {
  scanned: number
  updated: number
  cleared: number
  skipped: number
  byFamily: Record<string, number>
  dryRun: boolean
}

/**
 * Aplica cadência oficial nos `client_services` existentes.
 * Só sobrescreve null ou defaults legados (28/30/35/45/60).
 */
export async function runOfficialCadenceBackfill(opts?: {
  dryRun?: boolean
  limit?: number
}): Promise<CadenceOfficialBackfillStats> {
  const sql = getSql()
  const dryRun = Boolean(opts?.dryRun)
  const limit = Math.min(Math.max(1, opts?.limit ?? 50_000), 100_000)

  const rows = (await sql`
    select id::text as id, name, cadence_days
    from client_services
    where name is not null and trim(name) <> ''
    order by created_at desc
    limit ${limit}
  `) as { id: string; name: string; cadence_days: number | null }[]

  const stats: CadenceOfficialBackfillStats = {
    scanned: rows.length,
    updated: 0,
    cleared: 0,
    skipped: 0,
    byFamily: {},
    dryRun,
  }

  type Patch = { id: string; days: number | null; family: string }
  const patches: Patch[] = []

  for (const row of rows) {
    const rule = matchOfficialCadenceRule(row.name)
    const official = rule ? rule.days : undefined
    if (!shouldApplyOfficialCadence(row.cadence_days, official)) {
      stats.skipped++
      continue
    }
    if (!rule || official === undefined) {
      stats.skipped++
      continue
    }
    patches.push({ id: row.id, days: official, family: rule.id })
  }

  for (const patch of patches) {
    stats.byFamily[patch.family] = (stats.byFamily[patch.family] ?? 0) + 1
    if (patch.days === null) stats.cleared++
    else stats.updated++
  }

  if (!dryRun && patches.length > 0) {
    // Um UPDATE por lote via unnest — evita milhares de round-trips no pooler.
    const CHUNK = 500
    for (let i = 0; i < patches.length; i += CHUNK) {
      const chunk = patches.slice(i, i + CHUNK)
      const ids = chunk.map((p) => p.id)
      const days = chunk.map((p) => p.days)
      await sql`
        update client_services as cs
        set cadence_days = v.days
        from (
          select *
          from unnest(${ids}::uuid[], ${days}::int[]) as t(id, days)
        ) as v
        where cs.id = v.id
      `
    }
  }

  return stats
}
