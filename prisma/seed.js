require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const bcrypt = require('bcryptjs');

const adapter = new PrismaBetterSqlite3({
    url: process.env.DATABASE_URL ?? 'file:./prisma/dev.db',
});
const prisma = new PrismaClient({ adapter });

const TENANT_ID = 'dev-tenant-id';
const USER_ID = 'dev-user-id';

// Bootstraps only the tenant/department/user identity this app currently
// operates as (see NEXT_PUBLIC_MOCK_TENANT_ID / NEXT_PUBLIC_MOCK_USER_ID) —
// no fake email conversations, no demo login. Real data comes from real use.
async function main() {
    const tenant = await prisma.tenant.upsert({
        where: { id: TENANT_ID },
        update: {},
        create: { id: TENANT_ID, name: 'Dev Tenant' },
    });

    const departmentNames = ['Customer Support', 'Technical Ops', 'Sales'];
    const departments = [];
    for (const name of departmentNames) {
        const existing = await prisma.department.findFirst({
            where: { tenant_id: tenant.id, name },
        });
        departments.push(
            existing ??
            (await prisma.department.create({
                data: { tenant_id: tenant.id, name },
            }))
        );
    }

    const devPasswordHash = await bcrypt.hash('seed-placeholder-not-a-real-password', 10);

    await prisma.user.upsert({
        where: { id: USER_ID },
        update: {},
        create: {
            id: USER_ID,
            email: 'dev@example.com',
            full_name: 'Development User',
            role: 'ORG_ADMIN',
            password_hash: devPasswordHash,
            tenant_id: tenant.id,
            department_id: departments[0].id,
        },
    });

    console.log('Seed complete: tenant/departments/user only, no demo data.');
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
