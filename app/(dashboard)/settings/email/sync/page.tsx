import { RefreshCw } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function SyncSettingsPage() {
    return (
        <ComingSoon
            icon={RefreshCw}
            title="Sync"
            description="Sync frequency and history for connected mailboxes."
        />
    );
}
