import { Target } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function LeadsPage() {
    return (
        <ComingSoon
            icon={Target}
            title="Leads"
            description="Lead pipeline — qualification, follow-up, and conversion tracking."
        />
    );
}
