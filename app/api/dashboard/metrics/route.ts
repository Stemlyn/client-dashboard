import { prisma } from '@/lib/db';
import { toWorkItemSummary, type RawEmailEventForAdapter } from '@/lib/work-item-adapter';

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

function percentChange(current: number, previous: number): number | null {
    if (previous === 0) return current > 0 ? null : 0;
    return ((current - previous) / previous) * 100;
}

function automationRatePercent(events: { handled_by: string | null }[]): number {
    if (events.length === 0) return 0;
    return (events.filter((e) => e.handled_by === 'ai').length / events.length) * 100;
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
 * GET /api/dashboard/metrics
 *
 * Every number here is computed from real EmailEvent rows — no
 * placeholders. Volume and automation rate compare the last 7 days
 * against the 7 days before that. Risk and response time reuse
 * toWorkItemSummary()'s existing SLA/at-risk computation (lib/work-item-adapter.ts)
 * instead of re-deriving a second definition of "at risk" or "responded".
 */
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        const now = new Date();
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

        // Two-week window for trend comparisons, plus every still-open
        // ticket regardless of age — risk should reflect the real current
        // backlog, not just tickets that happen to be recent.
        const [recentEvents, openEvents] = await Promise.all([
            prisma.emailEvent.findMany({
                where: { tenant_id: tenantId, created_at: { gte: fourteenDaysAgo } },
                select: EVENT_SELECT,
            }),
            prisma.emailEvent.findMany({
                where: { tenant_id: tenantId, current_state: { not: 'handled' } },
                select: EVENT_SELECT,
            }),
        ]);

        const currentWindow = recentEvents.filter((e) => e.created_at >= sevenDaysAgo);
        const previousWindow = recentEvents.filter((e) => e.created_at < sevenDaysAgo);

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
