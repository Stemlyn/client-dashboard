import { useQuery } from '@tanstack/react-query';

export interface NotificationEntry {
    id: string;
    type: 'NEW_EMAIL' | 'SLA_BREACHED' | 'NEW_WHATSAPP';
    title: string;
    body: string | null;
    work_item_id: string | null;
    read: boolean;
    created_at: string;
}

async function fetchNotifications(): Promise<{ data: NotificationEntry[]; unreadCount: number }> {
    const response = await fetch('/api/notifications');
    if (!response.ok) {
        throw new Error('Network response was not ok');
    }
    return response.json();
}

export function useNotifications() {
    return useQuery({
        queryKey: ['notifications'],
        queryFn: fetchNotifications,
        refetchInterval: 10_000,
    });
}
