import { testWhatsAppConnection } from '@/lib/whatsapp-test';

/**
 * POST /api/settings/whatsapp-connections/test-token
 *
 * Stateless connectivity test — used by the "Test Connection" button on
 * the Add WhatsApp Connection form before anything is saved. Nothing is
 * persisted here; it just proves the phone_number_id + token work.
 */
export async function POST(request: Request) {
    try {
        const { phone_number_id, access_token } = await request.json();

        if (!phone_number_id || !access_token) {
            return Response.json({ error: 'phone_number_id and access_token are required' }, { status: 400 });
        }

        const result = await testWhatsAppConnection({ phoneNumberId: phone_number_id, accessToken: access_token });

        if (!result.success) {
            return Response.json({ success: false, error: result.error }, { status: 200 });
        }

        return Response.json({ success: true, displayPhoneNumber: result.displayPhoneNumber, verifiedName: result.verifiedName }, { status: 200 });
    } catch (error) {
        console.error('WhatsApp token test error:', error);
        return Response.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
