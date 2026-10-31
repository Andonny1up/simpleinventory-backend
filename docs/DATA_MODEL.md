# 🗄️ Modelo de Datos: SimpleInventory Backend

> **Motor de Base de Datos**: MySQL 8.x / MariaDB  
> **ORM**: Prisma 7 (`prisma/schema.prisma`)  
> **Estrategia Multi-Tenant**: Base de datos compartida con discriminador por columna `tenant_id` en cada tabla de negocio.

---

## 1. Diagrama de Entidad-Relación (ERD)

```mermaid
erDiagram
    PlatformAdmin {
        string id PK
        string email UK
        string passwordHash
        boolean isActive
    }

    Tenant ||--o{ User : "tiene"
    Tenant ||--o{ Role : "define"
    Tenant ||--o{ Category : "organiza"
    Tenant ||--o{ Product : "posee"
    Tenant ||--o{ Supplier : "registra"
    Tenant ||--o{ InventoryMovement : "contabiliza"
    Tenant ||--o{ PriceScoutPlace : "releva"
    Tenant ||--o{ PriceScoutNote : "compara"

    Role ||--o{ RolePermission : "asigna"
    Permission ||--o{ RolePermission : "incluye"
    User ||--o{ UserDirectPermission : "concede"
    Permission ||--o{ UserDirectPermission : "incluye"
    Role ||--o{ User : "clasifica"

    Category ||--o{ Product : "agrupa"
    Category ||--o{ Category : "subcategorias"

    Product ||--o{ ProductPackage : "empaques"
    Product ||--o{ ProductSupplier : "proveedores"
    Supplier ||--o{ ProductSupplier : "suministra"

    Product ||--o{ InventoryMovement : "kardex"
    Supplier ||--o{ InventoryMovement : "origen_compra"
    User ||--o{ InventoryMovement : "responsable"

    PriceScoutPlace ||--o{ PriceScoutNote : "contiene"
    User ||--o{ PriceScoutNote : "relevador"
```

---

## 2. Descripción de Entidades

### A. Catálogo e Inventario Oficial

#### 1. `Product` (`products`)
Representa el artículo o insumo único dentro del inventario del local (por ejemplo, *"Pollo Fresco Entero"*).
* `systemCode`: Código autogenerado único (ej: `POL-0001`).
* `baseUnit`: Unidad de medida contable base (ej: `unidad`, `kg`, `litro`). Todo cálculo de stock y costo promedio se almacena en esta unidad.
* `costPrice`: **Costo Promedio Ponderado (CPP)** actual por unidad base. Es el costo al que se descuenta el stock en los consumos de cocina y mermas.
* `lastPurchaseCost`: Costo unitario pagado en la última compra registrada.
* `salePrice`: Precio de venta al público sugerido o fijado.
* `salePriceFollowsCost`: Booleano (por defecto `true`). Si es `true`, al variar el costo de compra, el precio de venta se actualiza de forma sugerida. Si el usuario edita el precio de venta a mano, se conmuta a `false`.
* `currentStock`: Existencia física actual en unidades base.

#### 2. `ProductPackage` (`product_packages`)
Define presentaciones o empaques de compra/venta para evitar que el usuario tenga que hacer cálculos mentales:
* `packageName`: Nombre de la presentación (ej: *"Caja x 10"*, *"Saco de 50 kg"*).
* `unitsCount`: Cantidad de unidades base contenidas (ej: `10.000`).
* `packageCost`: Costo total de la presentación.

#### 3. `Supplier` (`suppliers`)
Proveedores formales del negocio con los que se tiene relación comercial oficial:
* `name`: Nombre comercial o razón social.
* `contactName`, `phone`, `email`, `address`.
* `restockType`: Tipo de visita (`monthly_day` o `specific_date`).
* `restockDay`: Día del mes o de la semana para reabastecimiento.
* `isActive`: Soft delete (`true` activo, `false` dado de baja).

#### 4. `ProductSupplier` (`product_suppliers`)
Tabla intermedia de la **relación Muchos a Muchos (N:M)** entre Productos y Proveedores:
* `productId` + `supplierId`: Clave primaria compuesta única (`@@unique([productId, supplierId])`).
* `isPrimary`: Flag que indica cuál es el **Proveedor Principal** de este producto. Solo uno debe tener `isPrimary: true` por producto.
* `lastUnitCost`: Último costo unitario cotizado o vendido por este proveedor específico.
* `packageDescription`: Presentación típica con la que este proveedor ofrece el producto (ej: *"Caja con 10 piezas"*).
* `supplierProductCode`: Código interno que el proveedor usa en sus facturas o catálogos para este artículo.

#### 5. `InventoryMovement` (`inventory_movements`)
Libro mayor de movimientos del inventario (Kardex inmutable):
* `movementType`: `COMPRA`, `CONSUMO`, `VENTA`, `MERMA`, `AJUSTE`.
* `quantityChanged`: Cantidad en unidades base (+ entradas, − salidas).
* `stockAfter`: Existencia resultante tras el movimiento.
* `unitCost`: Costo unitario de la transacción.
* `totalAmount`: Valor total de la transacción monetaria.
* `grossProfit`: Utilidad contable (`0.00` en consumos de cocina y compras; margen en ventas).
* `supplierNameSnapshot`: Respaldo del nombre del proveedor al momento de la compra (inmutable ante futuros cambios).
* `packageInfo`: Cadena descriptiva del empaque comprado (ej: *"24 Caja x 10"*).

---

### B. Módulo de Notas Rápidas y Comparador en Campo (Móvil)

> ⚠️ **Aislamiento Estricto**: Este módulo cuenta con sus propias entidades (`PriceScoutPlace` y `PriceScoutNote`) totalmente separadas del inventario formal. Los lugares y productos registrados durante el recorrido callejero en el móvil no contaminan el catálogo contable de `suppliers` ni de `products`.

#### 1. `PriceScoutPlace` (`price_scout_places`)
Lugares, tiendas de barrio, puestos de mercado o supermercados donde la persona hace relevamiento rápido con su celular:
* `id`: UUID.
* `tenantId`: Identificador del local/restaurante.
* `name`: Nombre del lugar (ej: *"La tienda tanto"*, *"Mercado Central - Puesto 4"*).
* `address`: Dirección o referencia física opcional.
* `notes`: Horarios, condiciones o notas generales del lugar.

#### 2. `PriceScoutNote` (`price_scout_notes`)
Notas rápidas de precios anotados en el lugar:
* `id`: UUID.
* `tenantId`: Aislamiento multi-tenant.
* `placeId`: Relación con el lugar donde se observó el precio.
* `productName`: Nombre del producto anotado (ej: *"Pollo"*, *"Aceite vegetal"*).
* `productKey`: Clave normalizada en minúsculas y sin acentos (ej: `"pollo"`) para agrupar y contrastar ofertas en la tabla comparativa al instante.
* `price`: Precio observado (ej: `$99.00`).
* `presentation`: Presentación o unidad (ej: `"kilogramo"`, `"pieza/unidad"`, `"litro"`, `"galón"`).
* `quantity`: Cantidad fraccionaria o entera anotada (ej: `0.5` si es medio kilo, `1`, `5`).
* `normalizedUnitPrice`: **Precio unitario normalizado** calculado automáticamente (`price / quantity`). Permite comparar objetivamente si 0.5 kg a $99 ($198/kg) es más caro o más barato que 1 kg a $180 en otra tienda.
* `observations`: Notas cualitativas (ej: *"el pollo es más chico o caduca más rápido"*).
* `userId`: Usuario que relevó el precio.

---

### C. Módulo de Auditoría y Trazabilidad Antifraude

#### `AuditLog` (`audit_logs`)
Diseñado para blindar el negocio ante fraudes, alteraciones de precios o cancelaciones sospechosas:
* `id`: UUID.
* `tenantId`: Aislamiento multi-tenant.
* `userId`: Usuario responsable de la acción.
* `username`: Snapshot del nombre de usuario al momento de la acción.
* `action`: Verbo de la acción (`LOGIN`, `CREATE_PRODUCT`, `UPDATE_PRODUCT`, `DELETE_PRODUCT`, `RECORD_PURCHASE`, `RECORD_CONSUMPTION`, `CHANGE_PRIMARY_SUPPLIER`).
* `entity`: Nombre de la entidad afectada (`product`, `inventory_movement`, `supplier`, `auth`).
* `entityId`: ID del registro afectado.
* `details`: Explicación legible en lenguaje natural (ej: *"Creación rápida del producto 'Pollo' con compra inicial de 240 unidades"*).
* `oldValues` (JSON): Estado previo del registro antes de ser modificado (ej: precio o stock anterior).
* `newValues` (JSON): Estado resultante tras la modificación.
* `createdAt`: Marca temporal exacta inmutable del evento.
