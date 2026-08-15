import { Route } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function RoutingSettingsPage() {
    return (
        <ComingSoon
            icon={Route}
            title="Routing Rules"
            description="Keyword-based department routing runs automatically today — a configurable rules editor isn't built yet."
        />
    );
}
