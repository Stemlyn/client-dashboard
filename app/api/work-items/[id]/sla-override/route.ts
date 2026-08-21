import { prisma } from '@/lib/db';
import { recordActivity } from '@/lib/work-item-activity';
import { getSessionUser } from '@/core/auth/session';

const VALID_STATUSES = ['MET', 'BREACHED', 'PAUSED'];

/**
 * POST /api/work-items/:id/sla-override
 *
 * Lets an agent manually qualify a ticket's SLA outcome instead of relying
 * on the automatic wall-clock computation — e.g. a customer confirmed the
 * issue was resolved off-thread, or a delay was outside the team's control.
 * The override becomes the source of truth (see buildSlaInstance in
 * lib/work-item-adapter.ts) and is always recorded with who/when/why.
 */
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        const actorUserId = sessionUser?.id;

        const body = await request.json();
        const { status, reason } = body;

        if (!VALID_STATUSES.includes(status)) {
            return Response.json({ error: 'status must be MET, BREACHED, or PAUSED' }, { status: 400 });
        }
        if (!reason || typeof reason !== 'string' || !reason.trim()) {
            return Response.json({ error: 'reason is required' }, { status: 400 });
        }

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            select: { tenant_id: true, sla_override_status: true },
        });
        if (!event) {
            return Response.json({ error: 'Work item not found' }, { status: 404 });
        }

        let actorName = 'System';
        if (actorUserId) {
            const actor = await prisma.user.findUnique({ where: { id: actorUserId }, select: { full_name: true } });
            if (actor) actorName = actor.full_name;
        }

        await prisma.emailEvent.update({
            where: { id },
            data: {
                sla_override_status: status,
                sla_override_reason: reason.trim(),
                sla_override_by: actorName,
                sla_override_at: new Date(),
            },
        });

        await recordActivity({
            tenantId: event.tenant_id,
            emailEventId: id,
            actorUserId,
            action: 'sla_overridden',
            fromValue: event.sla_override_status ?? 'Automatic',
            toValue: status,
            reason: reason.trim(),
        });

        return Response.json({ message: 'SLA overridden' }, { status: 200 });
    } catch (error) {
        console.error('SLA override error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

/**
 * DELETE /api/work-items/:id/sla-override
 *
 * Clears a manual override, returning the ticket to automatic SLA
 * computation. Also recorded, so the timeline shows exactly when the
 * override stopped applying and who removed it.
 */
export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const sessionUser = await getSessionUser();
        const actorUserId = sessionUser?.id;

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            select: { tenant_id: true, sla_override_status: true },
        });
        if (!event) {
            return Response.json({ error: 'Work item not found' }, { status: 404 });
        }
        if (!event.sla_override_status) {
            return Response.json({ error: 'No override to clear' }, { status: 400 });
        }

        await prisma.emailEvent.update({
            where: { id },
            data: {
                sla_override_status: null,
                sla_override_reason: null,
                sla_override_by: null,
                sla_override_at: null,
            },
        });

        await recordActivity({
            tenantId: event.tenant_id,
            emailEventId: id,
            actorUserId,
            action: 'sla_override_cleared',
            fromValue: event.sla_override_status,
            toValue: 'Automatic',
        });

        return Response.json({ message: 'SLA override cleared' }, { status: 200 });
    } catch (error) {
        console.error('SLA override clear error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
