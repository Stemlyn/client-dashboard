"use client";

import { usePathname } from 'next/navigation';
import DashboardLayout from '@/components/layout/dashboard-layout';

// Routes that manage their own full-width layout (e.g. a 3-column chat
// view) opt out of the shared reading-width cap below — everything else
// keeps the constrained, centered width that suits forms/tables/dashboards.
const FULL_WIDTH_ROUTES = [/^\/email\/work-items\//, /^\/whatsapp\/inbox/];

export default function DashboardGroupLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isFullWidth = FULL_WIDTH_ROUTES.some((pattern) => pattern.test(pathname));

    return (
        <DashboardLayout>
            {isFullWidth ? children : <div className="max-w-7xl mx-auto">{children}</div>}
        </DashboardLayout>
    );
}
