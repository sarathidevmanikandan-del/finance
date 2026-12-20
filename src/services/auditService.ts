import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, companies, userRoles, users } from '../db/schema.ts';

export type CompanyRole = 'ADMIN' | 'ANALYST' | 'VIEWER';

export interface AuthContext {
  userId: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
  companyId: number;
  companyName: string;
  baseCurrency: string;
  role: CompanyRole;
}

export async function logAuditEvent(params: {
  companyId?: number | null;
  userId?: number | null;
  action: string;
  entityType: string;
  entityId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      companyId: params.companyId ?? null,
      userId: params.userId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? '',
      details: params.details ?? {},
      ipAddress: params.ipAddress ?? '',
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}

export async function syncUserAndCompany(params: {
  uid: string;
  email: string;
  displayName?: string;
  photoUrl?: string;
}): Promise<AuthContext> {
  try {
    const upsertedUsers = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: params.email,
        displayName: params.displayName ?? '',
        photoUrl: params.photoUrl ?? '',
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: params.email,
          displayName: params.displayName ?? '',
          photoUrl: params.photoUrl ?? '',
          updatedAt: new Date(),
        },
      })
      .returning();

    const user = upsertedUsers[0];

    const existingRoles = await db
      .select({
        role: userRoles.role,
        companyId: companies.id,
        companyName: companies.name,
        baseCurrency: companies.baseCurrency,
      })
      .from(userRoles)
      .innerJoin(companies, eq(userRoles.companyId, companies.id))
      .where(eq(userRoles.userId, user.id))
      .limit(1);

    if (existingRoles.length > 0) {
      const r = existingRoles[0];
      return {
        userId: user.id,
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoUrl: user.photoUrl,
        companyId: r.companyId,
        companyName: r.companyName,
        baseCurrency: r.baseCurrency,
        role: (r.role as CompanyRole) || 'VIEWER',
      };
    }

    const defaultCompanyName = params.email
      ? `${params.email.split('@')[0].replace(/[^a-zA-Z0-9]/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase())} Treasury`
      : 'Corporate Treasury';

    const createdCompanies = await db
      .insert(companies)
      .values({
        name: defaultCompanyName,
        baseCurrency: 'INR',
        ownerUserId: user.id,
      })
      .returning();

    const company = createdCompanies[0];

    await db.insert(userRoles).values({
      companyId: company.id,
      userId: user.id,
      role: 'ADMIN',
    });

    await logAuditEvent({
      companyId: company.id,
      userId: user.id,
      action: 'COMPANY_INITIALIZED',
      entityType: 'company',
      entityId: String(company.id),
      details: { name: company.name, baseCurrency: company.baseCurrency },
    });

    return {
      userId: user.id,
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      photoUrl: user.photoUrl,
      companyId: company.id,
      companyName: company.name,
      baseCurrency: company.baseCurrency,
      role: 'ADMIN',
    };
  } catch (error) {
    console.error('Database user/company sync failed:', error);
    throw new Error('Failed to synchronize user account.', { cause: error });
  }
}

export async function getAuditLogsForCompany(companyId: number, limit = 50) {
  try {
    return await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        details: auditLogs.details,
        createdAt: auditLogs.createdAt,
        userEmail: users.email,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.userId, users.id))
      .where(eq(auditLogs.companyId, companyId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);
  } catch (error) {
    console.error('Failed to query audit logs:', error);
    throw new Error('Failed to load audit logs.', { cause: error });
  }
}

export async function updateCompanySettings(
  companyId: number,
  userId: number,
  name: string,
  baseCurrency: string,
) {
  const roleRows = await db
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(and(eq(userRoles.companyId, companyId), eq(userRoles.userId, userId)))
    .limit(1);

  if (!roleRows.length || roleRows[0].role !== 'ADMIN') {
    throw new Error('FORBIDDEN: Only ADMIN users can update company settings.');
  }

  const [updated] = await db
    .update(companies)
    .set({ name: name.trim(), baseCurrency })
    .where(eq(companies.id, companyId))
    .returning();

  await logAuditEvent({
    companyId,
    userId,
    action: 'COMPANY_UPDATED',
    entityType: 'company',
    entityId: String(companyId),
    details: { name: updated.name, baseCurrency: updated.baseCurrency },
  });

  return updated;
}

export function canMutatePortfolio(role: CompanyRole): boolean {
  return role === 'ADMIN' || role === 'ANALYST';
}
