import { Timer } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function SlaSettingsPage() {
    return (
        <ComingSoon
            icon={Timer}
            title="SLA Policies"
            description="SLA deadlines are computed automatically by priority today — an editable policy table isn't built yet."
        />
    );
}
