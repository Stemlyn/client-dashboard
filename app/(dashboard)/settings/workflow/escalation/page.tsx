import { ShieldAlert } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function EscalationSettingsPage() {
    return (
        <ComingSoon
            icon={ShieldAlert}
            title="Escalation Policy"
            description="Overdue items auto-escalate today — a configurable multi-level policy editor isn't built yet."
        />
    );
}
