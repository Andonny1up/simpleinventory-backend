import { prisma } from "../infrastructure/database/prisma-client";

export interface CreateRoleDTO {
  name: string;
  description?: string;
  permissionTags?: string[];
  permissionIds?: string[];
}

export interface UpdateRoleDTO {
  name?: string;
  description?: string;
  permissionTags?: string[];
  permissionIds?: string[];
}

export class RoleService {
  /**
   * Obtener catálogo maestro de permisos disponibles
   */
  static async listPermissions() {
    return await prisma.permission.findMany({
      orderBy: [{ module: "asc" }, { tag: "asc" }],
    });
  }

  /**
   * Listar roles del tenant con sus permisos asignados
   */
  static async listRoles(tenantId: string) {
    const roles = await prisma.role.findMany({
      where: { tenantId },
      orderBy: [{ isSystemRole: "desc" }, { createdAt: "asc" }],
      include: {
        permissions: {
          include: {
            permission: true,
          },
        },
        _count: {
          select: { users: true },
        },
      },
    });

    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      isSystemRole: r.isSystemRole,
      usersCount: r._count.users,
      permissionCount: r.permissions.length,
      permissions: r.permissions.map((rp) => rp.permission.tag),
      permissionIds: r.permissions.map((rp) => rp.permissionId),
      createdAt: r.createdAt,
    }));
  }

  /**
   * Obtener un rol con sus permisos
   */
  static async getRoleWithPermissions(tenantId: string, roleId: string) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, tenantId },
      include: {
        permissions: {
          include: { permission: true },
        },
      },
    });
    if (!role) return null;
    return {
      id: role.id,
      name: role.name,
      description: role.description,
      isSystemRole: role.isSystemRole,
      permissionCount: role.permissions.length,
      permissionIds: role.permissions.map((rp) => rp.permissionId),
      permissions: role.permissions.map((rp) => rp.permission.tag),
    };
  }

  /**
   * Crear rol personalizado para el tenant
   */
  static async createRole(tenantId: string, dto: CreateRoleDTO) {
    const keys = dto.permissionIds || dto.permissionTags || [];
    const permissions = await prisma.permission.findMany({
      where: {
        OR: [{ id: { in: keys } }, { tag: { in: keys } }],
      },
      select: { id: true },
    });

    const created = await prisma.role.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        isSystemRole: false,
        permissions: {
          create: permissions.map((p) => ({ permissionId: p.id })),
        },
      },
      include: {
        permissions: {
          include: { permission: true },
        },
      },
    });

    return {
      id: created.id,
      name: created.name,
      description: created.description,
      isSystemRole: created.isSystemRole,
      permissionCount: created.permissions.length,
      permissions: created.permissions.map((rp) => rp.permission.tag),
      permissionIds: created.permissions.map((rp) => rp.permissionId),
    };
  }

  /**
   * Actualizar rol y sus permisos
   */
  static async updateRole(tenantId: string, roleId: string, dto: UpdateRoleDTO) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, tenantId },
    });
    if (!role) {
      throw new Error("Rol no encontrado");
    }

    return await prisma.$transaction(async (tx) => {
      const keys = dto.permissionIds !== undefined ? dto.permissionIds : dto.permissionTags;
      if (keys !== undefined) {
        await tx.rolePermission.deleteMany({
          where: { roleId },
        });

        const perms = await tx.permission.findMany({
          where: {
            OR: [{ id: { in: keys } }, { tag: { in: keys } }],
          },
          select: { id: true },
        });

        if (perms.length > 0) {
          await tx.rolePermission.createMany({
            data: perms.map((p) => ({ roleId, permissionId: p.id })),
          });
        }
      }

      const updateData: any = {};
      if (dto.name !== undefined && !role.isSystemRole) {
        updateData.name = dto.name.trim();
      }
      if (dto.description !== undefined) {
        updateData.description = dto.description.trim() || null;
      }

      const updated = await tx.role.update({
        where: { id: roleId },
        data: updateData,
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      });

      return {
        id: updated.id,
        name: updated.name,
        description: updated.description,
        isSystemRole: updated.isSystemRole,
        permissionCount: updated.permissions.length,
        permissions: updated.permissions.map((rp) => rp.permission.tag),
        permissionIds: updated.permissions.map((rp) => rp.permissionId),
      };
    });
  }

  /**
   * Eliminar rol personalizado (los roles de sistema no pueden eliminarse)
   */
  static async deleteRole(tenantId: string, roleId: string) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, tenantId },
      include: {
        _count: { select: { users: true } },
      },
    });
    if (!role) {
      throw new Error("Rol no encontrado");
    }

    if (role.isSystemRole || role.name.toLowerCase() === "administrador") {
      throw new Error("No puedes eliminar un rol predeterminado del sistema");
    }

    if (role._count.users > 0) {
      throw new Error(
        `No puedes eliminar este rol porque tiene ${role._count.users} usuario(s) asignado(s)`
      );
    }

    return await prisma.role.delete({
      where: { id: roleId },
    });
  }
}
