import { prisma } from '@/lib/db';
import { sendViaConnectedMailbox } from '@/lib/smtp-send';
import { createVerificationCode } from '@/lib/verification-code';

const RESEND_COOLDOWN_MS = 60 * 1000;

/**
 * POST /api/auth/recover/request
 *
 * Unauthenticated by design — this is what you use when you CAN'T log in.
 * Takes the login email and, deliberately, tells the truth about what
 * happened: no account, no recovery email on file, a real send failure,
 * or an already-pending code all get their own message instead of one
 * generic "check your inbox" for everything. This is an intentional
 * trade — a small internal tenant with a known user list gets a debuggable
 * recovery flow instead of anti-enumeration hardening that a public
 * consumer product would want.
 *
 * `data.canProceed` tells the client whether a valid code is actually
 * pending (freshly sent, or already on cooldown) — only then should the
 * UI move on to the code-entry step.
 */
export async function POST(request: Request) {
    try {
        const body = await request.json();
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!email) {
            return Response.json({ error: 'Enter your login email' }, { status: 400 });
        }

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user) {
            return Response.json({
                data: {
                    canProceed: false,
                    message: "This email isn't linked to a Stemlyn account. Check the address, or contact your administrator if you believe this is a mistake.",
                },
            });
        }

        const tenantId = user.tenant_id;
        if (!tenantId) {
            // SUPER_ADMIN rows have no tenant, so no connected mailbox to
            // send a recovery email from — same specific-message philosophy
            // as the "no account" and "no recovery email" branches below.
            return Response.json({
                data: {
                    canProceed: false,
                    message: 'Platform administrator accounts cannot use self-service recovery. Contact another platform administrator.',
                },
            });
        }

        if (!user.recovery_email_verified || !user.recovery_email) {
            return Response.json({
                data: {
                    canProceed: false,
                    message: "This account doesn't have a verified recovery email set up, so we can't send a reset code. Contact your administrator to reset your password.",
                },
            });
        }

        const recent = await prisma.verificationCode.findFirst({
            where: { user_id: user.id, purpose: 'password_reset' },
            orderBy: { created_at: 'desc' },
        });
        const cooldownRemainingMs = recent ? RESEND_COOLDOWN_MS - (Date.now() - recent.created_at.getTime()) : 0;

        if (cooldownRemainingMs > 0) {
            return Response.json({
                data: {
                    canProceed: true,
                    message: `A code was already sent to ${user.recovery_email} — check your inbox, or wait ${Math.ceil(cooldownRemainingMs / 1000)}s to request a new one.`,
                },
            });
        }

        const code = await createVerificationCode(user.id, 'password_reset');
        const sendResult = await sendViaConnectedMailbox(
            tenantId,
            {
                to: user.recovery_email,
                subject: 'Your Stemlyn password reset code',
                text: `A password reset was requested for the Stemlyn account ${email}.\n\nYour verification code is ${code}. It expires in 10 minutes and can only be used once.\n\nIf you didn't request this, no action is needed — your password will not change unless this code is entered.`,
            },
            'RECOVERY'
        );

        if (!sendResult.sent) {
            await prisma.verificationCode.deleteMany({ where: { user_id: user.id, purpose: 'password_reset' } });
            return Response.json({
                data: {
                    canProceed: false,
                    message: "We couldn't send the recovery code right now. Try again in a moment, or contact your administrator.",
                },
            });
        }

        return Response.json({
            data: {
                canProceed: true,
                message: `We've sent a 6-digit code to ${user.recovery_email}. It expires in 10 minutes.`,
            },
        });
    } catch (error) {
        console.error('Recovery request error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
