import { prisma } from "../infrastructure/database/prisma-client";

export interface CreateRoleDTO {
  name: string;
  description?: string;
  permissionTags: string[];
}

export interface UpdateRoleDTO {
  name?: string;
  description?: string;
  permissionTags?: string[];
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
      orderBy: { createdAt: "asc" },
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
      permissions: r.permissions.map((rp) => rp.permission.tag),
      createdAt: r.createdAt,
    }));
  }

  /**
   * Crear rol personalizado para el tenant
   */
  static async createRole(tenantId: string, dto: CreateRoleDTO) {
    const permissions = await prisma.permission.findMany({
      where: { tag: { in: dto.permissionTags } },
      select: { id: true },
    });

    return await prisma.role.create({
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
      // 1. Si se envían permisos, reemplazar relaciones
      if (dto.permissionTags !== undefined) {
        await tx.rolePermission.deleteMany({
          where: { roleId },
        });

        const perms = await tx.permission.findMany({
          where: { tag: { in: dto.permissionTags } },
          select: { id: true },
        });

        await tx.rolePermission.createMany({
          data: perms.map((p) => ({ roleId, permissionId: p.id })),
        });
      }

      // 2. Actualizar datos básicos (si no es rol de sistema maestro)
      const updateData: any = {};
      if (dto.name !== undefined && !role.isSystemRole) {
        updateData.name = dto.name.trim();
      }
      if (dto.description !== undefined) {
        updateData.description = dto.description.trim() || null;
      }

      return await tx.role.update({
        where: { id: roleId },
        data: updateData,
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      });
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

    if (role.isSystemRole) {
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
