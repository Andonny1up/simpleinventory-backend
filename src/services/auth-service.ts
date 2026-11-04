import { prisma } from "../infrastructure/database/prisma-client";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../infrastructure/config/env";
import { DEFAULT_PERMISSIONS } from "../domain/permissions";
import { AuditService } from "./audit-service";

export class AuthService {
  /**
   * Login para usuarios de Tenant en Simple Inventory Platform v2.0.0
   * Autentica principalmente por correo electrónico único (email + password).
   * Mantiene soporte opcional de tenantSlug + username para retrocompatibilidad.
   */
  static async loginTenantUser(params: {
    email?: string;
    password: string;
    tenantSlug?: string;
    username?: string;
  }) {
    const { email, password: passwordPlain, tenantSlug, username } = params;

    let user: any = null;
    let tenant: any = null;

    if (email && email.trim()) {
      const cleanEmail = email.toLowerCase().trim();

      // Buscar usuarios con ese email (único en la plataforma)
      const candidates = await prisma.user.findMany({
        where: {
          email: cleanEmail,
        },
        include: {
          tenant: true,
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

      if (candidates.length === 0) {
        throw new Error("No existe ninguna cuenta asociada a este correo electrónico");
      }

      // Si hubiera más de un registro histórico, priorizar aquel cuya contraseña coincida
      for (const candidate of candidates) {
        const valid = await bcrypt.compare(passwordPlain, candidate.passwordHash);
        if (valid) {
          user = candidate;
          tenant = candidate.tenant;
          break;
        }
      }

      if (!user) {
        throw new Error("Contraseña incorrecta");
      }

      if (!user.isActive) {
        throw new Error("Tu cuenta de usuario se encuentra inactiva o en pausa");
      }

      if (!tenant.isActive || tenant.suspendedAt) {
        throw new Error(
          `El negocio "${tenant.name}" se encuentra actualmente en pausa o suspendido. Contacta al administrador de la plataforma.`
        );
      }
    } else if (tenantSlug && username) {
      tenant = await prisma.tenant.findUnique({
        where: { slug: tenantSlug.toLowerCase().trim() },
      });

      if (!tenant) {
        throw new Error("El negocio especificado no existe");
      }

      if (!tenant.isActive || tenant.suspendedAt) {
        throw new Error("La cuenta de este negocio se encuentra en pausa o suspendida");
      }

      user = await prisma.user.findFirst({
        where: {
          tenantId: tenant.id,
          username: username.toLowerCase().trim(),
        },
        include: {
          tenant: true,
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
    } else {
      throw new Error("Correo electrónico y contraseña requeridos");
    }

    // Extraer permisos efectivos
    const rolePerms = user.role?.permissions.map((p: any) => p.permission.tag) || [];
    const directPerms = user.directPermissions.map((p: any) => p.permission.tag) || [];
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
      details: `Inicio de sesión exitoso de ${user.email} (${user.username})`,
    });

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        email: user.email,
        roleId: user.roleId,
        isTenantOwner: user.isTenantOwner,
        mustChangePassword: Boolean(user.mustChangePassword),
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
   * Cambio obligatorio de contraseña en el primer inicio de sesión o tras reseteo por administrador
   */
  static async changeFirstPassword(userId: string, newPassword: string) {
    if (!newPassword || newPassword.trim().length < 6) {
      throw new Error("La nueva contraseña debe tener al menos 6 caracteres");
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new Error("Usuario no encontrado");
    }

    const passwordHash = await bcrypt.hash(newPassword.trim(), 10);

    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        mustChangePassword: false,
      },
    });

    await AuditService.log({
      tenantId: user.tenantId,
      userId: user.id,
      username: user.username,
      action: "UPDATE",
      entity: "auth",
      details: `Usuario ${user.username} actualizó su contraseña inicial obligatoria`,
    });

    return { mustChangePassword: false };
  }

  /**
   * Cambio voluntario de contraseña propia desde el menú superior de perfil
   */
  static async changeOwnPassword(userId: string, currentPassword: string, newPassword: string) {
    if (!currentPassword || !newPassword) {
      throw new Error("Debes ingresar tu contraseña actual y la nueva contraseña");
    }
    if (newPassword.trim().length < 6) {
      throw new Error("La nueva contraseña debe tener al menos 6 caracteres");
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new Error("Usuario no encontrado");
    }

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      throw new Error("La contraseña actual es incorrecta");
    }

    const passwordHash = await bcrypt.hash(newPassword.trim(), 10);

    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        mustChangePassword: false,
      },
    });

    await AuditService.log({
      tenantId: user.tenantId,
      userId: user.id,
      username: user.username,
      action: "UPDATE",
      entity: "auth",
      details: `Usuario ${user.username} cambió su propia contraseña`,
    });

    return { mustChangePassword: false };
  }

  /**
   * Login para el SuperAdmin de la plataforma (/platform/login)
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
