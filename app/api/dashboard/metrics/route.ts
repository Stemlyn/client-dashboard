import { prisma } from '@/lib/db';
import { toWorkItemSummary, type RawEmailEventForAdapter } from '@/lib/work-item-adapter';
import { getSessionUser } from '@/core/auth/session';

const EVENT_SELECT = {
    id: true,
    current_state: true,
    priority: true,
    intent: true,
    subject: true,
    content: true,
    content_html: true,
    source: true,
    created_at: true,
    updated_at: true,
    sla_deadline: true,
    escalation_reason: true,
    metadata: true,
    external_message_id: true,
    handled_by: true,
    sla_override_status: true,
    sla_override_reason: true,
    sla_override_by: true,
    sla_override_at: true,
    messages: { select: { direction: true, sent_at: true } },
} as const;

const RANGE_MS: Record<string, number> = {
    day: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    month: 30 * 24 * 60 * 60 * 1000,
    year: 365 * 24 * 60 * 60 * 1000,
};

/**
 * Resolves the current/previous comparison windows for a requested range.
 * `custom` takes explicit `from`/`to` params and compares against an
 * equal-length window immediately before `from` — every other range is a
 * fixed-length trailing window compared against the one before it.
 */
function resolveWindow(searchParams: URLSearchParams, now: Date) {
    const range = searchParams.get('range') ?? 'week';

    if (range === 'custom') {
        const fromParam = searchParams.get('from');
        const toParam = searchParams.get('to');
        const currentEnd = toParam ? new Date(toParam) : now;
        const currentStart = fromParam ? new Date(fromParam) : new Date(now.getTime() - RANGE_MS.week);
        const windowMs = Math.max(currentEnd.getTime() - currentStart.getTime(), 60_000);
        return {
            range: 'custom' as const,
            currentStart,
            currentEnd,
            previousStart: new Date(currentStart.getTime() - windowMs),
            previousEnd: currentStart,
        };
    }

    const windowMs = RANGE_MS[range] ?? RANGE_MS.week;
    const currentStart = new Date(now.getTime() - windowMs);
    return {
        range: range in RANGE_MS ? range : 'week',
        currentStart,
        currentEnd: now,
        previousStart: new Date(currentStart.getTime() - windowMs),
        previousEnd: currentStart,
    };
}

function percentChange(current: number, previous: number): number | null {
    if (previous === 0) return current > 0 ? null : 0;
    return ((current - previous) / previous) * 100;
}

// Rate is of tickets actually responded to, not of the whole window's
// volume — an unhandled ticket hasn't been AI- or human-handled yet, and
// counting it as "not automated" would silently drag this toward 0% as
// backlog grows, without AI's real share of completed work changing.
function automationRatePercent(events: { handled_by: string | null }[]): number {
    const aiCount = events.filter((e) => e.handled_by === 'ai').length;
    const humanCount = events.filter((e) => e.handled_by === 'human').length;
    const responded = aiCount + humanCount;
    return responded > 0 ? (aiCount / responded) * 100 : 0;
}

function avgResponseMinutes(events: RawEmailEventForAdapter[]): number | null {
    const durations = events
        .map((e) => toWorkItemSummary(e).sla)
        .filter((sla) => sla.completedAt !== null)
        .map((sla) => (new Date(sla.completedAt!).getTime() - new Date(sla.startedAt).getTime()) / 60_000);
    if (durations.length === 0) return null;
    return durations.reduce((sum, m) => sum + m, 0) / durations.length;
}

/**
 * GET /api/dashboard/metrics?range=day|week|month|year|custom&from=&to=
 *
 * Every number here is computed from real EmailEvent rows — no
 * placeholders. Volume, automation rate, and response time compare the
 * requested window against an equal-length window immediately before it.
 * Risk always reflects the current open backlog regardless of range — an
 * old breached ticket is a risk today no matter what window you're
 * browsing. Risk and response time reuse toWorkItemSummary()'s existing
 * SLA/at-risk computation (lib/work-item-adapter.ts) instead of
 * re-deriving a second definition of "at risk" or "responded".
 */
export async function GET(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;
        const { searchParams } = new URL(request.url);
        const now = new Date();
        const { range, currentStart, currentEnd, previousStart, previousEnd } = resolveWindow(searchParams, now);

        const [currentWindow, previousWindow, openEvents] = await Promise.all([
            prisma.emailEvent.findMany({
                where: { tenant_id: tenantId, created_at: { gte: currentStart, lt: currentEnd } },
                select: EVENT_SELECT,
            }),
            prisma.emailEvent.findMany({
                where: { tenant_id: tenantId, created_at: { gte: previousStart, lt: previousEnd } },
                select: EVENT_SELECT,
            }),
            prisma.emailEvent.findMany({
                where: { tenant_id: tenantId, current_state: { not: 'handled' } },
                select: EVENT_SELECT,
            }),
        ]);

        const automationRateNow = automationRatePercent(currentWindow);
        const automationRateTrendPts = automationRateNow - automationRatePercent(previousWindow);

        const openSummaries = openEvents.map((e) => toWorkItemSummary(e));
        const atRiskCount = openSummaries.filter((w) => w.atRisk || w.escalationState === 'ESCALATED').length;
        const openCount = openSummaries.length;
        const riskRatio = openCount > 0 ? atRiskCount / openCount : 0;
        const riskLevel = openCount === 0 ? 'None' : riskRatio === 0 ? 'Low' : riskRatio < 0.25 ? 'Medium' : 'High';

        const avgResponseNow = avgResponseMinutes(currentWindow);
        const avgResponsePrev = avgResponseMinutes(previousWindow);

        return Response.json({
            data: {
                range,
                windowStart: currentStart.toISOString(),
                windowEnd: currentEnd.toISOString(),
                totalVolume: currentWindow.length,
                volumeTrendPct: percentChange(currentWindow.length, previousWindow.length),
                automationRate: automationRateNow,
                automationRateTrendPts,
                riskLevel,
                atRiskCount,
                openCount,
                avgResponseMinutes: avgResponseNow,
                avgResponseTrendMinutes:
                    avgResponseNow !== null && avgResponsePrev !== null ? avgResponseNow - avgResponsePrev : null,
            },
        });
    } catch (error) {
        console.error('Dashboard metrics error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
