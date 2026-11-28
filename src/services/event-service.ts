import { Prisma } from "@prisma/client";
import { prisma } from "../infrastructure/database/prisma-client";
import { AuditService } from "./audit-service";
import { round4 } from "../domain/inventory-rules";

export interface EventSummaryDTO {
  id: string;
  tenantId: string;
  name: string;
  eventDate: string | null;
  description: string | null;
  status: "ACTIVE" | "CLOSED";
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  stats: {
    batchesCount: number;
    entriesCount: number;
    entriesGrossAmount: number;
    entriesDiscountAmount: number;
    entriesNetAmount: number;
    exitsCount: number;
    exitsAmount: number;
  };
}

function parseOptionalDateOnly(raw?: string | null): Date | null {
  if (!raw || !String(raw).trim()) return null;
  const clean = String(raw).trim().split("T")[0] || "";
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
  return isNaN(dt.getTime()) ? null : dt;
}

function formatDateOnly(dt: Date | null | undefined): string | null {
  if (!dt) return null;
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export class EventService {
  /**
   * Lista todos los eventos activos del tenant con resumen de lotes y movimientos ligados (1:N)
   */
  static async listEvents(
    tenantId: string,
    filters?: { status?: "ACTIVE" | "CLOSED" | "ALL"; search?: string }
  ): Promise<EventSummaryDTO[]> {
    const where: any = { tenantId, isActive: true };
    if (filters?.status === "ACTIVE" || filters?.status === "CLOSED") {
      where.status = filters.status;
    }

    const events = await prisma.inventoryEvent.findMany({
      where,
      orderBy: [{ status: "asc" }, { eventDate: "desc" }, { createdAt: "desc" }],
    });

    const cleanSearch = filters?.search?.trim().toLowerCase();
    const filteredEvents = cleanSearch
      ? events.filter(
        (e) =>
          e.name.toLowerCase().includes(cleanSearch) ||
          Boolean(e.description && e.description.toLowerCase().includes(cleanSearch))
      )
      : events;

    if (filteredEvents.length === 0) return [];

    const eventIds = filteredEvents.map((e) => e.id);
    const batchKeyExpr = Prisma.sql`CASE WHEN m.reference_id LIKE 'LOTE-%' THEN m.reference_id ELSE CONCAT('SINGLE-', m.id) END`;

    const statRows = await prisma.$queryRaw<
      Array<{
        eventId: string;
        batchesCount: bigint | number;
        entriesCount: bigint | number;
        entriesGrossAmount: any;
        entriesDiscountAmount: any;
        exitsCount: bigint | number;
        exitsAmount: any;
      }>
    >(Prisma.sql`
      SELECT
        m.event_id AS eventId,
        COUNT(DISTINCT CASE WHEN m.quantity_changed > 0 THEN ${batchKeyExpr} ELSE NULL END) AS batchesCount,
        SUM(CASE WHEN m.quantity_changed > 0 THEN 1 ELSE 0 END) AS entriesCount,
        COALESCE(SUM(CASE WHEN m.quantity_changed > 0 THEN ABS(m.total_amount) ELSE 0 END), 0) AS entriesGrossAmount,
        COALESCE(SUM(CASE WHEN m.quantity_changed > 0 THEN COALESCE(m.discount_amount, 0) ELSE 0 END), 0) AS entriesDiscountAmount,
        SUM(CASE WHEN m.quantity_changed < 0 THEN 1 ELSE 0 END) AS exitsCount,
        COALESCE(SUM(CASE WHEN m.quantity_changed < 0 THEN ABS(m.total_amount) ELSE 0 END), 0) AS exitsAmount
      FROM inventory_movements m
      WHERE m.tenant_id = ${tenantId}
        AND m.event_id IN (${Prisma.join(eventIds)})
        AND (m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
        AND (m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
      GROUP BY m.event_id
    `);

    const statsByEventId = new Map(statRows.map((r) => [r.eventId, r]));

    return filteredEvents.map((e) => {
      const s = statsByEventId.get(e.id);
      const gross = round4(Number(s?.entriesGrossAmount || 0));
      const disc = round4(Number(s?.entriesDiscountAmount || 0));
      return {
        id: e.id,
        tenantId: e.tenantId,
        name: e.name,
        eventDate: formatDateOnly(e.eventDate),
        description: e.description,
        status: e.status as "ACTIVE" | "CLOSED",
        isActive: e.isActive,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
        stats: {
          batchesCount: Number(s?.batchesCount || 0),
          entriesCount: Number(s?.entriesCount || 0),
          entriesGrossAmount: gross,
          entriesDiscountAmount: disc,
          entriesNetAmount: round4(Math.max(0, gross - disc)),
          exitsCount: Number(s?.exitsCount || 0),
          exitsAmount: round4(Number(s?.exitsAmount || 0)),
        },
      };
    });
  }

  static async createEvent(
    tenantId: string,
    dto: {
      name: string;
      eventDate?: string | null;
      description?: string | null;
      userId?: string;
      username?: string;
    }
  ): Promise<EventSummaryDTO> {
    const cleanName = dto.name?.trim();
    if (!cleanName || cleanName.length < 2) {
      throw new Error("El nombre del evento es obligatorio (mínimo 2 caracteres).");
    }

    const parsedDate = parseOptionalDateOnly(dto.eventDate);

    const created = await prisma.inventoryEvent.create({
      data: {
        tenantId,
        name: cleanName.substring(0, 150),
        eventDate: parsedDate,
        description: dto.description?.trim() || null,
        status: "ACTIVE",
        isActive: true,
      },
    });

    await AuditService.log({
      tenantId,
      userId: dto.userId,
      username: dto.username || "sistema",
      action: "CREATE_EVENT",
      entity: "inventory_event",
      entityId: created.id,
      details: `Creación del evento "${created.name}"${parsedDate ? ` (${formatDateOnly(parsedDate)})` : ""
        }`,
      newValues: {
        name: created.name,
        eventDate: formatDateOnly(created.eventDate),
        description: created.description,
      },
    });

    return {
      id: created.id,
      tenantId: created.tenantId,
      name: created.name,
      eventDate: formatDateOnly(created.eventDate),
      description: created.description,
      status: created.status as "ACTIVE" | "CLOSED",
      isActive: created.isActive,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
      stats: {
        batchesCount: 0,
        entriesCount: 0,
        entriesGrossAmount: 0,
        entriesDiscountAmount: 0,
        entriesNetAmount: 0,
        exitsCount: 0,
        exitsAmount: 0,
      },
    };
  }

  static async updateEvent(
    tenantId: string,
    id: string,
    dto: {
      name?: string;
      eventDate?: string | null;
      description?: string | null;
      status?: "ACTIVE" | "CLOSED";
      userId?: string;
      username?: string;
    }
  ): Promise<EventSummaryDTO> {
    const existing = await prisma.inventoryEvent.findFirst({
      where: { id, tenantId, isActive: true },
    });
    if (!existing) {
      throw new Error("Evento no encontrado.");
    }

    const updateData: any = {};
    if (dto.name !== undefined) {
      const cleanName = dto.name.trim();
      if (cleanName.length < 2) {
        throw new Error("El nombre del evento debe tener al menos 2 caracteres.");
      }
      updateData.name = cleanName.substring(0, 150);
    }
    if (dto.eventDate !== undefined) {
      updateData.eventDate = parseOptionalDateOnly(dto.eventDate);
    }
    if (dto.description !== undefined) {
      updateData.description = dto.description ? dto.description.trim() : null;
    }
    if (dto.status === "ACTIVE" || dto.status === "CLOSED") {
      updateData.status = dto.status;
    }

    const updated = await prisma.inventoryEvent.update({
      where: { id: existing.id },
      data: updateData,
    });

    await AuditService.log({
      tenantId,
      userId: dto.userId,
      username: dto.username || "sistema",
      action: "UPDATE_EVENT",
      entity: "inventory_event",
      entityId: updated.id,
      details: `Actualización del evento "${updated.name}" (estado: ${updated.status})`,
      oldValues: {
        name: existing.name,
        eventDate: formatDateOnly(existing.eventDate),
        status: existing.status,
      },
      newValues: {
        name: updated.name,
        eventDate: formatDateOnly(updated.eventDate),
        status: updated.status,
      },
    });

    const list = await this.listEvents(tenantId, { status: "ALL" });
    return (
      list.find((e) => e.id === updated.id) || {
        id: updated.id,
        tenantId: updated.tenantId,
        name: updated.name,
        eventDate: formatDateOnly(updated.eventDate),
        description: updated.description,
        status: updated.status as "ACTIVE" | "CLOSED",
        isActive: updated.isActive,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        stats: {
          batchesCount: 0,
          entriesCount: 0,
          entriesGrossAmount: 0,
          entriesDiscountAmount: 0,
          entriesNetAmount: 0,
          exitsCount: 0,
          exitsAmount: 0,
        },
      }
    );
  }

  static async deleteEvent(
    tenantId: string,
    id: string,
    dto: { userId?: string; username?: string }
  ): Promise<{ message: string }> {
    const existing = await prisma.inventoryEvent.findFirst({
      where: { id, tenantId, isActive: true },
    });
    if (!existing) {
      throw new Error("Evento no encontrado.");
    }

    const linkedMovementsCount = await prisma.inventoryMovement.count({
      where: { tenantId, eventId: existing.id },
    });

    if (linkedMovementsCount > 0) {
      throw new Error(
        `No se puede eliminar "${existing.name}" porque ya tiene ${linkedMovementsCount} movimiento(s) en el Kardex. Márcalo como "Finalizado" para archivarlo sin perder historial.`
      );
    }

    await prisma.inventoryEvent.delete({ where: { id: existing.id } });

    await AuditService.log({
      tenantId,
      userId: dto.userId,
      username: dto.username || "sistema",
      action: "DELETE_EVENT",
      entity: "inventory_event",
      entityId: existing.id,
      details: `Eliminación del evento "${existing.name}" (sin movimientos asociados)`,
    });

    return { message: `Evento "${existing.name}" eliminado correctamente.` };
  }
}
