import { FolderSync } from 'lucide-react';
import { ComingSoon } from '@/components/ui/coming-soon';

export default function MailboxMappingPage() {
    return (
        <ComingSoon
            icon={FolderSync}
            title="Mailbox Mapping"
            description="Per-folder sync mapping isn't built yet — connected mailboxes sync their inbox as-is."
        />
    );
}
