import { prisma } from "../infrastructure/database/prisma-client";
import { Prisma } from "@prisma/client";

export interface CreateAuditLogDTO {
  tenantId: string;
  userId?: string | null;
  username: string;
  action: string;
  entity: string;
  entityId?: string | null;
  details: string;
  oldValues?: any;
  newValues?: any;
}

export interface AuditLogFilters {
  action?: string;
  entity?: string;
  userId?: string;
  startDate?: Date | string;
  endDate?: Date | string;
  limit?: number;
}

export class AuditService {
  /**
   * Registrar evento de auditoría. Soporta ejecutarse dentro de una transacción Prisma o de forma directa.
   */
  static async log(dto: CreateAuditLogDTO, tx?: Prisma.TransactionClient) {
    const client = tx || prisma;

    return await client.auditLog.create({
      data: {
        tenantId: dto.tenantId,
        userId: dto.userId || null,
        username: dto.username,
        action: dto.action,
        entity: dto.entity,
        entityId: dto.entityId || null,
        details: dto.details,
        oldValues: dto.oldValues !== undefined ? dto.oldValues : Prisma.JsonNull,
        newValues: dto.newValues !== undefined ? dto.newValues : Prisma.JsonNull,
      },
    });
  }

  /**
   * Consultar historial de auditoría del tenant
   */
  static async listLogs(tenantId: string, filters?: AuditLogFilters) {
    return await prisma.auditLog.findMany({
      where: {
        tenantId,
        ...(filters?.action ? { action: filters.action } : {}),
        ...(filters?.entity ? { entity: filters.entity } : {}),
        ...(filters?.userId ? { userId: filters.userId } : {}),
        ...(filters?.startDate || filters?.endDate
          ? {
              createdAt: {
                ...(filters?.startDate ? { gte: new Date(filters.startDate) } : {}),
                ...(filters?.endDate ? { lte: new Date(filters.endDate) } : {}),
              },
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: filters?.limit ? Number(filters.limit) : 100,
      include: {
        user: {
          select: { id: true, name: true, username: true, role: { select: { name: true } } },
        },
      },
    });
  }
}
