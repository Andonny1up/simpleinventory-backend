import bcrypt from "bcryptjs";
import { UserRepository } from "../infrastructure/repositories/user.repository";
import { RoleRepository } from "../infrastructure/repositories/role.repository";
import { assertSafeUserUpdate } from "../domain/security-rules";
import { AuditService } from "./audit-service";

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
    const users = await UserRepository.findByTenant(tenantId);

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

  static async createTenantUser(
    dto: CreateTenantUserDTO,
    actor?: { userId?: string; username?: string }
  ) {
    const cleanEmail = dto.email.toLowerCase().trim();
    const baseUsername = (dto.username || cleanEmail.split("@")[0] || "usuario")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9._-]/g, "");

    const existingEmail = await UserRepository.findByEmailGlobal(cleanEmail);
    if (existingEmail) {
      throw new Error(`El correo electrónico "${cleanEmail}" ya está registrado`);
    }

    let finalUsername = baseUsername || "usuario";
    const existingUsername = await UserRepository.findByUsernameInTenant(
      dto.tenantId,
      finalUsername
    );
    if (existingUsername) {
      finalUsername = `${finalUsername}_${Math.floor(100 + Math.random() * 900)}`;
    }

    let targetRoleId = dto.roleId || null;
    if (!targetRoleId) {
      const defaultRole = await RoleRepository.findDefaultRoleForTenant(dto.tenantId);
      targetRoleId = defaultRole?.id || null;
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    const created = await UserRepository.create({
      tenantId: dto.tenantId,
      name: dto.name.trim(),
      email: cleanEmail,
      username: finalUsername,
      passwordHash,
      roleId: targetRoleId,
      isActive: dto.isActive !== undefined ? dto.isActive : true,
      isTenantOwner: false,
      mustChangePassword: true,
    });

    await AuditService.log({
      tenantId: dto.tenantId,
      userId: actor?.userId,
      username: actor?.username || "sistema",
      action: "CREATE_USER",
      entity: "user",
      entityId: created.id,
      details: `Creación del usuario "${created.name}" (@${created.username})`,
      newValues: {
        name: created.name,
        username: created.username,
        email: created.email,
        roleId: created.roleId,
        isActive: created.isActive,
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
    currentUserId?: string,
    actor?: { userId?: string; username?: string }
  ) {
    const user = await UserRepository.findByIdAndTenant(userId, tenantId);
    if (!user) {
      throw new Error("Usuario no encontrado en este negocio");
    }

    assertSafeUserUpdate({
      targetUserId: userId,
      currentUserId,
      isTargetTenantOwner: user.isTenantOwner,
      requestedIsActive: dto.isActive,
      requestedPassword: dto.password,
    });

    const updateData: Record<string, any> = {};

    if (dto.name !== undefined && dto.name.trim()) {
      updateData.name = dto.name.trim();
    }

    if (dto.email !== undefined && dto.email.trim()) {
      const cleanEmail = dto.email.toLowerCase().trim();
      if (cleanEmail !== user.email) {
        const dupEmail = await UserRepository.findByEmailGlobal(cleanEmail, userId);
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
        const dupUser = await UserRepository.findByUsernameInTenant(tenantId, cleanUsername);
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
      updateData.passwordHash = await bcrypt.hash(dto.password.trim(), 10);
      updateData.mustChangePassword = true;
    }

    const updated = await UserRepository.update(userId, updateData);

    await AuditService.log({
      tenantId,
      userId: actor?.userId || currentUserId,
      username: actor?.username || "sistema",
      action: "UPDATE_USER",
      entity: "user",
      entityId: userId,
      details: `Actualización de usuario "${updated.name}" (@${updated.username})`,
      oldValues: {
        name: user.name,
        username: user.username,
        email: user.email,
        roleId: user.roleId,
        isActive: user.isActive,
      },
      newValues: {
        name: updated.name,
        username: updated.username,
        email: updated.email,
        roleId: updated.roleId,
        isActive: updated.isActive,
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

  static async updateUserStatus(
    tenantId: string,
    userId: string,
    isActive: boolean,
    currentUserId?: string,
    actor?: { userId?: string; username?: string }
  ) {
    return this.updateTenantUser(tenantId, userId, { isActive }, currentUserId, actor);
  }

  static async deleteTenantUser(
    tenantId: string,
    userId: string,
    currentUserId: string,
    actor?: { userId?: string; username?: string }
  ) {
    if (userId === currentUserId) {
      throw new Error("No puedes eliminar tu propio usuario en sesión");
    }

    const user = await UserRepository.findByIdAndTenant(userId, tenantId);
    if (!user) {
      throw new Error("Usuario no encontrado en este negocio");
    }
    if (user.isTenantOwner) {
      throw new Error("No se puede eliminar al usuario dueño principal del negocio");
    }

    await UserRepository.delete(userId);

    await AuditService.log({
      tenantId,
      userId: actor?.userId || currentUserId,
      username: actor?.username || "sistema",
      action: "DELETE_USER",
      entity: "user",
      entityId: userId,
      details: `Eliminación del usuario "${user.name}" (@${user.username})`,
      oldValues: {
        name: user.name,
        username: user.username,
        email: user.email,
        roleId: user.roleId,
      },
      newValues: null,
    });

    return { id: userId };
  }

  static async getUserDirectPermissions(tenantId: string, userId: string) {
    const user = await UserRepository.findByIdAndTenant(userId, tenantId);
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

    const user = await UserRepository.findByIdAndTenant(userId, tenantId);
    if (!user) {
      throw new Error("Usuario no encontrado en este negocio");
    }

    const validPerms = await RoleRepository.findPermissionsByIdsOrTags(permissionIds);
    await UserRepository.replaceDirectPermissions(
      userId,
      validPerms.map((p) => p.id)
    );

    return {
      permissionIds: validPerms.map((p) => p.id),
      permissionTags: validPerms.map((p) => p.tag),
    };
  }
}
