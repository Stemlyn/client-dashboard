"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/components/ui/dashboard-components';

interface SettingsNavItem {
    name: string;
    href?: string; // omitted = no page built yet, shown disabled with a "Soon" badge
}

interface SettingsNavGroup {
    label: string;
    roles: string[]; // roles that can see this group at all; empty = everyone
    items: SettingsNavItem[];
}

const SETTINGS_NAV: SettingsNavGroup[] = [
    {
        label: 'My Account',
        roles: [],
        items: [
            { name: 'Profile', href: '/settings/profile' },
            { name: 'Signature', href: '/settings/email/signature' },
            { name: 'Notifications', href: '/settings/notifications' },
        ],
    },
    {
        label: 'Organization & Channels',
        roles: ['ORG_ADMIN', 'SUPER_ADMIN'],
        items: [
            { name: 'General Info & Branding' },
            { name: 'Email Connections', href: '/settings/email' },
            { name: 'Email Sync', href: '/settings/email/sync' },
            { name: 'WhatsApp Numbers', href: '/settings/whatsapp' },
            { name: 'Forms' },
            { name: 'Ads' },
            { name: 'Mailbox Mapping', href: '/settings/email/mailboxes' },
            { name: 'Departments', href: '/settings/team/departments' },
        ],
    },
    {
        label: 'Email Integrations',
        roles: ['SUPER_ADMIN'], // matches the SUPER_ADMIN guard on /api/settings/microsoft-app-registration
        items: [
            { name: 'Microsoft 365 App Registration', href: '/settings/email/microsoft' },
        ],
    },
    {
        label: 'AI & Automation',
        roles: ['SUPER_ADMIN'], // matches the actual API guard on /api/settings/ai-providers — ORG_ADMIN would 403
        items: [
            { name: 'AI Provider & Models', href: '/settings/ai' },
            { name: 'Knowledge Base', href: '/settings/knowledge' },
            { name: 'Behavior & Correction Rules' },
            { name: 'Grounding & Safety Guardrails' },
        ],
    },
    {
        label: 'Operations & Workflow',
        roles: ['ORG_ADMIN', 'DEPT_LEAD', 'SUPER_ADMIN'],
        items: [
            { name: 'Phase Routing Rules', href: '/settings/workflow/routing' },
            { name: 'SLA & Priority Tiers', href: '/settings/workflow/sla' },
            { name: 'Follow-Up & Escalation Triggers', href: '/settings/workflow/escalation' },
        ],
    },
    {
        label: 'Team & Security',
        roles: ['ORG_ADMIN', 'SUPER_ADMIN'],
        items: [
            { name: 'Members & Invites', href: '/settings/team/users' },
            { name: 'Roles & Permissions', href: '/settings/team/roles' },
            { name: 'Audit Logs & API Tokens' },
            { name: 'Security', href: '/settings/security' },
        ],
    },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const [role, setRole] = useState<string | null>(null);

    useEffect(() => {
        fetch('/api/me')
            .then((r) => r.json())
            .then((body) => setRole(body?.data?.role ?? null))
            .catch(() => setRole(null));
    }, []);

    // While role is unknown (still loading), show every group rather than
    // flashing "My Account only" and then expanding once the fetch lands —
    // less jarring than a layout that visibly grows a beat after load.
    const visibleGroups = SETTINGS_NAV.filter(
        (group) => group.roles.length === 0 || role === null || group.roles.includes(role)
    );

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
                <p className="text-zinc-500">Configuration — not the operational workspace.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-8 items-start">
                <nav className="flex flex-col gap-5">
                    {visibleGroups.map((group) => (
                        <div key={group.label} className="flex flex-col gap-1">
                            <span className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-zinc-600">
                                {group.label}
                            </span>
                            {group.items.map((item) => {
                                if (!item.href) {
                                    return (
                                        <div
                                            key={item.name}
                                            className="flex items-center justify-between px-3 py-1.5 rounded-lg text-sm text-zinc-600 cursor-not-allowed"
                                        >
                                            <span>{item.name}</span>
                                            <span className="text-[9px] uppercase tracking-wide text-zinc-600 bg-zinc-800/50 px-1.5 py-0.5 rounded">
                                                Soon
                                            </span>
                                        </div>
                                    );
                                }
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
