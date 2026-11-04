import { prisma } from "../database/prisma-client";

export class RoleRepository {
  static async listAllPermissions() {
    return await prisma.permission.findMany({
      orderBy: [{ module: "asc" }, { tag: "asc" }],
    });
  }

  static async findPermissionsByIdsOrTags(keys: string[]) {
    return await prisma.permission.findMany({
      where: {
        OR: [{ id: { in: keys } }, { tag: { in: keys } }],
      },
      select: { id: true, tag: true },
    });
  }

  static async findDefaultRoleForTenant(tenantId: string) {
    return await prisma.role.findFirst({
      where: { tenantId },
      orderBy: { isSystemRole: "asc" },
    });
  }

  static async findByTenant(tenantId: string) {
    return await prisma.role.findMany({
      where: { tenantId },
      orderBy: [{ isSystemRole: "desc" }, { createdAt: "asc" }],
      include: {
        permissions: {
          include: { permission: true },
        },
        _count: {
          select: { users: true },
        },
      },
    });
  }

  static async findByIdAndTenant(roleId: string, tenantId: string) {
    return await prisma.role.findFirst({
      where: { id: roleId, tenantId },
      include: {
        permissions: {
          include: { permission: true },
        },
        _count: {
          select: { users: true },
        },
      },
    });
  }
}

