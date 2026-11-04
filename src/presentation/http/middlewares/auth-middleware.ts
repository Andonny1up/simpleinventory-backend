import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../../../infrastructure/config/env";

export interface TenantUserPayload {
  scope: "tenant";
  userId: string;
  tenantId: string;
  username: string;
  name: string;
  roleId: string | null;
  isTenantOwner: boolean;
  permissions: string[];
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

export function requirePermission(...permissionTags: string[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: { message: "No autenticado" } });
    }
    if (req.user.isTenantOwner) {
      return next(); // Dueño del tenant tiene acceso completo
    }
    const hasAny = permissionTags.some((tag) => req.user!.permissions.includes(tag));
    if (hasAny) {
      return next();
    }
    return res.status(403).json({
      success: false,
      error: {
        code: "FORBIDDEN",
        message: `Requiere permiso: ${permissionTags.join(" o ")}`,
      },
    });
  };
}
