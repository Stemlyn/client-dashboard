import { Bell } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function NotificationsSettingsPage() {
    return (
        <ComingSoon
            icon={Bell}
            title="Notifications"
            description="Per-event notification channel preferences."
        />
    );
}
