import { prisma } from "../database/prisma-client";

export class UserRepository {
  static async findByTenant(tenantId: string) {
    return await prisma.user.findMany({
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
  }

  static async findByIdAndTenant(userId: string, tenantId: string) {
    return await prisma.user.findFirst({
      where: { id: userId, tenantId },
      include: {
        directPermissions: {
          include: { permission: true },
        },
      },
    });
  }

  static async findByEmailGlobal(email: string, excludeUserId?: string) {
    return await prisma.user.findFirst({
      where: {
        email,
        ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      },
    });
  }

  static async findByUsernameInTenant(tenantId: string, username: string) {
    return await prisma.user.findUnique({
      where: {
        tenantId_username: { tenantId, username },
      },
    });
  }

  static async create(data: {
    tenantId: string;
    name: string;
    email: string;
    username: string;
    passwordHash: string;
    roleId: string | null;
    isActive: boolean;
    isTenantOwner: boolean;
    mustChangePassword: boolean;
  }) {
    return await prisma.user.create({
      data,
      include: {
        role: { select: { id: true, name: true } },
      },
    });
  }

  static async update(userId: string, data: Record<string, any>) {
    return await prisma.user.update({
      where: { id: userId },
      data,
      include: {
        role: { select: { id: true, name: true } },
        directPermissions: {
          include: { permission: { select: { id: true, tag: true } } },
        },
      },
    });
  }

  static async delete(userId: string) {
    return await prisma.user.delete({
      where: { id: userId },
    });
  }

  static async replaceDirectPermissions(userId: string, permissionIds: string[]) {
    await prisma.$transaction(async (tx) => {
      await tx.userDirectPermission.deleteMany({
        where: { userId },
      });

      if (permissionIds.length > 0) {
        await tx.userDirectPermission.createMany({
          data: permissionIds.map((permissionId) => ({
            userId,
            permissionId,
          })),
        });
      }
    });
  }
}

