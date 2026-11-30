import { NextRequest } from 'next/server'
import { ok, err, handleError } from '@/lib/api-response'
import { requireFinance } from '@/lib/auth'
import { isCronAuthorized } from '@/lib/cron-auth'
import { runOfficialCadenceBackfill } from '@/lib/salon/cadence-official-backfill'

export const maxDuration = 120

async function authorize(req: NextRequest) {
  if (isCronAuthorized(req)) return { ok: true as const }
  const auth = await requireFinance(req)
  if (!auth.ok) return auth
  return { ok: true as const }
}

/**
 * POST — aplica tabela oficial de cadência em client_services.
 * Body: { dryRun?: boolean, limit?: number }
 *
 * Idempotente: só mexe em cadence null ou defaults legados (28/30/35/45/60).
 * Não apaga visitas. Rodar 2× = mesmo resultado.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await authorize(req)
    if (!auth.ok) return err(auth.message, auth.status)

    let body: Record<string, unknown> = {}
    try {
      body = (await req.json()) as Record<string, unknown>
    } catch {
      body = {}
    }

    const dryRun = body.dryRun === true || body.dry_run === true
    const limit =
      typeof body.limit === 'number' && Number.isFinite(body.limit) ? body.limit : undefined

    const stats = await runOfficialCadenceBackfill({ dryRun, limit })
    return ok(stats)
  } catch (e) {
    return handleError(e)
  }
}
