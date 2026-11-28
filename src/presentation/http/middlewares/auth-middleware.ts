import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../../../infrastructure/config/env";
import { prisma } from "../../../infrastructure/database/prisma-client";
import { mergeUserEffectivePermissions } from "../../../domain/security-rules";

export interface TenantUserPayload {
  scope: "tenant";
  userId: string;
  tenantId: string;
  username: string;
  name: string;
  roleId: string | null;
  roleName?: string;
  isTenantOwner: boolean;
  permissions: string[];
}

export function userHasAnyPermission(
  user: TenantUserPayload | undefined,
  permissionTags: string[]
): boolean {
  if (!user) return false;
  if (user.isTenantOwner) {
    return true;
  }
  return permissionTags.some((tag) => user.permissions?.includes(tag));
}

export interface PlatformAdminPayload {
  scope: "platform";
  adminId: string;
  email: string;
}

export interface AuthenticatedRequest extends Request {
  user?: TenantUserPayload;
  platformAdmin?: PlatformAdminPayload;
  tenantId?: string;
}

export function requireTenantAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Token de acceso requerido" },
    });
  }

  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as any;
    if (decoded.scope !== "tenant") {
      return res.status(403).json({
        success: false,
        error: { code: "FORBIDDEN", message: "Este recurso requiere sesión de tenant" },
      });
    }
    req.user = decoded as TenantUserPayload;
    req.tenantId = decoded.tenantId;
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      error: { code: "INVALID_TOKEN", message: "Token inválido o expirado" },
    });
  }
}

export function requirePlatformAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Token de SuperAdmin requerido" },
    });
  }

  const token = authHeader.substring(7);
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as any;
    if (decoded.scope !== "platform") {
      return res.status(403).json({
        success: false,
        error: { code: "FORBIDDEN", message: "Requiere privilegios de SuperAdmin" },
      });
    }
    req.platformAdmin = decoded as PlatformAdminPayload;
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      error: { code: "INVALID_TOKEN", message: "Token de SuperAdmin inválido" },
    });
  }
}

/**
 * Middleware reutilizable de autorización por permisos en tiempo real.
 * Uso en rutas:
 *   router.post("/", requirePermission("create_users"), UserController.createUser);
 *   router.post("/quick-with-purchase", requirePermission("create_inventory"), ProductController.createQuickWithPurchase);
 *
 * Verifica en tiempo real contra la BD que:
 * 1. El usuario y su negocio (Tenant) sigan activos.
 * 2. El usuario sea dueño (`isTenantOwner`), o posea el permiso
 *    en su rol actual o en sus permisos directos (`UserDirectPermission`).
 */
export function requirePermission(...permissionTags: (string | string[])[]) {
  const flattenedTags = permissionTags.flat();
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: { message: "No autenticado" } });
    }

    try {
      const dbUser = await prisma.user.findUnique({
        where: { id: req.user.userId },
        include: {
          tenant: { select: { isActive: true, suspendedAt: true } },
          role: {
            include: {
              permissions: {
                include: { permission: { select: { tag: true } } },
              },
            },
          },
          directPermissions: {
            include: { permission: { select: { tag: true } } },
          },
        },
      });

      if (!dbUser || !dbUser.isActive) {
        return res.status(401).json({
          success: false,
          error: { code: "USER_INACTIVE", message: "Tu cuenta de usuario está inactiva o fue eliminada" },
        });
      }

      if (!dbUser.tenant.isActive || dbUser.tenant.suspendedAt) {
        return res.status(403).json({
          success: false,
          error: { code: "TENANT_SUSPENDED", message: "El negocio se encuentra actualmente en pausa o suspendido" },
        });
      }

      const rolePerms = dbUser.role?.permissions.map((rp) => rp.permission.tag) || [];
      const directPerms = dbUser.directPermissions.map((dp) => dp.permission.tag) || [];
      const livePermissions = mergeUserEffectivePermissions(rolePerms, directPerms);

      // Actualizar permisos vivos en req.user para el resto del ciclo de la petición
      req.user.permissions = livePermissions;
      req.user.isTenantOwner = dbUser.isTenantOwner;
      req.user.roleId = dbUser.roleId;
      req.user.roleName = dbUser.role?.name || undefined;

      // Solo el Dueño principal del negocio (isTenantOwner) tiene acceso total automático.
      // Todos los demás roles (incluido Administrador) respetan estrictamente sus checkboxes de permisos.
      if (dbUser.isTenantOwner) {
        return next();
      }

      const hasAny = flattenedTags.some((tag) => livePermissions.includes(tag));
      if (hasAny) {
        return next();
      }

      return res.status(403).json({
        success: false,
        error: {
          code: "FORBIDDEN",
          message: `Acceso denegado. Requiere permiso: ${flattenedTags.join(" o ")}`,
        },
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { message: "Error al verificar permisos de seguridad" },
      });
    }
  };
}
