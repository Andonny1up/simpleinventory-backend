# 📡 Especificación de la API: SimpleInventory Backend v2.0

> **URL Base Local**: `http://localhost:3000/api`  
> **Headers Globales**:
> * `Content-Type: application/json`
> * `Authorization: Bearer <JWT_TOKEN>` (para todos los endpoints protegidos)

---

## 1. Autenticación & Plataforma

### `POST /api/platform/auth/login`
Inicia sesión como SuperAdmin global de la plataforma SaaS.
* **Body**:
  ```json
  {
    "email": "superadmin@simpleinventory.com",
    "password": "TuClaveSegura123"
  }
  ```
* **Respuesta 200**:
  ```json
  {
    "success": true,
    "data": {
      "token": "eyJhbGciOi...",
      "admin": { "id": "uuid", "email": "superadmin@simpleinventory.com" }
    }
  }
  ```

### `POST /api/platform/tenants`
Crea un nuevo local/restaurante (`Tenant`), rol Administrador, categoría "General" y usuario dueño en una sola transacción atómica.
* **Headers**: `Authorization: Bearer <SUPERADMIN_TOKEN>`
* **Body**:
  ```json
  {
    "name": "Restaurante Los Arcos",
    "slug": "los-arcos",
    "businessProfile": "RESTAURANT",
    "phone": "+58 412 1234567",
    "address": "Av. Principal #45",
    "ownerName": "Carlos Mendoza",
    "ownerUsername": "carlos_arcos",
    "ownerPassword": "Password123!"
  }
  ```

### `POST /api/auth/login`
Inicia sesión para usuarios de negocio (dueño, compras, cocinero).
* **Body**:
  ```json
  {
    "tenantSlug": "los-arcos",
    "username": "carlos_arcos",
    "password": "Password123!"
  }
  ```
* **Respuesta 200**:
  ```json
  {
    "success": true,
    "data": {
      "token": "eyJhbGciOi...",
      "user": {
        "id": "uuid",
        "username": "carlos_arcos",
        "name": "Carlos Mendoza",
        "roleName": "Administrador",
        "permissions": ["nav_inventory", "read_inventory", "create_inventory", "..."]
      },
      "tenant": {
        "id": "uuid",
        "slug": "los-arcos",
        "name": "Restaurante Los Arcos",
        "businessProfile": "RESTAURANT"
      }
    }
  }
  ```

### `GET /api/auth/me`
Obtiene los datos del usuario autenticado y sus permisos vigentes.

---

## 2. Módulo de Proveedores

### `GET /api/suppliers`
Lista todos los proveedores activos del tenant.
* **Query Params**: `?search=avicola&status=ACTIVE`
* **Permiso**: `read_suppliers`

### `POST /api/suppliers`
Registra un nuevo proveedor oficial.
* **Permiso**: `create_suppliers`
* **Body**:
  ```json
  {
    "name": "Distribuidora Avícola San Juan",
    "contactName": "Juan Pérez",
    "phone": "+58 414 9876543",
    "email": "ventas@sanjuan.com",
    "address": "Zona Industrial Lote 12",
    "restockType": "monthly_day",
    "restockDay": 15,
    "notes": "Despacha los martes y viernes"
  }
  ```

### `GET /api/suppliers/:id`
Detalle de un proveedor con la lista de productos que le suministra.
* **Permiso**: `read_suppliers`

### `PUT /api/suppliers/:id`
Actualiza los datos de un proveedor.
* **Permiso**: `edit_suppliers`

### `DELETE /api/suppliers/:id`
Da de baja lógica (`isActive = false`) a un proveedor.
* **Permiso**: `delete_suppliers`

---

## 3. Módulo de Productos e Inventario

### `GET /api/products`
Lista de productos en inventario con stock, costo promedio, categoría y proveedores asociados.
* **Query Params**: `?search=pollo`
* **Permiso**: `read_inventory`

### `GET /api/products/:id`
Obtiene el detalle completo de un producto con sus empaques y todos sus proveedores vinculados.
* **Permiso**: `read_inventory`

### `POST /api/products/quick-with-purchase`
**El flujo estrella de alta rápida de compra**: Crea un producto nuevo, lo asocia a su proveedor principal, guarda la plantilla del empaque si aplica y genera la entrada inicial en Kardex.
* **Permiso**: `create_inventory`
* **Body (Compra por Cajas / Multi-empaque)**:
  ```json
  {
    "supplierId": "uuid-del-proveedor",
    "name": "Pollo Fresco Entero",
    "baseUnit": "unidad",
    "barcode": "7591234567890",
    "package": {
      "packageName": "Caja x 10",
      "unitsCount": 10,
      "packageCost": 2000.00,
      "packagesQty": 24
    },
    "notes": "Compra inicial de surtido de fin de semana"
  }
  ```
* **Respuesta 201**: Retorna el producto creado (`currentStock: 240`, `costPrice: 200.00`), la relación del proveedor principal y el movimiento de compra inicial.

### `PUT /api/products/:id`
Modifica datos descriptivos del producto (nombre, código de barras, stock mínimo de alerta, categoría).
* **Permiso**: `edit_inventory`

### `DELETE /api/products/:id`
Baja lógica (`isActive = false`) del producto.
* **Permiso**: `delete_inventory`

### `PUT /api/products/:id/primary-supplier`
Cambia el proveedor principal de un producto.
* **Permiso**: `edit_inventory`
* **Body**:
  ```json
  {
    "supplierId": "uuid-del-nuevo-proveedor-principal"
  }
  ```

### `POST /api/products/:id/suppliers`
Asocia un proveedor secundario con su empaque y costo de referencia propio.
* **Permiso**: `edit_inventory`
* **Body**:
  ```json
  {
    "supplierId": "uuid-del-proveedor-secundario",
    "lastUnitCost": 210.00,
    "packageDescription": "Saco x 20 unidades",
    "supplierProductCode": "PROV-POL-02"
  }
  ```

### `DELETE /api/products/:id/suppliers/:supplierId`
Desvincula a un proveedor secundario del producto.
* **Permiso**: `edit_inventory`

---

## 4. Movimientos de Inventario (Kardex)

### `GET /api/movements/kardex`
Consulta el historial de movimientos filtrable por producto, tipo y fechas.
* **Query Params**: `?productId=uuid&movementType=COMPRA&startDate=2026-10-01&endDate=2026-10-31`
* **Permiso**: `read_inventory`

### `POST /api/movements/purchase`
Registra una compra para un **producto ya existente** (calcula nuevo Costo Promedio Ponderado).
* **Permiso**: `create_inventory`
* **Body**:
  ```json
  {
    "productId": "uuid-del-producto",
    "supplierId": "uuid-del-proveedor",
    "package": {
      "packageName": "Caja x 10",
      "unitsCount": 10,
      "packageCost": 2200.00,
      "packagesQty": 10
    },
    "notes": "Reabastecimiento habitual"
  }
  ```

### `POST /api/movements/consumption`
Registra el **consumo interno de insumos en cocina/restaurante** (al Costo Promedio Ponderado actual, con utilidad $0.00).
* **Permiso**: `adjust_stock_inventory`
* **Body**:
  ```json
  {
    "productId": "uuid-del-producto",
    "quantity": 20,
    "notes": "Preparación de 20 platos ejecutivos del menú",
    "referenceId": "TURNO-MANANA-20261031"
  }
  ```

---

## 5. Módulo de Notas Rápidas y Comparador de Precios (Móvil)

> Este módulo es 100% independiente de las tablas de `suppliers` y `products`. Los lugares relevados pueden llamarse vía `/api/scout/suppliers` o `/api/scout/places`.

### `GET /api/scout/suppliers` (o `/api/scout/places`)
Lista los lugares/proveedores relevados en campo con el conteo de notas registradas.
* **Permiso**: `read_price_survey`

### `POST /api/scout/suppliers` (o `/api/scout/places`)
Crea rápidamente un lugar/proveedor visitado desde el celular.
* **Permiso**: `create_price_survey`
* **Body**:
  ```json
  {
    "name": "La Tienda Tanto",
    "address": "Mercado Municipal, Pasillo 3",
    "notes": "Atiende de 6am a 1pm"
  }
  ```

### `GET /api/scout/suppliers/:id` (o `/api/scout/places/:id`)
Detalle del proveedor/lugar y lista de notas de precios registradas allí.
* **Permiso**: `read_price_survey`

### `GET /api/scout/products`
Lista todos los productos previamente cotizados para autocompletado y sugerencia rápida en la Web App.
* **Permiso**: `read_price_survey`
* **Query Params**: `?search=pol`
* **Respuesta 200**:
  ```json
  {
    "success": true,
    "data": [
      {
        "productKey": "pollo",
        "productName": "Pollo",
        "suggestedPresentation": "kilogramo",
        "lastPrice": 99.00,
        "lastUnitPrice": 198.00,
        "quotesCount": 2
      }
    ]
  }
  ```

### `PUT /api/scout/suppliers/:id` (o `/api/scout/places/:id`)
Modifica los datos del lugar/proveedor.
* **Permiso**: `edit_price_survey`

### `DELETE /api/scout/places/:id`
Elimina el lugar y sus notas asociadas.
* **Permiso**: `delete_price_survey`

### `POST /api/scout/notes`
Registra una nota rápida de precio para un producto en un lugar determinado.
* **Permiso**: `create_price_survey`
* **Body**:
  ```json
  {
    "placeId": "uuid-del-lugar",
    "productName": "Pollo",
    "price": 99.00,
    "presentation": "kilogramo",
    "quantity": 0.5,
    "observations": "Pollo es más chico o caduca más rápido"
  }
  ```
* **Cálculo Automático**: El backend registra `normalizedUnitPrice = 99 / 0.5 = 198.00` y genera `productKey = "pollo"`.

### `PUT /api/scout/notes/:id`
Edita una nota de precio registrada previamente.
* **Permiso**: `edit_price_survey`

### `DELETE /api/scout/notes/:id`
Elimina una nota de precio.
* **Permiso**: `delete_price_survey`

### `GET /api/scout/compare`
**La tabla comparativa estrella**: Busca por producto (ej: `?product=pollo`) y compara todos los lugares donde se relevó.
* **Permiso**: `read_price_survey`
* **Query Params**: `?product=pollo`
* **Respuesta 200**:
  ```json
  {
    "success": true,
    "data": {
      "productKey": "pollo",
      "bestPrice": {
        "placeName": "Carnicería El Buen Corte",
        "normalizedUnitPrice": 180.00
      },
      "comparisons": [
        {
          "noteId": "uuid-1",
          "placeId": "uuid-lugar-1",
          "placeName": "Carnicería El Buen Corte",
          "productName": "Pollo",
          "presentation": "kilogramo",
          "quantity": 1.0,
          "price": 180.00,
          "normalizedUnitPrice": 180.00,
          "observations": "Fresco del día",
          "recordedAt": "2026-10-31T10:00:00.000Z"
        },
        {
          "noteId": "uuid-2",
          "placeId": "uuid-lugar-2",
          "placeName": "La Tienda Tanto",
          "productName": "Pollo",
          "presentation": "kilogramo",
          "quantity": 0.5,
          "price": 99.00,
          "normalizedUnitPrice": 198.00,
          "observations": "Pollo es más chico o caduca más rápido",
          "recordedAt": "2026-10-31T11:30:00.000Z"
        }
      ]
    }
  }
  ```

---

## 6. Módulo de Auditoría y Trazabilidad Antifraude

### `GET /api/audit-logs`
Consulta el historial cronológico de todas las operaciones sensibles ocurridas en el local (inicios de sesión, altas de productos, modificaciones de precios/nombres, bajas lógicas, compras y consumos).
* **Permiso**: `read_audit_logs`
* **Query Params**: `?action=UPDATE_PRODUCT&entity=product&limit=50&startDate=2026-10-01`
* **Respuesta 200**:
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "uuid-log",
        "action": "UPDATE_PRODUCT",
        "entity": "product",
        "entityId": "uuid-producto",
        "username": "carlos_arcos",
        "details": "Modificación de datos del producto 'Pollo Fresco Entero' (POL-0001)",
        "oldValues": {
          "name": "Pollo Fresco",
          "salePrice": 200.0,
          "barcode": null
        },
        "newValues": {
          "name": "Pollo Fresco Entero",
          "salePrice": 250.0,
          "barcode": "7591234567890"
        },
        "createdAt": "2026-10-31T15:20:00.000Z",
        "user": {
          "id": "uuid-usuario",
          "name": "Carlos Mendoza",
          "username": "carlos_arcos",
          "role": { "name": "Administrador" }
        }
      }
    ]
  }
  ```
