# 🚀 SimpleInventory 2.0 Backend (API Multi-Tenant)

Backend Node.js + Express + Prisma 7 + MySQL para la plataforma SaaS SimpleInventory.

---

## 🔑 1. Crear el Primer SuperAdmin (Plataforma Global)

Para registrar tu usuario administrador de plataforma directamente en MySQL:

### Paso A: Generar el Hash de la contraseña
En la terminal de este repositorio:
```bash
node -e "console.log(require('bcryptjs').hashSync('TuClaveSegura123', 10))"
```

### Paso B: Insertar en la tabla `platform_admins` en MySQL
Ejecuta la siguiente consulta SQL (reemplazando el hash generado y tu correo):
```sql
INSERT INTO platform_admins (id, email, password_hash, is_active, created_at, updated_at)
VALUES (UUID(), 'superadmin@simpleinventory.com', '$2b$10$el_hash_que_generaste_arriba', 1, NOW(), NOW());
```

---

## 🏢 2. Crear un Restaurante / Negocio (Tenant)

Una vez que tienes el SuperAdmin, puedes crear cualquier restaurante con su usuario dueño en una sola llamada a la API:

**Endpoint:** `POST /api/platform/tenants`  
**Headers:** `Authorization: Bearer <token_del_superadmin>`  
**Body:**
```json
{
  "name": "Restaurante Los Arcos",
  "slug": "los-arcos",
  "businessProfile": "RESTAURANT",
  "ownerName": "Carlos Mendoza",
  "ownerUsername": "carlos_arcos",
  "ownerPassword": "Password123!"
}
```
*Esto crea automáticamente en una sola transacción atómica:*
1. El registro del Tenant.
2. El rol "Administrador" del local con todos los permisos.
3. El rol "Compras y Cocina".
4. La categoría por defecto "General".
5. El usuario dueño con `isTenantOwner: true`.

---

## 🚀 3. Comandos de Desarrollo
```bash
npm run dev        # Ejecutar servidor en desarrollo (puerto 3000)
npm run build:app  # Compilar TypeScript a dist/
npm start          # Iniciar en producción (Hostinger LiteSpeed)
```
