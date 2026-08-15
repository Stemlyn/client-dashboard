import type { WorkItemSummary } from '@/types/work-item';

/**
 * Pure computation over a WorkItemSummary[] — deliberately independent of
 * where that array came from (demo data today, a real API later), so this
 * function doesn't change when the data source does.
 */
export function computeControlCenterMetrics(items: WorkItemSummary[]) {
    return {
        open: items.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED').length,
        unopened: items.filter((i) => i.status === 'UNOPENED').length,
        slaAtRisk: items.filter((i) => i.sla.status === 'RUNNING' && i.sla.percentElapsed >= 80).length,
        slaBreached: items.filter((i) => i.sla.status === 'BREACHED').length,
        escalated: items.filter((i) => i.escalated).length,
        unassigned: items.filter((i) => i.assigneeName === null).length,
    };
}
