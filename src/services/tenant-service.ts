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
  ownerUsername?: string;
  ownerEmail: string;
  ownerPassword: string;
}

export class TenantService {
  /**
   * Crea un Tenant completo y su Usuario Dueño en una sola transacción atómica.
   * Garantiza que el email del usuario dueño sea único en toda la plataforma.
   */
  static async createTenantWithAdmin(data: CreateTenantDTO) {
    const cleanSlug = data.slug
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-");
    const cleanEmail = data.ownerEmail.toLowerCase().trim();
    const cleanUsername = (
      data.ownerUsername || cleanEmail.split("@")[0] || "admin"
    )
      .toLowerCase()
      .trim();

    const existingSlug = await prisma.tenant.findUnique({
      where: { slug: cleanSlug },
    });
    if (existingSlug) {
      throw new Error(`El identificador de negocio "${cleanSlug}" ya está en uso`);
    }

    const existingEmail = await prisma.user.findFirst({
      where: { email: cleanEmail },
    });
    if (existingEmail) {
      throw new Error(
        `El correo electrónico "${cleanEmail}" ya está registrado en la plataforma`
      );
    }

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
          name: data.name.trim(),
          slug: cleanSlug,
          businessProfile: data.businessProfile || "RESTAURANT",
          phone: data.phone?.trim() || null,
          address: data.address?.trim() || null,
          isActive: true,
          suspendedAt: null,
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
              "nav_inventory",
              "read_inventory",
              "adjust_stock_inventory",
              "nav_suppliers",
              "read_suppliers",
              "create_suppliers",
              "nav_price_survey",
              "read_price_survey",
              "create_price_survey",
            ],
          },
        },
        select: { id: true },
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

      // 6. Crear Usuario Dueño (con mustChangePassword: true para que cambie su clave inicial al primer ingreso)
      const passwordHash = await bcrypt.hash(data.ownerPassword, 10);
      const owner = await tx.user.create({
        data: {
          tenantId: tenant.id,
          name: data.ownerName.trim(),
          username: cleanUsername,
          email: cleanEmail,
          passwordHash,
          roleId: adminRole.id,
          isActive: true,
          isTenantOwner: true,
          mustChangePassword: true,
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

  /**
   * Activa o pone en pausa/suspensión un Tenant (nunca se elimina por seguridad)
   */
  static async updateTenantStatus(tenantId: string, isActive: boolean) {
    const existing = await prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!existing) {
      throw new Error("Negocio / Tenant no encontrado");
    }

    return await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        isActive,
        suspendedAt: isActive ? null : new Date(),
      },
      include: {
        users: {
          orderBy: [{ isTenantOwner: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            name: true,
            email: true,
            username: true,
            isTenantOwner: true,
            isActive: true,
            role: { select: { id: true, name: true } },
          },
        },
        roles: {
          orderBy: { isSystemRole: "desc" },
          select: { id: true, name: true },
        },
        _count: {
          select: { users: true, products: true, suppliers: true, movements: true },
        },
      },
    });
  }

  /**
   * Permite al PlatformAdmin cambiar la contraseña de cualquier usuario (incluido el dueño/admin) de un Tenant
   */
  static async resetTenantUserPassword(tenantId: string, userId: string, newPassword: string) {
    if (!newPassword || newPassword.trim().length < 6) {
      throw new Error("La nueva contraseña debe tener al menos 6 caracteres");
    }

    const user = await prisma.user.findFirst({
      where: { id: userId, tenantId },
    });

    if (!user) {
      throw new Error("El usuario no pertenece a este negocio o no existe");
    }

    const passwordHash = await bcrypt.hash(newPassword.trim(), 10);

    return await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        username: true,
        isTenantOwner: true,
        isActive: true,
        role: { select: { id: true, name: true } },
      },
    });
  }
}
