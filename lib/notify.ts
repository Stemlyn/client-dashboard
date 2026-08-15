import { prisma } from '@/lib/db';

export type NotificationType = 'NEW_EMAIL' | 'SLA_BREACHED' | 'NEW_WHATSAPP';

/**
 * Creates a real, persisted notification — only ever called from a place
 * where something notification-worthy actually just happened server-side
 * (a message was really ingested, an SLA really breached). Never called
 * speculatively or on a timer with nothing behind it.
 */
export async function createNotification(params: {
    tenantId: string;
    userId: string;
    type: NotificationType;
    title: string;
    body?: string | null;
    workItemId?: string | null;
}) {
    return prisma.notification.create({
        data: {
            tenant_id: params.tenantId,
            user_id: params.userId,
            type: params.type,
            title: params.title,
            body: params.body ?? null,
            work_item_id: params.workItemId ?? null,
        },
    });
}
