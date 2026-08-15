/**
 * GET /api/settings/whatsapp-connections/webhook-status
 *
 * Reports whether the App-level webhook secrets are configured (env vars,
 * shared across every number under one Meta App — see schema comment on
 * WhatsAppConnection) and returns the values the user needs to paste into
 * Meta's dashboard. WHATSAPP_APP_SECRET itself is never returned — only
 * its presence — since it verifies inbound signatures and leaking it
 * would let anyone forge webhook calls. The verify token is safe to
 * display: its only job is being copied into Meta's UI.
 */
export async function GET(request: Request) {
    const appSecretConfigured = Boolean(process.env.WHATSAPP_APP_SECRET);
    const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? null;

    const origin = new URL(request.url).origin;
    const webhookUrl = `${origin}/api/whatsapp/webhook`;

    return Response.json({
        data: {
            configured: appSecretConfigured && Boolean(verifyToken),
            webhookUrl,
            verifyToken,
        },
    });
}
