import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { getSessionUser } from '@/core/auth/session';

/**
 * POST /api/users/invite
 *
 * Creates a new user + login. There's no email service configured, so
 * instead of emailing an invite link, this generates a temporary password
 * and returns it directly so an admin can share it. Does not accept
 * SUPER_ADMIN — platform-level accounts aren't created through a
 * tenant-scoped invite endpoint.
 */
export async function POST(request: Request) {
    try {
        const sessionUser = await getSessionUser();
        if (!sessionUser || !sessionUser.tenant_id) {
            return Response.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const tenantId = sessionUser.tenant_id;

        const body = await request.json();
        const { email, full_name, role, department_id } = body;

        if (!email || !full_name) {
            return Response.json(
                { error: 'Email and full name are required' },
                { status: 400 }
            );
        }

        if (!role || !['ORG_ADMIN', 'DEPT_LEAD', 'DEPT_AGENT'].includes(role)) {
            return Response.json(
                { error: 'Invalid role. Must be ORG_ADMIN, DEPT_LEAD, or DEPT_AGENT' },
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

        const newUser = await prisma.user.create({
            data: {
                email: normalizedEmail,
                full_name,
                role,
                password_hash: passwordHash,
                tenant_id: tenantId,
                department_id: department_id || null,
            },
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
