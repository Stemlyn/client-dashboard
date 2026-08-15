import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';

/**
 * Access Audit Logging System
 *
 * Logs all data access for compliance and security.
 * Answers the question: "Who saw this email?"
 */

export interface AuditLog {
    id?: string;
    user_id: string;
    user_role: string;
    action: 'read' | 'write' | 'delete' | 'update';
    resource_type: 'email_event' | 'escalation' | 'user' | 'department' | 'tenant';
    resource_id: string;
    endpoint: string;
    ip_address?: string;
    user_agent?: string;
    timestamp?: Date;
    tenant_id: string;
    metadata?: Record<string, unknown>;
}

/**
 * Log an access event to the audit_logs table
 */
export async function logAccess({
    userId,
    userRole,
    action,
    resourceType,
    resourceId,
    endpoint,
    request,
    metadata,
}: {
    userId: string;
    userRole: string;
    action: 'read' | 'write' | 'delete';
    resourceType: 'email_event' | 'escalation' | 'user' | 'department' | 'tenant';
    resourceId: string;
    endpoint: string;
    request: Request;
    tenantId: string;
    metadata?: Record<string, unknown>;
}): Promise<void> {
    try {
        const ipAddress = request.headers.get('x-forwarded-for') ||
            request.headers.get('x-real-ip') ||
            'unknown';
        const userAgent = request.headers.get('user-agent') || 'unknown';

        await prisma.auditLog.create({
            data: {
                user_id: userId,
                user_role: userRole,
                action,
                resource_type: resourceType,
                resource_id: resourceId,
                endpoint,
                ip_address: ipAddress,
                user_agent: userAgent,
                metadata: metadata as Prisma.InputJsonValue | undefined,
            },
        });
    } catch (error) {
        console.error('Error in logAccess:', error);
        // Silently fail - audit logging is important but not critical
    }
}

/**
 * Query audit logs for a specific resource
 */
export async function getAuditLogs(
    resourceType: string,
    resourceId: string,
    limit: number = 50
): Promise<AuditLog[]> {
    try {
        const data = await prisma.auditLog.findMany({
            where: { resource_type: resourceType, resource_id: resourceId },
            orderBy: { timestamp: 'desc' },
            take: limit,
        });

        return data as unknown as AuditLog[];
    } catch (error) {
        console.error('Error fetching audit logs:', error);
        return [];
    }
}

/**
 * Query audit logs for a specific user
 */
export async function getUserAuditLogs(
    userId: string,
    limit: number = 100
): Promise<AuditLog[]> {
    try {
        const data = await prisma.auditLog.findMany({
            where: { user_id: userId },
            orderBy: { timestamp: 'desc' },
            take: limit,
        });

        return data as unknown as AuditLog[];
    } catch (error) {
        console.error('Error fetching user audit logs:', error);
        return [];
    }
}

export default {
    logAccess,
    getAuditLogs,
    getUserAuditLogs,
};
