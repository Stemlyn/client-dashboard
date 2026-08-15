import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';

/**
 * POST /api/users/invite
 *
 * Creates a new user + login for the mock tenant. There's no email service
 * configured, so instead of emailing an invite link, this generates a
 * temporary password and returns it directly so an admin can share it.
 */
export async function POST(request: Request) {
    try {
        const tenantId = process.env.NEXT_PUBLIC_MOCK_TENANT_ID;

        if (!tenantId) {
            return Response.json({ error: 'Tenant ID not configured' }, { status: 500 });
        }

        const body = await request.json();
        const { email, full_name, role, department_id } = body;

        if (!email || !full_name) {
            return Response.json(
                { error: 'Email and full name are required' },
                { status: 400 }
            );
        }

        if (!role || !['admin', 'manager', 'agent'].includes(role)) {
            return Response.json(
                { error: 'Invalid role. Must be admin, manager, or agent' },
                { status: 400 }
            );
        }

        const normalizedEmail = email.toLowerCase();

        const existingUser = await prisma.user.findFirst({
            where: { email: normalizedEmail, tenant_id: tenantId },
        });

        if (existingUser) {
            return Response.json(
                { error: 'A user with this email already exists in this organization' },
                { status: 409 }
            );
        }

        const temporaryPassword = crypto.randomBytes(9).toString('base64url');
        const passwordHash = await bcrypt.hash(temporaryPassword, 10);

        const newUser = await prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    email: normalizedEmail,
                    full_name,
                    role,
                    tenant_id: tenantId,
                    department_id: department_id || null,
                },
            });

            await tx.tempAuthUser.upsert({
                where: { email: normalizedEmail },
                update: { password: passwordHash },
                create: { email: normalizedEmail, password: passwordHash },
            });

            return user;
        });

        return Response.json(
            {
                success: true,
                message: 'User created successfully',
                temporary_password: temporaryPassword,
                user: {
                    id: newUser.id,
                    email: newUser.email,
                    full_name: newUser.full_name,
                    role: newUser.role,
                    department_id: newUser.department_id,
                },
            },
            { status: 201 }
        );
    } catch (error: unknown) {
        console.error('Invite user error:', error);
        return Response.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
