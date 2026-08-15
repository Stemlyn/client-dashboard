"use client";

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    LayoutDashboard,
    Mail,
    MessageCircle,
    Instagram,
    MessageSquare,
    ListChecks,
    ShieldAlert,
    Target,
    LifeBuoy,
    Building2,
    Users,
    Settings,
    LogOut,
    UserCircle,
    Send,
    PenLine,
    Menu,
    X
} from 'lucide-react';
import { cn } from '@/components/ui/dashboard-components';
import Image from 'next/image';
import { NotificationBell } from '@/components/layout/notification-bell';
import { useWorkItems } from '@/hooks/useWorkItems';

interface NavItem {
    name: string;
    href: string;
    icon: React.ElementType;
    // Drives the unread badge + its accent color. Only Conversations items
    // carry this — every other nav item has no per-channel count.
    channel?: 'EMAIL' | 'WHATSAPP';
    // Not built yet — rendered disabled with a "Soon" pill instead of a
    // working link, so the nav shows where the next channel will slot in
    // without pretending it already works.
    future?: boolean;
}

interface NavGroup {
    label: string | null; // null = ungrouped (top-level item like Dashboard)
    items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
    { label: null, items: [{ name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard }] },
    {
        label: 'Conversations',
        items: [
            { name: 'Email', href: '/email/inbox', icon: Mail, channel: 'EMAIL' },
            { name: 'WhatsApp', href: '/whatsapp/inbox', icon: MessageCircle, channel: 'WHATSAPP' },
            { name: 'Instagram DM', href: '#', icon: Instagram, future: true },
            { name: 'SMS', href: '#', icon: MessageSquare, future: true },
        ],
    },
    {
        label: 'Work',
        items: [
            { name: 'My Work', href: '/email/my-work', icon: ListChecks },
            { name: 'Drafts', href: '/email/drafts', icon: PenLine },
            { name: 'Sent', href: '/email/sent', icon: Send },
            { name: 'Escalations', href: '/escalations', icon: ShieldAlert },
        ],
    },
    {
        label: 'Operations',
        items: [
            { name: 'Leads', href: '/leads', icon: Target },
            { name: 'Support', href: '/support', icon: LifeBuoy },
            { name: 'Customers', href: '/customers', icon: Building2 },
        ],
    },
    {
        label: 'Administration',
        items: [
            { name: 'Team', href: '/team', icon: Users },
            { name: 'Settings', href: '/settings', icon: Settings },
        ],
    },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
    const [userData, setUserData] = useState<{
        email: string;
        fullName: string;
        role: string;
        tenantName: string;
    } | null>(null);

    useEffect(() => {
        async function loadUserData() {
            try {
                const response = await fetch('/api/me');
                if (!response.ok) {
                    console.error('Error fetching user profile:', await response.text());
                    return;
                }

                const { data: profile } = await response.json();

                setUserData({
                    email: profile.email || '',
                    fullName: profile.full_name || 'User',
                    role: profile.role || 'agent',
                    tenantName: profile.tenant_name || 'Unknown Tenant'
                });
            } catch (error) {
                console.error('Error loading user data:', error);
            }
        }

        loadUserData();
    }, []);

    // Same "customer conversations that need you" definition each channel
    // inbox itself uses — compose-originated items don't belong in this
    // count either, for the same reason they're excluded from the inbox.
    // Split per channel so Email and WhatsApp show their own badge instead
    // of one merged number that doesn't tell you which inbox to check.
    const { data: workItemsData } = useWorkItems();
    const unopenedItems = (workItemsData?.data ?? []).filter(
        (item) => item.status === 'UNOPENED' && !item.isCompose
    );
    const unopenedCountByChannel: Record<'EMAIL' | 'WHATSAPP', number> = {
        EMAIL: unopenedItems.filter((item) => item.channel === 'EMAIL').length,
        WHATSAPP: unopenedItems.filter((item) => item.channel === 'WHATSAPP').length,
    };

    // A route change should always close the mobile drawer — otherwise
    // it's still covering the new page you just tapped through to.
    useEffect(() => {
        setIsMobileNavOpen(false);
    }, [pathname]);

    const isActive = (href: string) => pathname === href || pathname.startsWith(href + '/');

    return (
        <div className="min-h-screen bg-zinc-950 text-zinc-50 flex flex-col h-screen overflow-hidden">
            {/* Header */}
            <header className="relative z-40 h-12 border-b border-zinc-800/50 glass flex items-center px-3 sm:px-6 justify-between shrink-0 gap-2">
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                    <button
                        onClick={() => setIsMobileNavOpen(true)}
                        className="lg:hidden p-1.5 -ml-1.5 rounded-lg text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50 transition-colors shrink-0"
                        aria-label="Open navigation"
                    >
                        <Menu size={18} />
                    </button>
                    <Image src="/logo.png" alt="Logo" width={32} height={32} className="shrink-0" />
                    <span className="hidden sm:inline text-zinc-600">/</span>
                    <span className="hidden sm:inline text-sm font-medium text-zinc-200 truncate">{userData?.tenantName || 'Loading...'}</span>
                    <span className="hidden md:inline text-zinc-600">/</span>
                    <span className="hidden md:inline text-sm font-medium truncate">{userData?.email || 'Loading...'}</span>
                </div>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                    <NotificationBell />
                    <Link href="/settings/profile" className="flex items-center gap-2 sm:gap-4 group">
                        <div className="hidden sm:flex flex-col items-end">
                            <span className="text-xs font-medium text-zinc-50 group-hover:text-emerald-400 transition-colors">{userData?.fullName || 'User'}</span>
                            <span className="text-[10px] text-zinc-500 uppercase tracking-wider">{userData?.role || 'role'}</span>
                        </div>
                        <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center group-hover:border-emerald-500/40 transition-colors">
                            <UserCircle className="w-5 h-5 text-zinc-400 group-hover:text-emerald-400 transition-colors" />
                        </div>
                    </Link>
                </div>
            </header>

            <div className="flex flex-1 overflow-hidden relative">
                {/* Backdrop — mobile/tablet only, dismisses the drawer */}
                {isMobileNavOpen && (
                    <div
                        className="fixed inset-0 top-12 bg-black/60 z-40 lg:hidden"
                        onClick={() => setIsMobileNavOpen(false)}
                        aria-hidden="true"
                    />
                )}

                {/* Sidebar — an overlay drawer below lg (fixed, slides in/out),
                    an in-flow collapsible column at lg+ (existing behavior). */}
                <aside className={cn(
                    "fixed inset-y-0 left-0 top-12 z-50 w-64 border-r border-zinc-800/50 glass transition-transform duration-300 flex flex-col",
                    "lg:static lg:top-0 lg:translate-x-0 lg:transition-[width]",
                    isMobileNavOpen ? "translate-x-0" : "-translate-x-full",
                    isSidebarOpen ? "lg:w-60" : "lg:w-20"
                )}>
                    <div className="flex items-center justify-between px-3 py-3 border-b border-zinc-800/50 lg:hidden">
                        <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Menu</span>
                        <button
                            onClick={() => setIsMobileNavOpen(false)}
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-50 hover:bg-zinc-800/50 transition-colors"
                            aria-label="Close navigation"
                        >
                            <X size={16} />
                        </button>
                    </div>
                    <nav className="flex-1 px-3 py-4 flex flex-col gap-5 overflow-y-auto">
                        {NAV_GROUPS.map((group, idx) => (
                            <div key={group.label ?? `group-${idx}`} className="flex flex-col gap-1">
                                {group.label && isSidebarOpen && (
                                    <span className="px-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-zinc-600">
                                        {group.label}
                                    </span>
                                )}
                                {group.items.map((item) => {
                                    if (item.future) {
                                        return (
                                            <div
                                                key={item.name}
                                                className="flex items-center gap-3 px-3 py-2 rounded-lg text-zinc-600 cursor-default"
                                                title={`${item.name} — coming soon`}
                                            >
                                                <item.icon className="w-5 h-5 shrink-0" />
                                                {isSidebarOpen && <span className="text-sm font-medium flex-1">{item.name}</span>}
                                                {isSidebarOpen && (
                                                    <span className="text-[9px] font-bold uppercase tracking-wide text-zinc-700 border border-dashed border-zinc-700 rounded px-1.5 py-0.5 shrink-0">
                                                        Soon
                                                    </span>
                                                )}
                                            </div>
                                        );
                                    }

                                    const active = isActive(item.href);
                                    const count = item.channel ? unopenedCountByChannel[item.channel] : 0;
                                    return (
                                        <Link
                                            key={item.name}
                                            href={item.href}
                                            className={cn(
                                                "flex items-center gap-3 px-3 py-2 rounded-lg transition-all group",
                                                active
                                                    ? "bg-zinc-50 text-zinc-950"
                                                    : "hover:bg-zinc-800/50 text-zinc-400 hover:text-zinc-50"
                                            )}
                                        >
                                            <item.icon className="w-5 h-5 shrink-0" />
                                            {isSidebarOpen && <span className="text-sm font-medium flex-1">{item.name}</span>}
                                            {count > 0 && (
                                                <span
                                                    className={cn(
                                                        'min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0',
                                                        active
                                                            ? 'bg-zinc-950 text-zinc-50'
                                                            : item.channel === 'WHATSAPP'
                                                                ? 'bg-whatsapp text-black'
                                                                : 'bg-emerald-500 text-black'
                                                    )}
                                                >
                                                    {count > 99 ? '99+' : count}
                                                </span>
                                            )}
                                        </Link>
                                    );
                                })}
                            </div>
                        ))}
                    </nav>

                    <div className="p-3 border-t border-zinc-800/50">
                        <button
                            onClick={() => setIsSidebarOpen((v) => !v)}
                            className="hidden lg:flex items-center gap-3 px-3 py-2 w-full rounded-lg text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/50 transition-all text-xs"
                        >
                            {isSidebarOpen ? '← Collapse' : '→'}
                        </button>
                        <button
                            className={cn(
                                "flex items-center gap-3 px-3 py-2 w-full rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition-all"
                            )}
                        >
                            <LogOut className="w-5 h-5 shrink-0" />
                            {isSidebarOpen && <span className="text-sm font-medium">Logout (Disabled)</span>}
                        </button>
                    </div>
                </aside>

                {/* Main Content */}
                <main className="flex-1 flex flex-col overflow-hidden w-full min-w-0">
                    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
                        {children}
                    </div>
                </main>
            </div>
        </div>
    );
}
