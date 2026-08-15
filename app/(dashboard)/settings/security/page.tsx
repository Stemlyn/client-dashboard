import { Lock } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function SecuritySettingsPage() {
    return (
        <ComingSoon icon={Lock} title="Security" description="Session, authentication, and access policy settings." />
    );
}
