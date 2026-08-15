import { LifeBuoy } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function SupportPage() {
    return (
        <ComingSoon
            icon={LifeBuoy}
            title="Support"
            description="Support case workspace, grouped by customer and issue type."
        />
    );
}
