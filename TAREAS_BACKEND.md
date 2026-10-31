# 📋 Plan de Tareas: Backend API (simpleinventory-backend)

> **Tecnología**: Node.js + Express 5 + Prisma 7 + MySQL + JWT + TypeScript  
> **Directorio**: `/home/andoni/Laboratorio/simpleinventory-backend`

---

## 🎯 Objetivo
Construir y pulir el núcleo central del sistema SaaS multi-tenant. Es la **fuente de verdad** para los datos de la base de datos MySQL, la seguridad, las reglas de negocio (costo promedio ponderado, multi-empaques, consumo en cocina) y los endpoints que consumen la WebApp y la Desktop App.

---

## 📌 Checklist de Tareas

### Fase 1: Arquitectura Multi-Tenant & Super Admin
- [x] **1.1. Gestión de Platform Admins (Super Admin SaaS)**
  - Script o seed para crear el primer SuperAdmin de la plataforma (`platform_admins`).
  - Endpoint `POST /api/platform/auth/login` con JWT específico para administración de la plataforma.
- [x] **1.2. Onboarding Atómico de Tenant**
  - Endpoint `POST /api/platform/tenants`:
    - Crea el `Tenant`.
    - Crea el primer `User` (dueño) asignado al tenant.
    - Crea el rol `Administrador` con los permisos maestros.
    - Crea el rol operativo `Compras y Cocina`.
    - Crea la categoría por defecto `General`.
    - Todo en una sola transacción Prisma (`$transaction`).

### Fase 2: Autenticación & Control de Acceso
- [x] **2.1. Login de Usuarios de Negocio**
  - Endpoint `POST /api/auth/login` (recibe username + password + tenantSlug).
  - Retorna token JWT con payload `{ userId, tenantId, role, permissions }`.
  - Endpoint `GET /api/auth/me` para recuperar sesión y permisos activos.
- [x] **2.2. Middlewares de Seguridad**
  - `requireTenantAuth`: Valida el JWT y asegura que todas las consultas lleven el `tenantId` correspondiente (aislamiento estricto de datos).
  - `requirePermission(perm)`: Valida permisos según el catálogo maestro de SimpleInventory.

### Fase 3: Módulo de Proveedores ("Proveedor Primero")
- [x] **3.1. CRUD de Proveedores**
  - `GET /api/suppliers`: Lista de proveedores del tenant con soporte de búsqueda y filtro por día de visita/re-stock.
  - `GET /api/suppliers/:id`: Detalle completo con productos asociados.
  - `POST /api/suppliers`: Registro de proveedor (contacto, condiciones, días de visita).
  - `PUT /api/suppliers/:id`: Edición de proveedor.
  - `DELETE /api/suppliers/:id`: Soft delete (`is_active = 0`).
- [x] **3.2. Proveedor Principal vs Secundarios**
  - Modelo `ProductSupplier` con flag `isPrimary`.
  - Endpoint `PUT /api/products/:id/primary-supplier`: Cambia el proveedor principal sin mutar el historial de movimientos pasados.
  - Endpoint `POST /api/products/:id/suppliers`: Asocia proveedores secundarios con empaques y costos propios.
  - Endpoint `DELETE /api/products/:id/suppliers/:supplierId`: Desvincula proveedor secundario.

### Fase 4: Módulo de Productos e Inventario
- [x] **4.1. Creación Atómica con Compra Inicial**
  - Endpoint `POST /api/products/quick-with-purchase` (alias `with-initial-purchase`):
    - Permite crear el producto y en la misma operación registrar su primera compra al proveedor seleccionado.
    - Lo vincula automáticamente como `isPrimary: true`.
- [x] **4.2. Soporte de Multi-Empaques y Presentaciones**
  - Compra por caja/paquete sin exigir que el usuario calcule el precio de la unidad suelta.
  - Si compra 24 cajas de 10 unidades por $2,000 c/u, guarda 240 unidades a costo total de $48,000 ($200 c/u).
- [x] **4.3. Precio de Venta sugerido por defecto**
  - Por defecto `sellingPrice = costPrice` con opción `salePriceFollowsCost: true`.

### Fase 5: Kardex, Movimientos y Consumo Interno
- [x] **5.1. Costo Promedio Ponderado**
  - En cada compra: `nuevoCosto = (stockActual * costoActual + unidadesCompradas * costoCompra) / nuevoStock`.
- [x] **5.2. Endpoint de Consumo Interno (Cocina/Restaurante)**
  - `POST /api/movements/consumption`:
    - Descuenta del stock de insumos.
    - Valora el consumo al costo promedio ponderado actual.
    - Registra ganancia bruta contable en `$0.00` (no es una venta al público).
    - Queda clasificado como `CONSUMO` para no distorsionar las métricas de ventas.
- [x] **5.3. Libro de Movimientos**
  - `GET /api/movements/kardex`: Filtros por producto, tipo de movimiento (`COMPRA`, `VENTA`, `CONSUMO`, `AJUSTE`) y rango de fechas.

### Fase 6: Módulo de Notas Rápidas y Comparador en Campo (Móvil)
- [x] **6.1. Aislamiento Total del Inventario**
  - Modelos dedicados `PriceScoutPlace` y `PriceScoutNote` independientes de `suppliers` y `products`.
  - Permite tomas rápidas desde el celular sin contaminar el catálogo formal del negocio.
- [x] **6.2. Endpoints de Captura y Comparativa**
  - `GET /api/scout/places`: Listar lugares relevados.
  - `POST /api/scout/places`: Registrar lugar rápido ("La tienda tanto").
  - `POST /api/scout/notes`: Registro rápido de precio (soporta cantidades fraccionarias como 0.5 kg, presentación y observaciones).
  - `GET /api/scout/compare`: Tabla comparativa por producto ordenada por precio unitario normalizado (`normalizedUnitPrice ASC`).

### Fase 7: Despliegue en Producción (Hostinger)
- [x] **7.1. Configuración de LiteSpeed (`lsnode`)**
  - Puente `index.js` verificado y apuntando a `dist/presentation/http/server.js`.
  - Soporte de puertos TCP y sockets Unix dinámicos de Hostinger en `server.ts`.
  - Plantilla de variables de entorno lista en `.env.production.example`.
  - Guía completa de despliegue paso a paso en `docs/DEPLOYMENT_HOSTINGER.md`.
  - Scripts automatizados de sembrado (`npm run seed`) y verificación (`npm run test:flow`).

