import { prisma } from '@/lib/db';

export type WorkItemActivityAction =
    | 'created'
    | 'assigned'
    | 'department_changed'
    | 'status_changed'
    | 'escalated'
    | 'sla_overridden'
    | 'sla_override_cleared'
    | 'recategorized';

/**
 * Records one row in a ticket's real, queryable history — who did what and
 * when. Resolves the actor's display name from their user id so the log
 * still reads correctly even if that user is later removed or renamed
 * (the name is stored, not just referenced). Never throws into the
 * caller — an activity-log write failing shouldn't roll back or fail the
 * actual mutation it's describing, the same trade-off notify.ts already
 * makes for notifications.
 */
export async function recordActivity({
    tenantId,
    emailEventId,
    actorUserId,
    action,
    fromValue,
    toValue,
    reason,
}: {
    tenantId: string;
    emailEventId: string;
    actorUserId?: string | null;
    action: WorkItemActivityAction;
    fromValue?: string | null;
    toValue?: string | null;
    reason?: string | null;
}): Promise<void> {
    try {
        let actorName = 'System';
        if (actorUserId) {
            const actor = await prisma.user.findUnique({ where: { id: actorUserId }, select: { full_name: true } });
            if (actor) actorName = actor.full_name;
        }

        await prisma.workItemActivity.create({
            data: {
                tenant_id: tenantId,
                email_event_id: emailEventId,
                actor_user_id: actorUserId ?? null,
                actor_name: actorName,
                action,
                from_value: fromValue ?? null,
                to_value: toValue ?? null,
                reason: reason ?? null,
            },
        });
    } catch (error) {
        console.error('Failed to record work item activity:', error);
    }
}
