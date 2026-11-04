import bcrypt from "bcryptjs";
import { prisma } from "../infrastructure/database/prisma-client";

export interface CreateTenantUserDTO {
  tenantId: string;
  name: string;
  email: string;
  username?: string;
  password: string;
  roleId?: string;
  isActive?: boolean;
}

export interface UpdateTenantUserDTO {
  name?: string;
  email?: string;
  username?: string;
  password?: string;
  roleId?: string;
  isActive?: boolean;
}

export class UserService {
  static async listTenantUsers(tenantId: string) {
    const users = await prisma.user.findMany({
      where: { tenantId },
      orderBy: [{ isTenantOwner: "desc" }, { createdAt: "asc" }],
      select: {
        id: true,
        tenantId: true,
        username: true,
        email: true,
        name: true,
        roleId: true,
        isActive: true,
        isTenantOwner: true,
        mustChangePassword: true,
        createdAt: true,
        role: {
          select: { id: true, name: true },
        },
        directPermissions: {
          include: {
            permission: {
              select: { id: true, tag: true, name: true },
            },
          },
        },
      },
    });

    return users.map((u) => ({
      id: u.id,
      tenantId: u.tenantId,
      username: u.username,
      email: u.email,
      name: u.name,
      roleId: u.roleId,
      roleName: u.role?.name || "Sin Rol",
      isActive: u.isActive,
      isTenantOwner: u.isTenantOwner,
      mustChangePassword: u.mustChangePassword,
      createdAt: u.createdAt,
      role: u.role,
      directPermissionIds: u.directPermissions.map((dp) => dp.permissionId),
      directPermissionTags: u.directPermissions.map((dp) => dp.permission.tag),
    }));
  }

  static async createTenantUser(dto: CreateTenantUserDTO) {
    const cleanEmail = dto.email.toLowerCase().trim();
    const baseUsername = (dto.username || cleanEmail.split("@")[0] || "usuario")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9._-]/g, "");

    // Verificar unicidad global del correo para el login unificado por email
    const existingEmail = await prisma.user.findFirst({
      where: { email: cleanEmail },
    });
    if (existingEmail) {
      throw new Error(`El correo electrónico "${cleanEmail}" ya está registrado`);
    }

    // Garantizar username único dentro del tenant
    let finalUsername = baseUsername || "usuario";
    const existingUsername = await prisma.user.findUnique({
      where: {
        tenantId_username: {
          tenantId: dto.tenantId,
          username: finalUsername,
        },
      },
    });
    if (existingUsername) {
      finalUsername = `${finalUsername}_${Math.floor(100 + Math.random() * 900)}`;
    }

    let targetRoleId = dto.roleId || null;
    if (!targetRoleId) {
      const defaultRole = await prisma.role.findFirst({
        where: { tenantId: dto.tenantId },
        orderBy: { isSystemRole: "asc" },
      });
      targetRoleId = defaultRole?.id || null;
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    const created = await prisma.user.create({
      data: {
        tenantId: dto.tenantId,
        name: dto.name.trim(),
        email: cleanEmail,
        username: finalUsername,
        passwordHash,
        roleId: targetRoleId,
        isActive: dto.isActive !== undefined ? dto.isActive : true,
        isTenantOwner: false,
        mustChangePassword: true,
      },
      include: {
        role: {
          select: { id: true, name: true },
        },
      },
    });

    return {
      ...created,
      roleName: created.role?.name || "Sin Rol",
      directPermissionIds: [],
      directPermissionTags: [],
    };
  }

  static async updateTenantUser(
    tenantId: string,
    userId: string,
    dto: UpdateTenantUserDTO,
    currentUserId?: string
  ) {
    const user = await prisma.user.findFirst({
      where: { id: userId, tenantId },
    });
    if (!user) {
      throw new Error("Usuario no encontrado en este negocio");
    }

    const isEditingSelf = Boolean(currentUserId && userId === currentUserId);

    if (user.isTenantOwner && dto.isActive === false) {
      throw new Error("No se puede desactivar al usuario dueño principal del negocio");
    }

    if (isEditingSelf && dto.isActive === false) {
      throw new Error("No puedes desactivar tu propia cuenta en sesión");
    }

    if (isEditingSelf && dto.password && dto.password.trim()) {
      throw new Error(
        "Por seguridad, no puedes cambiar tu propia contraseña desde el módulo de usuarios. Usa la opción 'Cambiar Contraseña' en tu perfil de la barra superior."
      );
    }

    const updateData: any = {};

    if (dto.name !== undefined && dto.name.trim()) {
      updateData.name = dto.name.trim();
    }

    if (dto.email !== undefined && dto.email.trim()) {
      const cleanEmail = dto.email.toLowerCase().trim();
      if (cleanEmail !== user.email) {
        const dupEmail = await prisma.user.findFirst({
          where: { email: cleanEmail, id: { not: userId } },
        });
        if (dupEmail) {
          throw new Error(`El correo electrónico "${cleanEmail}" ya está en uso por otro usuario`);
        }
        updateData.email = cleanEmail;
      }
    }

    if (dto.username !== undefined && dto.username.trim()) {
      const cleanUsername = dto.username
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9._-]/g, "");
      if (cleanUsername && cleanUsername !== user.username) {
        const dupUser = await prisma.user.findUnique({
          where: {
            tenantId_username: {
              tenantId,
              username: cleanUsername,
            },
          },
        });
        if (dupUser && dupUser.id !== userId) {
          throw new Error(`El nombre de usuario "@${cleanUsername}" ya está en uso en este negocio`);
        }
        updateData.username = cleanUsername;
      }
    }

    if (dto.roleId !== undefined) {
      updateData.roleId = dto.roleId || null;
    }

    if (typeof dto.isActive === "boolean") {
      updateData.isActive = dto.isActive;
    }

    if (dto.password && dto.password.trim()) {
      if (dto.password.trim().length < 6) {
        throw new Error("La nueva contraseña debe tener al menos 6 caracteres");
      }
      updateData.passwordHash = await bcrypt.hash(dto.password.trim(), 10);
      updateData.mustChangePassword = true;
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      include: {
        role: { select: { id: true, name: true } },
        directPermissions: {
          include: { permission: { select: { id: true, tag: true } } },
        },
      },
    });

    return {
      id: updated.id,
      tenantId: updated.tenantId,
      username: updated.username,
      email: updated.email,
      name: updated.name,
      roleId: updated.roleId,
      roleName: updated.role?.name || "Sin Rol",
      isActive: updated.isActive,
      isTenantOwner: updated.isTenantOwner,
      mustChangePassword: updated.mustChangePassword,
      createdAt: updated.createdAt,
      role: updated.role,
      directPermissionIds: updated.directPermissions.map((dp) => dp.permissionId),
      directPermissionTags: updated.directPermissions.map((dp) => dp.permission.tag),
    };
  }

  static async updateUserStatus(tenantId: string, userId: string, isActive: boolean) {
    return this.updateTenantUser(tenantId, userId, { isActive });
  }

  static async deleteTenantUser(tenantId: string, userId: string, currentUserId: string) {
    if (userId === currentUserId) {
      throw new Error("No puedes eliminar tu propio usuario en sesión");
    }

    const user = await prisma.user.findFirst({
      where: { id: userId, tenantId },
    });
    if (!user) {
      throw new Error("Usuario no encontrado en este negocio");
    }
    if (user.isTenantOwner) {
      throw new Error("No se puede eliminar al usuario dueño principal del negocio");
    }

    await prisma.user.delete({
      where: { id: userId },
    });

    return { id: userId };
  }

  static async getUserDirectPermissions(tenantId: string, userId: string) {
    const user = await prisma.user.findFirst({
      where: { id: userId, tenantId },
      include: {
        directPermissions: {
          include: {
            permission: true,
          },
        },
      },
    });

    if (!user) {
      throw new Error("Usuario no encontrado");
    }

    return {
      permissionIds: user.directPermissions.map((dp) => dp.permissionId),
      permissionTags: user.directPermissions.map((dp) => dp.permission.tag),
    };
  }

  static async setUserDirectPermissions(
    tenantId: string,
    userId: string,
    permissionIds: string[],
    currentUserId: string,
    isCurrentTenantOwner: boolean
  ) {
    if (userId === currentUserId && !isCurrentTenantOwner) {
      throw new Error("Por seguridad, no puedes modificar tus propios permisos directos");
    }

    const user = await prisma.user.findFirst({
      where: { id: userId, tenantId },
    });

    if (!user) {
      throw new Error("Usuario no encontrado en este negocio");
    }

    const validPerms = await prisma.permission.findMany({
      where: {
        OR: [{ id: { in: permissionIds } }, { tag: { in: permissionIds } }],
      },
      select: { id: true, tag: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.userDirectPermission.deleteMany({
        where: { userId },
      });

      if (validPerms.length > 0) {
        await tx.userDirectPermission.createMany({
          data: validPerms.map((p) => ({
            userId,
            permissionId: p.id,
          })),
        });
      }
    });

    return {
      permissionIds: validPerms.map((p) => p.id),
      permissionTags: validPerms.map((p) => p.tag),
    };
  }
}
