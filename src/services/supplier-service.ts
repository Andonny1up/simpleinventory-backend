import { prisma } from "../infrastructure/database/prisma-client";
import { RestockType, SupplierStatus } from "@prisma/client";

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
    return await prisma.supplier.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.restockDay !== undefined ? { restockDay: Number(filters.restockDay) } : {}),
        ...(filters?.search
          ? {
              OR: [
                { name: { contains: filters.search.trim() } },
                { contactName: { contains: filters.search.trim() } },
                { phone: { contains: filters.search.trim() } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: { products: true, movements: true },
        },
      },
    });
  }

  /**
   * Detalle de un proveedor con sus productos suministrados
   */
  static async getSupplierById(tenantId: string, id: string) {
    const supplier = await prisma.supplier.findFirst({
      where: { id, tenantId },
      include: {
        products: {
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
          select: { products: true, movements: true },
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
  static async createSupplier(tenantId: string, dto: CreateSupplierDTO) {
    const rType = dto.restockType || "monthly_day";
    return await prisma.supplier.create({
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
          select: { products: true, movements: true },
        },
      },
    });
  }

  /**
   * Actualizar proveedor
   */
  static async updateSupplier(tenantId: string, id: string, dto: UpdateSupplierDTO) {
    const existing = await prisma.supplier.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new Error("Proveedor no encontrado");
    }

    return await prisma.supplier.update({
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
  }

  /**
   * Soft-delete de proveedor (is_active = false)
   */
  static async deleteSupplier(tenantId: string, id: string) {
    const existing = await prisma.supplier.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new Error("Proveedor no encontrado");
    }

    return await prisma.supplier.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
