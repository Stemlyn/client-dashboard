"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/components/ui/dashboard-components';

interface SettingsNavItem {
    name: string;
    href: string;
}

interface SettingsNavGroup {
    label: string;
    items: SettingsNavItem[];
}

const SETTINGS_NAV: SettingsNavGroup[] = [
    {
        label: 'Account',
        items: [{ name: 'Profile', href: '/settings/profile' }],
    },
    {
        label: 'Email',
        items: [
            { name: 'Connections', href: '/settings/email' },
            { name: 'Mailbox Mapping', href: '/settings/email/mailboxes' },
            { name: 'Sync', href: '/settings/email/sync' },
            { name: 'Signature', href: '/settings/email/signature' },
        ],
    },
    {
        label: 'WhatsApp',
        items: [{ name: 'WhatsApp Numbers', href: '/settings/whatsapp' }],
    },
    {
        label: 'Workflow',
        items: [
            { name: 'Routing', href: '/settings/workflow/routing' },
            { name: 'SLA', href: '/settings/workflow/sla' },
            { name: 'Escalation', href: '/settings/workflow/escalation' },
        ],
    },
    {
        label: 'AI',
        items: [{ name: 'AI Provider', href: '/settings/ai' }],
    },
    {
        label: 'Notifications',
        items: [{ name: 'Notifications', href: '/settings/notifications' }],
    },
    {
        label: 'Team',
        items: [
            { name: 'Users', href: '/settings/team/users' },
            { name: 'Roles', href: '/settings/team/roles' },
            { name: 'Departments', href: '/settings/team/departments' },
        ],
    },
    {
        label: 'Security',
        items: [{ name: 'Security', href: '/settings/security' }],
    },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
                <p className="text-zinc-500">Configuration — not the operational workspace.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-8 items-start">
                <nav className="flex flex-col gap-5">
                    {SETTINGS_NAV.map((group) => (
                        <div key={group.label} className="flex flex-col gap-1">
                            {group.items.length > 1 && (
                                <span className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-zinc-600">
                                    {group.label}
                                </span>
                            )}
                            {group.items.map((item) => {
                                const active = pathname === item.href;
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        className={cn(
                                            'px-3 py-1.5 rounded-lg text-sm transition-colors',
                                            active
                                                ? 'bg-zinc-50 text-zinc-950 font-medium'
                                                : 'text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50'
                                        )}
                                    >
                                        {item.name}
                                    </Link>
                                );
                            })}
                        </div>
                    ))}
                </nav>

                <div className="min-w-0">{children}</div>
            </div>
        </div>
    );
}
