# 🏛️ Arquitectura del Sistema: SimpleInventory Backend v2.0

> **Tecnología**: Node.js + Express 5 + Prisma 7 + MySQL + TypeScript + JWT + Zod  
> **Propósito**: Backend central (Core API) multi-tenant de alto rendimiento que sirve como fuente de verdad única para **SimpleInventory Desktop** (con sincronización en la nube) y **SimpleInventory Web App**.

---

## 1. Principios de Diseño y Clean Architecture

El sistema adopta una arquitectura en capas desacopladas (**Layered Clean Architecture**) para garantizar escalabilidad, facilidad de prueba, mantenibilidad y legibilidad tanto para ingenieros humanos como para agentes de Inteligencia Artificial:

```
src/
├── domain/                  # Entidades, Enums, Catálogo de Permisos y Tipos Puros
│   └── permissions.ts
├── services/                # Capa de Aplicación / Casos de Uso (Reglas de Negocio)
│   ├── auth-service.ts
│   ├── tenant-service.ts
│   ├── inventory-service.ts
│   └── scout-service.ts
├── infrastructure/          # Detalles técnicos externos (DB, Configuración, Drivers)
│   ├── config/env.ts
│   └── database/prisma-client.ts
└── presentation/            # Capa de Entrada / HTTP API
    └── http/
        ├── middlewares/     # Auth, Permisos, Errores, Tenant Isolation
        ├── controllers/     # Controladores HTTP desacoplados
        ├── routes/          # Definición declarativa de endpoints REST
        ├── app.ts           # Configuración de Express, CORS, Helmet
        └── server.ts        # Entrypoint del servidor
```

### Principios Fundamentales

1. **Aislamiento Multi-Tenant Estricto**:
   - Cada consulta a nivel de negocio (`products`, `suppliers`, `movements`, etc.) debe estar filtrada obligatoriamente por el `tenantId` obtenido del token JWT verificado en el middleware `requireTenantAuth`.
   - Ningún tenant puede ver o modificar datos de otro tenant bajo ninguna circunstancia.
2. **Separación de Responsabilidades**:
   - Los **Controllers** solo reciben la petición HTTP, validan la entrada y envían la respuesta formateada. No contienen lógica de negocio compleja ni transacciones SQL directas.
   - Los **Services** contienen la lógica de negocio pura, cálculo de fórmulas contables (Costo Promedio Ponderado, conversiones de empaque) y ejecutan transacciones atómicas (`prisma.$transaction`).
3. **Inmutabilidad y Trazabilidad Histórica**:
   - Los movimientos de inventario (`InventoryMovement`) son inmutables. Nunca se actualizan ni se eliminan; representan el libro contable de hechos históricos (Kardex).
   - Se guardan "instantáneas" (snapshots) de nombres y costos al momento del movimiento para que futuros cambios de proveedores o productos no alteren la auditoría contable.
4. **Respuestas HTTP Estandarizadas**:
   - **Éxito**: `{ "success": true, "data": ... }`
   - **Error**: `{ "success": false, "error": { "message": "Descripción clara del error" } }`

---

## 2. Seguridad, Autenticación y RBAC

### Niveles de Autenticación

El sistema implementa dos alcances (`scopes`) de autenticación independientes:

| Ámbito | Tabla de Autenticación | Middleware | Propósito |
| :--- | :--- | :--- | :--- |
| **Plataforma SaaS** | `platform_admins` | `requirePlatformAuth` | SuperAdmin global para crear tenants, gestionar suscripciones y supervisar la plataforma. |
| **Tenant (Negocio)** | `users` | `requireTenantAuth` | Usuarios del restaurante o comercio (dueño, compras, cocineros, encargados de almacén). |

### Control de Acceso Basado en Permisos (RBAC)

Los permisos se organizan modularmente siguiendo el estándar del sistema de escritorio:
- `nav_<modulo>`: Permiso para visualizar el módulo en el menú lateral.
- `read_<modulo>`: Permiso de lectura y consulta.
- `create_<modulo>`: Permiso para dar de alta nuevos registros.
- `edit_<modulo>`: Permiso para modificar registros existentes.
- `delete_<modulo>`: Permiso para dar de baja o eliminar registros.
- `adjust_stock_inventory`: Permiso especial para registrar consumos de cocina, mermas y ajustes manuales en el Kardex.

Los permisos se evalúan mediante el middleware `requirePermission("tag_del_permiso")`.

---

## 3. Integración con Clientes

### SimpleInventory Web App (Móvil y Escritorio)
- Consume la API vía HTTPS y JWT `Bearer Token`.
- Diseñada con foco prioritario en:
  1. **Toma rápida de compras**: Pantalla de alta de compras con cálculo de cajas y paquetes.
  2. **Consumo de cocina**: Registro rápido de insumos gastados en el turno.
  3. **Módulo de Notas Rápidas / Relevamiento en Campo**: Módulo móvil optimizado para anotar precios de la calle y compararlos al instante.

### SimpleInventory Desktop
- Consume la misma API REST como backend central o sincronizador en la nube.
- Comparte el mismo catálogo maestro de permisos, formato de códigos de sistema (`POL-0001`) y reglas contables de Costo Promedio Ponderado.
