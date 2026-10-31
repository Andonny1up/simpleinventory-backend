import { prisma } from "../infrastructure/database/prisma-client";
import { DEFAULT_PERMISSIONS } from "../domain/permissions";
import bcrypt from "bcryptjs";

export interface CreateTenantDTO {
  name: string;
  slug: string;
  businessProfile?: "RESTAURANT" | "RETAIL" | "GENERIC";
  phone?: string;
  address?: string;
  ownerName: string;
  ownerUsername: string;
  ownerEmail: string;
  ownerPassword: string;
}

export class TenantService {
  /**
   * Crea un Tenant completo y su Usuario Dueño en una sola transacción atómica
   */
  static async createTenantWithAdmin(data: CreateTenantDTO) {
    return await prisma.$transaction(async (tx) => {
      // 1. Asegurar catálogo de permisos global
      for (const p of DEFAULT_PERMISSIONS) {
        await tx.permission.upsert({
          where: { tag: p.tag },
          update: { name: p.name, module: p.module, description: p.description },
          create: { tag: p.tag, name: p.name, module: p.module, description: p.description },
        });
      }

      const allPerms = await tx.permission.findMany({ select: { id: true } });

      // 2. Crear Tenant
      const tenant = await tx.tenant.create({
        data: {
          name: data.name,
          slug: data.slug.toLowerCase().trim(),
          businessProfile: data.businessProfile || "RESTAURANT",
          phone: data.phone,
          address: data.address,
        },
      });

      // 3. Crear Rol "Administrador" del Tenant con todos los permisos
      const adminRole = await tx.role.create({
        data: {
          tenantId: tenant.id,
          name: "Administrador",
          description: "Acceso total a las funciones del restaurante/negocio",
          isSystemRole: true,
          permissions: {
            create: allPerms.map((p) => ({ permissionId: p.id })),
          },
        },
      });

      // 4. Crear Rol "Operativo" (Cocina / Compras)
      const opPerms = await tx.permission.findMany({
        where: {
          tag: {
            in: [
              "nav_inventory", "read_inventory", "adjust_stock_inventory",
              "nav_suppliers", "read_suppliers", "create_suppliers",
              "nav_price_survey", "read_price_survey", "create_price_survey"
            ]
          }
        },
        select: { id: true }
      });

      await tx.role.create({
        data: {
          tenantId: tenant.id,
          name: "Compras y Cocina",
          description: "Relevamiento de precios, registro de compras y consumos",
          isSystemRole: false,
          permissions: {
            create: opPerms.map((p) => ({ permissionId: p.id })),
          },
        },
      });

      // 5. Crear Categoría por defecto "General"
      await tx.category.create({
        data: {
          tenantId: tenant.id,
          name: "General",
          businessCode: "GEN",
        },
      });

      // 6. Crear Usuario Dueño
      const passwordHash = await bcrypt.hash(data.ownerPassword, 10);
      const owner = await tx.user.create({
        data: {
          tenantId: tenant.id,
          name: data.ownerName,
          username: data.ownerUsername.toLowerCase().trim(),
          email: data.ownerEmail.toLowerCase().trim(),
          passwordHash,
          roleId: adminRole.id,
          isTenantOwner: true,
          mustChangePassword: false,
        },
        select: {
          id: true,
          tenantId: true,
          name: true,
          username: true,
          email: true,
          isTenantOwner: true,
          createdAt: true,
        },
      });

      return {
        tenant,
        adminRole,
        owner,
      };
    });
  }
}
