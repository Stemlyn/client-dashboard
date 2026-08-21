import { prisma } from '@/lib/db';
import { createNotification } from '@/lib/notify';

/**
 * Email Channel Automation
 *
 * Routing + SLA logic shared by every ingestion path (Gmail, webhook, manual
 * test). Kept provider-agnostic on purpose — whatever creates an email_event
 * should call resolveDepartment/resolveAssignee/computeSlaDeadline so routing
 * behaves the same regardless of where the email came from.
 */

export const SLA_HOURS: Record<string, number> = {
    critical: 1,
    high: 4,
    medium: 24,
    low: 72,
};

export function computeSlaDeadline(priority: string | null | undefined, from: Date = new Date()): Date {
    const hours = SLA_HOURS[priority ?? 'medium'] ?? SLA_HOURS.medium;
    return new Date(from.getTime() + hours * 60 * 60 * 1000);
}

// Keyword -> department name. First matching department (that actually
// exists for the tenant) wins; falls back to load-balanced routing if
// nothing matches or the matched department doesn't exist for this tenant.
const ROUTING_RULES: { keywords: string[]; departmentName: string }[] = [
    { keywords: ['bill', 'invoice', 'refund', 'charge', 'payment', 'password', 'account'], departmentName: 'Customer Support' },
    { keywords: ['bug', 'crash', 'error', 'api', 'downtime', 'technical', 'integration', 'outage'], departmentName: 'Technical Ops' },
    { keywords: ['pricing', 'demo', 'quote', 'enterprise', 'upgrade', 'plan', 'sales'], departmentName: 'Sales' },
];

export async function resolveDepartment(
    tenantId: string,
    text: string
): Promise<string | null> {
    const departments = await prisma.department.findMany({ where: { tenant_id: tenantId } });
    if (departments.length === 0) return null;

    const haystack = text.toLowerCase();
    for (const rule of ROUTING_RULES) {
        if (rule.keywords.some((kw) => haystack.includes(kw))) {
            const match = departments.find((d) => d.name === rule.departmentName);
            if (match) return match.id;
        }
    }

    // No keyword match: load-balance to whichever department has the fewest open events.
    const counts = await prisma.emailEvent.groupBy({
        by: ['department_id'],
        where: { tenant_id: tenantId, current_state: { not: 'handled' } },
        _count: true,
    });
    const countByDept = new Map(counts.map((c) => [c.department_id, c._count]));

    let best = departments[0];
    let bestCount = Infinity;
    for (const dept of departments) {
        const count = countByDept.get(dept.id) ?? 0;
        if (count < bestCount) {
            best = dept;
            bestCount = count;
        }
    }
    return best.id;
}

/**
 * Maps a department name (e.g. "Customer Support", "Sales") to the sender
 * purpose that should send its outbound message — so a reply on a Sales
 * conversation goes out from whichever connection is tagged SALES in
 * Settings, same mechanism (and same function) used by both email and
 * WhatsApp sending. Returns undefined for departments with no obvious
 * purpose match (e.g. "Technical Ops"), which is exactly the signal the
 * send functions need to fall back to the tenant's general connection.
 */
export function purposeForDepartment(departmentName: string | null | undefined): string | undefined {
    if (!departmentName) return undefined;
    const name = departmentName.toLowerCase();
    if (name.includes('support')) return 'SUPPORT';
    if (name.includes('sales')) return 'SALES';
    return undefined;
}

export async function resolveAssignee(
    tenantId: string,
    departmentId: string | null
): Promise<string | null> {
    if (!departmentId) return null;

    const agents = await prisma.user.findMany({
        where: { tenant_id: tenantId, department_id: departmentId },
    });
    if (agents.length === 0) return null;

    const counts = await prisma.emailEvent.groupBy({
        by: ['assigned_user_id'],
        where: { tenant_id: tenantId, department_id: departmentId, current_state: { not: 'handled' } },
        _count: true,
    });
    const countByUser = new Map(counts.map((c) => [c.assigned_user_id, c._count]));

    let best = agents[0];
    let bestCount = Infinity;
    for (const agent of agents) {
        const count = countByUser.get(agent.id) ?? 0;
        if (count < bestCount) {
            best = agent;
            bestCount = count;
        }
    }
    return best.id;
}

/**
 * Finds events past their SLA deadline that haven't been handled, already
 * escalated, or already responded to, and flags them. A work item that's
 * already gotten a real response shouldn't keep getting auto-escalated —
 * its SLA outcome is frozen (see buildSlaInstance), not still running.
 * Returns the events that were just escalated.
 */
export async function runSlaSweep(tenantId?: string) {
    const overdue = await prisma.emailEvent.findMany({
        where: {
            ...(tenantId ? { tenant_id: tenantId } : {}),
            sla_deadline: { lt: new Date() },
            current_state: { notIn: ['handled', 'escalated', 'responded'] },
        },
    });

    if (overdue.length === 0) return [];

    const ids = overdue.map((e) => e.id);
    await prisma.emailEvent.updateMany({
        where: { id: { in: ids } },
        data: {
            current_state: 'escalated',
            escalation_reason: 'SLA deadline exceeded',
        },
    });

    const escalated = await prisma.emailEvent.findMany({ where: { id: { in: ids } } });

    for (const event of escalated) {
        // Deliberately NOT converted to getSessionUser() — this is a fallback
        // default notification target for background-triggered ingestion, not
        // "who is making this request." There is no request session here.
        const notifyUserId = event.assigned_user_id ?? process.env.NEXT_PUBLIC_MOCK_USER_ID;
        if (notifyUserId) {
            await createNotification({
                tenantId: event.tenant_id,
                userId: notifyUserId,
                type: 'SLA_BREACHED',
                title: 'SLA breached',
                body: event.subject ?? undefined,
                workItemId: event.id,
            });
        }
    }

    return escalated;
}
