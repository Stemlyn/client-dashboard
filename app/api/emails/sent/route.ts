import { prisma } from '@/lib/db';

/**
 * GET /api/emails/sent
 *
 * Real outbound messages that actually left through SMTP (sent_at set) —
 * not drafts, not notes, not attempted-but-failed sends. Joined back to
 * the parent work item so each row can link into its conversation.
 */
export async function GET() {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;
        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }

        const messages = await prisma.emailMessage.findMany({
            where: {
                direction: 'OUTBOUND',
                sent_at: { not: null },
                email_event: { tenant_id: tenantId },
            },
            orderBy: { sent_at: 'desc' },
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
            ccAddresses: m.cc_addresses ?? '',
            subject: m.subject,
            bodyText: m.body_text ?? '',
            sentAt: m.sent_at,
            attachmentCount: m.attachments.length,
        }));

        return Response.json({ data });
    } catch (error) {
        console.error('List sent messages error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
