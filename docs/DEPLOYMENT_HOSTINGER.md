# 🚀 Guía de Despliegue en Producción: Hostinger (LiteSpeed / Node.js)

Esta guía explica paso a paso cómo desplegar **SimpleInventory Backend v2.0** en un servidor de **Hostinger** (planes Cloud Hosting, Business o VPS) utilizando el administrador de aplicaciones Node.js y el servidor web LiteSpeed (`lsnode`).

---

## 1. Requisitos Previos en Hostinger (hPanel)

1. **Crear la Base de Datos MySQL**:
   * Ve a **hPanel > Bases de Datos > Bases de datos MySQL**.
   * Crea una nueva base de datos (ejemplo: `u123456789_inventory`).
   * Crea un usuario y contraseña segura (ejemplo: `u123456789_admin`).
   * Anota los datos: `host = localhost`, `nombre de bd`, `usuario`, `contraseña`.
2. **Crear o Configurar el Dominio / Subdominio**:
   * Si la API estará en un subdominio (recomendado, ej: `api.tudominio.com`):
     * Ve a **hPanel > Dominios > Subdominios** y crea `api`.
     * Apuntará a su propio directorio raíz (ej: `/domains/tudominio.com/public_html/api`).
3. **Activar Acceso SSH**:
   * Ve a **hPanel > Avanzado > Acceso SSH** y actívalo.
   * Conéctate desde tu terminal local usando el comando provisto por Hostinger:
     ```bash
     ssh -p 65002 u123456789@tu-ip-hostinger
     ```

---

## 2. Configurar la Aplicación Node.js en hPanel

1. Ve a **hPanel > Sitios Web > Administrar > Configuración de Node.js** (o busca *"Node.js"* en la barra de búsqueda).
2. Haz clic en **Crear Aplicación** o **Configurar**:
   * **Versión de Node.js**: Selecciona **`20.x`** o **`22.x`** (el proyecto requiere `>= 20.19`).
   * **Modo de Aplicación (Application Mode)**: **`Production`**.
   * **Raíz de la Aplicación (Application Root)**: Directorio donde subiste los archivos (ej: `domains/tudominio.com/public_html/api`).
   * **Archivo de Inicio (Application Startup File)**: **`index.js`**.
   * **URL de la Aplicación**: `https://api.tudominio.com`.
3. Haz clic en **Crear**.

---

## 3. Subir el Código e Instalar Dependencias

### Opción A: Vía Git / SSH (Recomendada)
En la terminal SSH de Hostinger:
```bash
cd domains/tudominio.com/public_html/api

# 1. Clonar el repositorio
git clone <URL_DE_TU_REPOSITORIO> .

# 2. Configurar variables de entorno
cp .env.production.example .env
nano .env
```
Edita `.env` con tus credenciales reales de Hostinger MySQL y tu clave secreta JWT:
```dotenv
NODE_ENV=production
PORT=3000
DATABASE_URL="mysql://u123456789_admin:TuClaveSeguraMySQL@localhost:3306/u123456789_inventory"
JWT_SECRET="un_secreto_aleatorio_muy_largo_y_seguro_de_minimo_32_caracteres"
JWT_EXPIRES_IN="7d"
CORS_ORIGINS="https://tudominio.com,https://app.tudominio.com"
PLATFORM_ADMIN_EMAIL="superadmin@tudominio.com"
PLATFORM_ADMIN_PASSWORD="TuClaveSuperAdminSegura2026!#"
```

> ⚠️ **Importante sobre caracteres especiales en la contraseña de MySQL (`DATABASE_URL`):**
> Si tu contraseña de base de datos contiene caracteres reservados como `/`, `@`, `:`, `#` o `%`, deben ser codificados en formato URL:
> - `/` se escribe `%2F`
> - `@` se escribe `%40`
> - `#` se escribe `%23`
> - `:` se escribe `%3A`
> *(Ejemplo: Si tu contraseña es `Clave/2026!`, escribe `mysql://user:Clave%2F2026!@localhost:3306/db`).*


```bash
# 3. Instalar dependencias
npm install

# 4. Generar Prisma Client y sincronizar base de datos MySQL
npx prisma db push
npx prisma generate

# 5. Compilar TypeScript a producción (genera la carpeta dist/)
npm run build

# 6. Sembrar catálogo de permisos y crear el primer SuperAdmin
npm run seed
```

---

## 4. Iniciar y Verificar la API

1. En **hPanel > Node.js**, haz clic en el botón **Reiniciar Aplicación (Restart)**.
2. Abre tu navegador y visita el endpoint de estado de salud:
   ```
   https://api.tudominio.com/api/health
   ```
   Debes recibir la respuesta JSON de confirmación:
   ```json
   {
     "success": true,
     "data": {
       "status": "healthy",
       "system": "SimpleInventory SaaS API v2.0",
       "database": "connected (MySQL)"
     }
   }
   ```

---

## 5. Probar el Primer Acceso del SuperAdmin

Desde Postman, Thunder Client o tu terminal vía `curl`:

```bash
curl -X POST https://api.tudominio.com/api/platform/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "superadmin@tudominio.com",
    "password": "TuClaveSuperAdminSegura2026!#"
  }'
```

* Retornará el `token` de SuperAdmin con el cual podrás dar de alta los locales/restaurantes (`POST /api/platform/tenants`).

---

## 6. Solución de Problemas Frecuentes (Troubleshooting)

### Error 503 "Service Unavailable"
* **Causa común**: No se compiló el proyecto a JavaScript (`dist/`) o `index.js` no encuentra el archivo.
* **Solución**: Conéctate por SSH y ejecuta `npm run build`. Verifica que la carpeta `dist/` exista. Luego reinicia Node.js desde hPanel.

### Error de Base de Datos / "Access denied for user"
* **Causa**: Las credenciales en `.env` no coinciden con las de MySQL en Hostinger.
* **Solución**: En Hostinger, el nombre de usuario y base de datos siempre llevan el prefijo de tu cuenta (ej: `u123456789_`). Asegúrate de que el host sea `localhost` o `127.0.0.1`.

### Bloqueo de CORS desde la Web App
* **Causa**: El dominio donde corre la Web App no está listado en `CORS_ORIGINS`.
* **Solución**: Agrega la URL de tu Web App a la variable `CORS_ORIGINS` en el archivo `.env` (separada por comas) y reinicia la aplicación.
