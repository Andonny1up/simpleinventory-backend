import bcrypt from "bcryptjs";
import { prisma } from "./prisma-client";
import { DEFAULT_PERMISSIONS } from "../../domain/permissions";

export async function autoSeedSystem(): Promise<void> {
  try {
    // 1. Garantizar catálogo de permisos global y detectar permisos recién introducidos
    const existingPerms = await prisma.permission.findMany({
      select: { tag: true },
    });
    const existingTags = new Set(existingPerms.map((p) => p.tag));
    const newlyCreatedPermissionIds: string[] = [];

    for (const p of DEFAULT_PERMISSIONS) {
      const upserted = await prisma.permission.upsert({
        where: { tag: p.tag },
        update: { name: p.name, module: p.module, description: p.description },
        create: { tag: p.tag, name: p.name, module: p.module, description: p.description },
      });
      if (!existingTags.has(p.tag)) {
        newlyCreatedPermissionIds.push(upserted.id);
      }
    }

    // Sincronizar SOLO permisos recién agregados al rol de sistema Administrador de cada tenant
    // (sin volver a marcar permisos que el dueño haya desmarcado manualmente en reinicios posteriores)
    if (newlyCreatedPermissionIds.length > 0) {
      const adminRoles = await prisma.role.findMany({
        where: {
          OR: [{ isSystemRole: true }, { name: "Administrador" }],
        },
        select: { id: true },
      });

      if (adminRoles.length > 0) {
        const links = adminRoles.flatMap((role) =>
          newlyCreatedPermissionIds.map((permissionId) => ({
            roleId: role.id,
            permissionId,
          }))
        );
        await prisma.rolePermission.createMany({
          data: links,
          skipDuplicates: true,
        });
        console.log(
          `🌱 [AutoSeed] ${newlyCreatedPermissionIds.length} permiso(s) nuevo(s) asignado(s) automáticamente a ${adminRoles.length} rol(es) Administrador.`
        );
      }
    }

    // 2. Garantizar SuperAdmin de Plataforma (con las credenciales del .env)
    const superAdminEmail = (
      process.env.PLATFORM_ADMIN_EMAIL || "superadmin@simpleinventory.com"
    )
      .toLowerCase()
      .trim();
    const superAdminPassword = process.env.PLATFORM_ADMIN_PASSWORD || "SuperAdmin123*!";

    const existingAdmin = await prisma.platformAdmin.findUnique({
      where: { email: superAdminEmail },
    });

    const passwordHash = await bcrypt.hash(superAdminPassword, 10);

    if (!existingAdmin) {
      await prisma.platformAdmin.create({
        data: {
          email: superAdminEmail,
          passwordHash,
          isActive: true,
        },
      });
      console.log(`🌱 [AutoSeed] SuperAdmin de Plataforma creado exitosamente: ${superAdminEmail}`);
    } else {
      await prisma.platformAdmin.update({
        where: { email: superAdminEmail },
        data: { passwordHash, isActive: true },
      });
      console.log(
        `🌱 [AutoSeed] SuperAdmin de Plataforma actualizado con credenciales del .env: ${superAdminEmail}`
      );
    }

    console.log(
      `🌱 [AutoSeed] Catálogo de permisos (${DEFAULT_PERMISSIONS.length}) y SuperAdmin sincronizados.`
    );
  } catch (err: any) {
    console.error("⚠️ [AutoSeed] Advertencia durante la sincronización inicial:", err?.message || err);
  }
}
