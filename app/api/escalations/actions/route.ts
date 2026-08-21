import { prisma } from '@/lib/db';
import { recordActivity } from '@/lib/work-item-activity';
import { getSessionUser } from '@/core/auth/session';

export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const { action, eventId, payload } = await request.json();
        const actorUserId = sessionUser.id;

        if (!eventId) {
            return Response.json({ error: "Event ID is required" }, { status: 400 });
        }

        const event = await prisma.emailEvent.findUnique({
            where: { id: eventId },
            select: { tenant_id: true, assigned_user_id: true, department_id: true },
        });
        if (!event) {
            return Response.json({ error: "Work item not found" }, { status: 404 });
        }

        if (action === 'assign') {
            const { userId } = payload;
            if (!userId) {
                return Response.json({ error: "User ID is required for assignment" }, { status: 400 });
            }

            const [previousUser, nextUser] = await Promise.all([
                event.assigned_user_id ? prisma.user.findUnique({ where: { id: event.assigned_user_id }, select: { full_name: true } }) : null,
                prisma.user.findUnique({ where: { id: userId }, select: { full_name: true } }),
            ]);

            await prisma.emailEvent.update({
                where: { id: eventId },
                data: { assigned_user_id: userId },
            });
            await recordActivity({
                tenantId: event.tenant_id,
                emailEventId: eventId,
                actorUserId,
                action: 'assigned',
                fromValue: previousUser?.full_name ?? 'Unassigned',
                toValue: nextUser?.full_name ?? userId,
            });

            return Response.json({ message: "User assigned successfully" }, { status: 200 });
        }

        if (action === 'escalate_department') {
            const { departmentId } = payload;

            const [previousDept, nextDept] = await Promise.all([
                event.department_id ? prisma.department.findUnique({ where: { id: event.department_id }, select: { name: true } }) : null,
                departmentId ? prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } }) : null,
            ]);

            await prisma.emailEvent.update({
                where: { id: eventId },
                data: { department_id: departmentId },
            });
            await recordActivity({
                tenantId: event.tenant_id,
                emailEventId: eventId,
                actorUserId,
                action: 'department_changed',
                fromValue: previousDept?.name ?? 'Unassigned',
                toValue: nextDept?.name ?? 'Unassigned',
            });

            return Response.json({ message: "Department updated successfully" }, { status: 200 });
        }

        if (action === 'false_escalation') {
            await prisma.emailEvent.update({
                where: { id: eventId },
                data: { current_state: 'handled' },
            });
            await recordActivity({
                tenantId: event.tenant_id,
                emailEventId: eventId,
                actorUserId,
                action: 'status_changed',
                toValue: 'Resolved (false escalation)',
                reason: 'Marked as a false escalation',
            });

            return Response.json({ message: "Marked as false escalation" }, { status: 200 });
        }

        return Response.json({ error: `Action ${action} not implemented` }, { status: 400 });

    } catch (error) {
        console.error('Escalations Actions API error:', error);
        return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
