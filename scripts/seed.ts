import { prisma } from "../src/infrastructure/database/prisma-client";
import { DEFAULT_PERMISSIONS } from "../src/domain/permissions";
import bcrypt from "bcryptjs";

async function main() {
  console.log("🌱 Iniciando sembrado de base de datos...");

  // 1. Sembrar catálogo de permisos global
  console.log("🔒 Sembrando catálogo maestro de permisos...");
  for (const p of DEFAULT_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { tag: p.tag },
      update: { name: p.name, module: p.module, description: p.description },
      create: { tag: p.tag, name: p.name, module: p.module, description: p.description },
    });
  }
  console.log(`✅ ${DEFAULT_PERMISSIONS.length} permisos garantizados.`);

  // 2. Sembrar SuperAdmin de Plataforma
  const superAdminEmail = process.env.PLATFORM_ADMIN_EMAIL || "superadmin@inventory.codigosimple.dev";
  const superAdminPassword = process.env.PLATFORM_ADMIN_PASSWORD || "SuperAdmin123*!";

  const existingAdmin = await prisma.platformAdmin.findUnique({
    where: { email: superAdminEmail },
  });

  if (!existingAdmin) {
    const passwordHash = await bcrypt.hash(superAdminPassword, 10);
    const admin = await prisma.platformAdmin.create({
      data: {
        email: superAdminEmail,
        passwordHash,
        isActive: true,
      },
    });
    console.log(`✅ SuperAdmin de Plataforma creado: ${admin.email}`);
  } else {
    console.log(`ℹ️ SuperAdmin de Plataforma ya existe: ${existingAdmin.email}`);
  }

  console.log("🎉 Sembrado completado exitosamente.");
}

main()
  .catch((err) => {
    console.error("❌ Error en el sembrado:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
