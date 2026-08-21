import { redirect } from 'next/navigation';
import { getSessionUser } from '@/core/auth/session';

export default async function RootPage() {
    const session = await getSessionUser();

    if (session) {
        redirect('/dashboard');
    } else {
        redirect('/login');
    }
}
