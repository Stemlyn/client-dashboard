import Link from 'next/link';
import { Users } from 'lucide-react';

export default function TeamUsersSettingsPage() {
    return (
        <div className="flex flex-col gap-8">
            <div>
                <h2 className="text-xl font-bold tracking-tight">Users</h2>
                <p className="text-zinc-500 text-sm">User management lives on the Team page for now.</p>
            </div>
            <div className="flex flex-col items-center justify-center gap-4 py-24 border border-dashed border-zinc-800/50 rounded-2xl text-zinc-600">
                <Users size={32} />
                <Link href="/team" className="text-sm text-emerald-500 hover:text-emerald-400 font-medium">
                    Go to Team Management →
                </Link>
            </div>
        </div>
    );
}
