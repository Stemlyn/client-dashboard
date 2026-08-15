import { prisma } from '@/lib/db';

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const body = await request.json();

        // Validate fields
        const allowedFields = ['role', 'department_id', 'full_name'] as const;
        const updates: Partial<Record<(typeof allowedFields)[number], string>> = {};

        for (const field of allowedFields) {
            if (body[field] !== undefined) {
                updates[field] = body[field];
            }
        }

        if (Object.keys(updates).length === 0) {
            return Response.json({ error: "No valid fields to update" }, { status: 400 });
        }

        const data = await prisma.user.update({
            where: { id },
            data: updates,
        });

        return Response.json({ data }, { status: 200 });
    } catch (error) {
        console.error('Update user error:', error);
        return Response.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
