import nodemailer from 'nodemailer';
import { prisma } from '@/lib/db';
import { decryptSecret } from '@/lib/crypto';

export interface SendEmailAttachment {
    filename: string;
    contentType: string;
    contentBase64: string;
}

export interface SendEmailParams {
    to: string;
    cc?: string;
    bcc?: string;
    subject: string;
    text: string;
    html?: string;
    attachments?: SendEmailAttachment[];
}

export interface SendEmailResult {
    sent: boolean;
    error?: string;
}

/**
 * Sends a real email via the tenant's connected mailbox (if one exists).
 * This is the one real send-integration point — everything else in the
 * composer is UI/state until a mailbox is connected in Settings.
 *
 * `purpose` (e.g. 'RECOVERY', 'SUPPORT', 'SALES') looks up the connection
 * a tenant has explicitly assigned to that task in Settings → Connections
 * first, so system mail (OTPs, password resets) can go out from a
 * dedicated address like noreply@company.com instead of whichever
 * personal/business mailbox happens to be connected. Falls back to the
 * tenant's general-purpose connected mailbox when no connection claims
 * that purpose — every existing caller keeps working unchanged.
 */
export async function sendViaConnectedMailbox(
    tenantId: string,
    params: SendEmailParams,
    purpose?: string
): Promise<SendEmailResult> {
    const connection =
        (purpose &&
            (await prisma.emailConnection.findFirst({
                where: { tenant_id: tenantId, status: 'CONNECTED', purpose },
                orderBy: { created_at: 'desc' },
            }))) ||
        (await prisma.emailConnection.findFirst({
            where: { tenant_id: tenantId, status: 'CONNECTED' },
            orderBy: { created_at: 'desc' },
        }));

    if (!connection) {
        return { sent: false, error: 'No connected mailbox — add one in Settings → Email → Connections.' };
    }

    // A Microsoft 365 shared mailbox has no SMTP credentials of its own —
    // dispatch to the Graph API path instead. Every caller of this
    // function keeps working unchanged; this is the one place that
    // knows which connection type it resolved to.
    if (connection.auth_type === 'MS_GRAPH_APP') {
        const { sendViaGraphMailbox } = await import('./graph-mail-send.ts');
        return sendViaGraphMailbox(tenantId, connection.email_address, params);
    }

    try {
        const transporter = nodemailer.createTransport({
            host: connection.smtp_host!,
            port: connection.smtp_port!,
            secure: connection.smtp_port === 465,
            auth: {
                user: connection.smtp_username!,
                pass: decryptSecret(connection.smtp_password_encrypted!),
            },
        });

        await transporter.sendMail({
            from: connection.email_address,
            to: params.to,
            cc: params.cc || undefined,
            bcc: params.bcc || undefined,
            subject: params.subject,
            text: params.text,
            html: params.html || undefined,
            attachments: params.attachments?.map((a) => ({
                filename: a.filename,
                content: a.contentBase64,
                encoding: 'base64' as const,
                contentType: a.contentType,
            })),
        });

        return { sent: true };
    } catch (error) {
        return { sent: false, error: error instanceof Error ? error.message : 'Unknown SMTP error' };
    }
}
