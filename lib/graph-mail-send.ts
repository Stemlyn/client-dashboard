import { prisma } from './db.ts';
import { getGraphToken } from './graph-client.ts';
import type { SendEmailParams, SendEmailResult } from './smtp-send.ts';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

interface GraphRecipient {
    emailAddress: { address: string };
}

interface GraphSendMailBody {
    message: {
        subject: string;
        body: { contentType: 'Text' | 'HTML'; content: string };
        toRecipients: GraphRecipient[];
        ccRecipients?: GraphRecipient[];
        bccRecipients?: GraphRecipient[];
    };
    saveToSentItems: boolean;
}

/**
 * Pure — translates the app's flat SendEmailParams into Graph's nested
 * sendMail request body. Attachments are deliberately not mapped here —
 * Graph attachment support is out of scope for this plan.
 */
export function buildGraphSendMailBody(params: SendEmailParams): GraphSendMailBody {
    const useHtml = Boolean(params.html);
    return {
        message: {
            subject: params.subject,
            body: {
                contentType: useHtml ? 'HTML' : 'Text',
                content: useHtml ? params.html! : params.text,
            },
            toRecipients: [{ emailAddress: { address: params.to } }],
            ...(params.cc ? { ccRecipients: [{ emailAddress: { address: params.cc } }] } : {}),
            ...(params.bcc ? { bccRecipients: [{ emailAddress: { address: params.bcc } }] } : {}),
        },
        saveToSentItems: true,
    };
}

/**
 * Sends via Microsoft Graph on behalf of a Graph-connected shared
 * mailbox. Same public shape as sendViaConnectedMailbox's own internal
 * SMTP path — smtp-send.ts (Task 9) is the only caller, dispatching here
 * when connection.auth_type === 'MS_GRAPH_APP'.
 */
export async function sendViaGraphMailbox(
    tenantId: string,
    mailboxAddress: string,
    params: SendEmailParams
): Promise<SendEmailResult> {
    try {
        const token = await getGraphToken(tenantId);
        const response = await fetch(`${GRAPH_BASE}/users/${encodeURIComponent(mailboxAddress)}/sendMail`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(buildGraphSendMailBody(params)),
        });

        if (!response.ok) {
            const message = `Graph sendMail failed: ${response.status} ${response.statusText}`;
            await prisma.emailConnection.updateMany({
                where: { tenant_id: tenantId, email_address: mailboxAddress },
                data: { last_error: message },
            }).catch(() => {});
            return { sent: false, error: message };
        }

        return { sent: true };
    } catch (error) {
        return { sent: false, error: error instanceof Error ? error.message : 'Unknown Graph send error' };
    }
}
