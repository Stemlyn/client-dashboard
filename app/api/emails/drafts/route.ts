import { prisma } from '@/lib/db';

/**
 * GET /api/emails/drafts
 *
 * Every unsent DRAFT message across all work items — reply drafts started
 * from a thread and standalone drafts started from Compose look identical
 * here, since to the person finishing them later they're the same thing:
 * something they started and haven't sent yet.
 */
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }

        const messages = await prisma.emailMessage.findMany({
            where: {
                direction: 'DRAFT',
                email_event: { tenant_id: tenantId },
            },
            orderBy: { created_at: 'desc' },
            include: {
                attachments: true,
                email_event: { select: { id: true, subject: true } },
            },
        });

        const data = messages.map((m) => ({
            id: m.id,
            workItemId: m.email_event_id,
            workItemSubject: m.email_event.subject ?? '(no subject)',
            toAddresses: m.to_addresses ?? '',
            subject: m.subject,
            bodyText: m.body_text ?? '',
            updatedAt: m.created_at,
            attachmentCount: m.attachments.length,
        }));

        return Response.json({ data });
    } catch (error) {
        console.error('List drafts error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
