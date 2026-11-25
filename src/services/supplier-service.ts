import { prisma } from "../infrastructure/database/prisma-client";
import { RestockType, SupplierStatus } from "@prisma/client";
import { AuditService } from "./audit-service";

export interface CreateSupplierDTO {
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  restockType?: RestockType;
  restockDay?: number;
  restockDate?: Date | string;
  notes?: string;
  status?: SupplierStatus;
}

export interface UpdateSupplierDTO {
  name?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  restockType?: RestockType;
  restockDay?: number;
  restockDate?: Date | string;
  notes?: string;
  status?: SupplierStatus;
  isActive?: boolean;
}

export class SupplierService {
  /**
   * Listar proveedores del tenant con soporte de búsqueda y filtros
   */
  static async listSuppliers(
    tenantId: string,
    filters?: { search?: string; status?: SupplierStatus; restockDay?: number }
  ) {
    const suppliers = await prisma.supplier.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.restockDay !== undefined ? { restockDay: Number(filters.restockDay) } : {}),
      },
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: {
            products: { where: { product: { isActive: true } } },
            movements: true,
          },
        },
      },
    });

    if (!filters?.search || !filters.search.trim()) return suppliers;
    const q = filters.search.trim().toLowerCase();
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        Boolean(s.contactName && s.contactName.toLowerCase().includes(q)) ||
        Boolean(s.phone && s.phone.toLowerCase().includes(q))
    );
  }

  /**
   * Detalle de un proveedor con sus productos suministrados
   */
  static async getSupplierById(tenantId: string, id: string) {
    const supplier = await prisma.supplier.findFirst({
      where: { id, tenantId },
      include: {
        products: {
          where: { product: { isActive: true } },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "desc" }],
          include: {
            product: {
              select: {
                id: true,
                systemCode: true,
                name: true,
                barcode: true,
                baseUnit: true,
                currentStock: true,
                costPrice: true,
                lastPurchaseCost: true,
                salePrice: true,
                minStockAlert: true,
                isActive: true,
                packages: true,
              },
            },
          },
        },
        _count: {
          select: {
            products: { where: { product: { isActive: true } } },
            movements: true,
          },
        },
      },
    });

    if (!supplier) {
      throw new Error("Proveedor no encontrado");
    }

    return supplier;
  }

  /**
   * Crear proveedor
   */
  static async createSupplier(
    tenantId: string,
    dto: CreateSupplierDTO,
    actor?: { userId?: string; username?: string }
  ) {
    const rType = dto.restockType || "monthly_day";
    const supplier = await prisma.supplier.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        contactName: dto.contactName?.trim() || null,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim() || null,
        address: dto.address?.trim() || null,
        restockType: rType,
        restockDay:
          rType === "monthly_day" && dto.restockDay !== undefined && dto.restockDay !== null
            ? Number(dto.restockDay)
            : null,
        restockDate:
          rType === "specific_date" && dto.restockDate ? new Date(dto.restockDate) : null,
        notes: dto.notes?.trim() || null,
        status: dto.status || "ACTIVE",
      },
      include: {
        _count: {
          select: {
            products: { where: { product: { isActive: true } } },
            movements: true,
          },
        },
      },
    });

    await AuditService.log({
      tenantId,
      userId: actor?.userId,
      username: actor?.username || "sistema",
      action: "CREATE_SUPPLIER",
      entity: "supplier",
      entityId: supplier.id,
      details: `Creación del proveedor "${supplier.name}"`,
      newValues: {
        name: supplier.name,
        contactName: supplier.contactName,
        phone: supplier.phone,
        email: supplier.email,
        restockType: supplier.restockType,
        status: supplier.status,
      },
    });

    return supplier;
  }

  /**
   * Actualizar proveedor
   */
  static async updateSupplier(
    tenantId: string,
    id: string,
    dto: UpdateSupplierDTO,
    actor?: { userId?: string; username?: string }
  ) {
    const existing = await prisma.supplier.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new Error("Proveedor no encontrado");
    }

    const updated = await prisma.supplier.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.contactName !== undefined ? { contactName: dto.contactName?.trim() || null } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone?.trim() || null } : {}),
        ...(dto.email !== undefined ? { email: dto.email?.trim() || null } : {}),
        ...(dto.address !== undefined ? { address: dto.address?.trim() || null } : {}),
        ...(dto.restockType !== undefined ? { restockType: dto.restockType } : {}),
        ...(dto.restockDay !== undefined
          ? { restockDay: dto.restockDay !== null ? Number(dto.restockDay) : null }
          : {}),
        ...(dto.restockDate !== undefined
          ? { restockDate: dto.restockDate ? new Date(dto.restockDate) : null }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await AuditService.log({
      tenantId,
      userId: actor?.userId,
      username: actor?.username || "sistema",
      action: "UPDATE_SUPPLIER",
      entity: "supplier",
      entityId: id,
      details: `Actualización de datos del proveedor "${updated.name}"`,
      oldValues: {
        name: existing.name,
        contactName: existing.contactName,
        phone: existing.phone,
        email: existing.email,
        address: existing.address,
        restockType: existing.restockType,
        restockDay: existing.restockDay,
        status: existing.status,
        isActive: existing.isActive,
      },
      newValues: {
        name: updated.name,
        contactName: updated.contactName,
        phone: updated.phone,
        email: updated.email,
        address: updated.address,
        restockType: updated.restockType,
        restockDay: updated.restockDay,
        status: updated.status,
        isActive: updated.isActive,
      },
    });

    return updated;
  }

  /**
   * Soft-delete de proveedor (is_active = false)
   */
  static async deleteSupplier(
    tenantId: string,
    id: string,
    actor?: { userId?: string; username?: string }
  ) {
    const existing = await prisma.supplier.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new Error("Proveedor no encontrado");
    }

    const updated = await prisma.supplier.update({
      where: { id },
      data: { isActive: false },
    });

    await AuditService.log({
      tenantId,
      userId: actor?.userId,
      username: actor?.username || "sistema",
      action: "DELETE_SUPPLIER",
      entity: "supplier",
      entityId: id,
      details: `Baja / Desactivación del proveedor "${existing.name}"`,
      oldValues: { isActive: true },
      newValues: { isActive: false },
    });

    return updated;
  }
}
