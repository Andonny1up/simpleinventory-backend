import { prisma } from "../infrastructure/database/prisma-client";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../infrastructure/config/env";
import { DEFAULT_PERMISSIONS } from "../domain/permissions";
import { AuditService } from "./audit-service";

export class AuthService {
  /**
   * Login para usuarios de Tenant (dueño, compras, cocineros, etc.)
   */
  static async loginTenantUser(tenantSlug: string, username: string, passwordPlain: string) {
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantSlug.toLowerCase().trim() },
    });

    if (!tenant) {
      throw new Error("El negocio o restaurante especificado no existe");
    }

    if (!tenant.isActive || tenant.suspendedAt) {
      throw new Error("La cuenta de este restaurante se encuentra inactiva o suspendida");
    }

    const user = await prisma.user.findFirst({
      where: {
        tenantId: tenant.id,
        username: username.toLowerCase().trim(),
      },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
        directPermissions: {
          include: { permission: true },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new Error("Usuario no encontrado o inactivo");
    }

    const valid = await bcrypt.compare(passwordPlain, user.passwordHash);
    if (!valid) {
      throw new Error("Contraseña incorrecta");
    }

    // Extraer permisos efectivos
    const rolePerms = user.role?.permissions.map((p) => p.permission.tag) || [];
    const directPerms = user.directPermissions.map((p) => p.permission.tag) || [];
    const effectivePermissions = Array.from(new Set([...rolePerms, ...directPerms]));

    const payload = {
      scope: "tenant",
      userId: user.id,
      tenantId: tenant.id,
      username: user.username,
      name: user.name,
      roleId: user.roleId,
      isTenantOwner: user.isTenantOwner,
      permissions: effectivePermissions,
    };

    const token = jwt.sign(payload, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as any });

    // Registrar inicio de sesión en auditoría
    await AuditService.log({
      tenantId: tenant.id,
      userId: user.id,
      username: user.username,
      action: "LOGIN",
      entity: "auth",
      details: `Inicio de sesión exitoso del usuario ${user.username}`,
    });

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        email: user.email,
        isTenantOwner: user.isTenantOwner,
        roleName: user.role?.name || "Sin Rol",
        permissions: effectivePermissions,
      },
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        name: tenant.name,
        businessProfile: tenant.businessProfile,
      },
    };
  }

  /**
   * Login para el SuperAdmin de la plataforma
   */
  static async loginPlatformAdmin(email: string, passwordPlain: string) {
    const admin = await prisma.platformAdmin.findUnique({
      where: { email: email.toLowerCase().trim() },
    });

    if (!admin || !admin.isActive) {
      throw new Error("SuperAdmin no encontrado o inactivo");
    }

    const valid = await bcrypt.compare(passwordPlain, admin.passwordHash);
    if (!valid) {
      throw new Error("Credenciales de SuperAdmin inválidas");
    }

    const payload = {
      scope: "platform",
      adminId: admin.id,
      email: admin.email,
    };

    const token = jwt.sign(payload, env.JWT_SECRET, { expiresIn: "1d" });

    return {
      token,
      admin: {
        id: admin.id,
        email: admin.email,
      },
    };
  }

  /**
   * Helper para sembrar permisos si hiciera falta
   */
  static async seedPermissions() {
    for (const p of DEFAULT_PERMISSIONS) {
      await prisma.permission.upsert({
        where: { tag: p.tag },
        update: { name: p.name, module: p.module, description: p.description },
        create: { tag: p.tag, name: p.name, module: p.module, description: p.description },
      });
    }
  }
}
