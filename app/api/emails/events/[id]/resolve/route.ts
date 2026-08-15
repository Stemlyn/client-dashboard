import { prisma } from '@/lib/db';

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        const event = await prisma.emailEvent.findUnique({
            where: { id },
            select: { external_message_id: true },
        });

        if (!event) {
            return Response.json({ error: "Event not found" }, { status: 404 });
        }

        await prisma.emailEvent.update({
            where: { id },
            data: {
                pending_resolution: true,
                resolution_expected: 'reply_sent',
                pending_since: new Date(),
                evidence_message_id: event.external_message_id,
            },
        });

        return Response.json({ message: "Resolution intent set successfully" }, { status: 200 });

    } catch (error) {
        console.error('Pending Resolution API error:', error);
        return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
