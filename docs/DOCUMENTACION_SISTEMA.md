# Documentación del Sistema — Labtronix Metrology

> Documento vivo. Describe la arquitectura, módulos, flujos, datos, despliegue y operación del sistema según el estado actual del repositorio.

## 1. Resumen

**Labtronix Metrology** es una plataforma web para la operación de un laboratorio de metrología. Cubre la gestión comercial y operativa: clientes, cotizaciones, requisiciones, equipos, órdenes de trabajo, trazabilidad, solicitudes por correo/formulario público, usuarios, notificaciones, dashboard gerencial e importación/exportación.

### Stack actual

| Capa | Tecnología | Detalle |
|---|---|---|
| Frontend | Next.js 16.2.11 + React 19 + TypeScript | App Router, Tailwind 4, Framer Motion, Recharts, Axios, Socket.IO client, react-hot-toast |
| Backend | NestJS 11 + TypeScript | API REST `/api/v1`, Swagger, JWT en cookies HttpOnly, TypeORM, Passport Google OAuth |
| Base de datos | PostgreSQL 15 | Contenedor Docker en VPS; TypeORM entities; migraciones SQL versionadas |
| Cache/infra | Redis 7 | Contenedor provisionado; **sin uso activo en la app** actualmente |
| Archivos/fotos | Cloudinary | Fotos OT y soportes de cotización; acceso autenticado con URL firmada por backend |
| PDFs/Excel | pdfmake, exceljs | Cotizaciones, técnicas, OT, requisiciones, exportaciones |
| Tiempo real | Socket.IO | Gateway de órdenes de trabajo |
| Despliegue | VPS Ubuntu + Docker Compose + PM2 + Nginx + Certbot | GitHub Actions ejecuta checks y despliega por SSH |

## 2. Estructura del repositorio

```text
labtronixmetrology/
├── backend/                  # API NestJS
│   ├── src/
│   │   ├── activity-logs/    # Auditoría de acciones
│   │   ├── auth/             # Login, refresh, logout, me, Google OAuth
│   │   ├── clients/          # CRUD clientes + contactos
│   │   ├── cloudinary/       # Upload/delete/signed URL
│   │   ├── common/           # Guards, decoradores, DTOs, validación uploads, Excel
│   │   ├── dashboard/        # KPIs, métricas, alertas, export
│   │   ├── database/         # seed.ts, migraciones SQL
│   │   ├── email-requests/   # Solicitudes internas + contacto público
│   │   ├── equipment/        # Equipos y recepciones
│   │   ├── import/           # Importación Excel legacy
│   │   ├── notifications/    # Notificaciones
│   │   ├── quotes/           # Cotizaciones, items, tracking, PDF/Excel, soporte, requisición
│   │   ├── requisitions/     # Requisiciones a compras
│   │   ├── settings/         # Configuración clave/valor
│   │   ├── users/            # Gestión usuarios
│   │   └── work-orders/      # OT, items, estados, fotos, sticker, PDF/Excel, gateway WS
│   └── .env.example
├── frontend/                 # Next.js App Router
│   ├── app/
│   │   ├── (auth)/login/
│   │   ├── (dashboard)/      # Área privada
│   │   └── (public)/         # Sitio público
│   ├── components/
│   ├── lib/                  # api.ts, types, hooks, utils, public-paths
│   └── proxy.ts              # Protección de rutas por cookie JWT
├── docs/                     # Documentación
├── nginx/labtronix.conf      # Referencia de Nginx en VPS
├── scripts/
│   ├── deploy.sh             # Deploy en VPS
│   └── db-migrate.sh         # Migraciones SQL
├── docker-compose.yml        # PostgreSQL + Redis
└── ecosystem.config.js       # PM2
```

## 3. Arquitectura de ejecución

```text
Internet
  │
  ├── HTTPS :443 Nginx (Certbot)
  │     ├── /api/*        -> http://127.0.0.1:3001 (NestJS)
  │     ├── /socket.io/*  -> http://127.0.0.1:3001 (Socket.IO)
  │     └── /             -> http://127.0.0.1:3000 (Next.js)
  │
VPS
  ├── PM2: labtronix-backend  (NestJS dist/main.js, port 3001)
  ├── PM2: labtronix-frontend (next start, port 3000)
  ├── Docker: labtronix_postgres (127.0.0.1:5432)
  └── Docker: labtronix_redis    (127.0.0.1:6379, sin uso activo)
```

### Comportamiento importante

- **Frontend** consume backend vía `NEXT_PUBLIC_API_URL` (`/api/v1`).
- **Auth** usa cookies HttpOnly: `jwt` (access) y `refresh_token` (refresh, path `/api/v1/auth/refresh`).
- **Proxy frontend** (`frontend/proxy.ts`) redirige a `/login` si no hay cookie `jwt` en rutas privadas. Las rutas públicas se definen en `frontend/lib/public-paths.ts`.
- **Axios interceptor** intenta refresh en 401 y evita redirigir a login en rutas públicas.
- **Swagger**: disponible en `/api/docs` fuera de producción o con `ENABLE_SWAGGER=true`.
- **CORS**: permite `FRONTEND_URL`.
- **Rate limit**: guard global + guard específico de login.

## 4. Entornos y configuración

### Backend (`backend/.env`)

Variables relevantes según `backend/.env.example`:

| Variable | Propósito |
|---|---|
| `DATABASE_HOST/PORT/NAME/USER/PASSWORD` | Conexión PostgreSQL |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Access token |
| `JWT_REFRESH_SECRET`, `JWT_REFRESH_EXPIRES_IN` | Refresh token |
| `FRONTEND_URL` | CORS y redirect OAuth |
| `API_URL` | Base pública del backend para OAuth callback |
| `PORT` | Puerto API, default 3001 |
| `NODE_ENV` | `development/production` |
| `ENABLE_SWAGGER` | Swagger en producción |
| `TRUST_PROXY` | Confiar `X-Forwarded-*` detrás de Nginx |
| `COOKIE_SECURE` | Cookies Secure en prod |
| `GOOGLE_CLIENT_ID/SECRET` | OAuth Google |
| `GOOGLE_ALLOWED_DOMAINS` | Dominios permitidos para auto-registro Google; vacío = no auto-registro |
| `DEFAULT_IMPORT_PASSWORD` | Contraseña temporal para usuarios importados |
| `UPLOAD_MAX_EXCEL_MB`, `UPLOAD_MAX_IMAGE_MB` | Límites de carga |
| `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | Cloudinary |
| `SEED_*_PASSWORD` | Solo seed inicial; no conservar en producción |

### Frontend (`frontend/.env.example`)

| Variable | Propósito |
|---|---|
| `NEXT_PUBLIC_API_URL` | URL base API, ej. `https://labtronix1.duckdns.org/api/v1` |
| `NEXT_PUBLIC_SITE_URL` | URL pública del sitio |

## 5. Modelo de datos (alto nivel)

### Usuarios y seguridad
- **User**: `name`, `email`, `passwordHash`, `role`, `isActive`, `googleId`, refresh tokens hasheados actual/anterior, intentos fallidos/bloqueo.
- **Roles**: `ADMIN`, `COMERCIAL`, `TECNICO`.

### Clientes
- **Client**: datos empresa/NIT, campos legacy de contacto, `contacts` JSONB, dirección/ciudad/notas, activo.
- **ClientContact** (JSONB): `id`, `type` (`GENERAL|TECNICO|COMPRAS|OTRO`), `name`, `position`, `phones[]`, `emails[]`, `isPrimary`.

### Cotizaciones
- **Quote**: número, cliente, creador, estado, total, notas, validez, canal solicitud, soporte Cloudinary, contactos snapshot JSONB, condiciones comerciales, vínculo requisición.
- **QuoteItem**: descripción, cantidad, precio, subtotal y campos técnicos/equipo.
- **QuoteHistory**: auditoría de cambios.
- **ServiceTracking**: trazabilidad operativa/comercial post-cotización.

### Requisiciones
- **Requisition**: consecutivo `REQ-0000`, actividad, fecha, datos certificado, `quoteNumber`, `quoteId`, solicitante/autorizador, items.
- **RequisitionItem**: descripción, cantidad, unidad.

### Equipos y OT
- **Equipment**: equipo del cliente, código interno, marca/modelo/serie/capacidad/ubicación.
- **EquipmentReception**: recepción asociable a cotización/cliente.
- **WorkOrder**: OT, cliente, cotización opcional, datos de servicio/certificado/solicitante/autorizador.
- **WorkOrderItem**: equipo, técnico asignado, tipo servicio `PROPIO|TERCERIZADO`, estado, notas, sticker impreso, despacho.
- **WorkOrderPhoto**: foto en Cloudinary (`publicId`, descripción, uploader).
- **StatusHistory**: historial de cambios de estado por item OT.

### Otros
- **EmailRequest**: contenido crudo, datos extraídos, estado `PENDIENTE|PROCESADO|DESCARTADO`.
- **Notification**: notificaciones del sistema.
- **ActivityLog**: auditoría.
- **Setting**: configuración clave/valor.

## 6. Roles y permisos (prácticos)

| Área | ADMIN | COMERCIAL | TECNICO |
|---|---:|---:|---:|
| Dashboard gerencial | ✅ | ❌ | ❌ |
| Usuarios | ✅ | ❌ | ❌ |
| Clientes | CRUD | CRUD | lectura según endpoint |
| Cotizaciones | ✅ | ✅ | lectura/descargas/tracking lectura |
| Soporte cotización | subir/ver | subir/ver | ver |
| Requisiciones | CRUD completo | crear/editar/ver | ver/descargar |
| Equipos | ✅ | ✅ | según endpoint |
| Órdenes de trabajo | ✅ | lectura | operación técnica |
| Fotos OT | ✅ | — | ✅ |
| Email requests | ✅ | ✅ | ❌ |
| Import Excel legacy | ✅ | — | — |
| Configuración/settings | ADMIN | — | — |
| Logs actividad | ADMIN | — | — |

> La fuente exacta son los decoradores `@Roles(...)` en cada controlador.

## 7. Módulos y rutas

### 7.1 Auth (`/auth`)
- `POST /auth/login`: login con email/password, rate limit, cookies JWT.
- `POST /auth/refresh`: rota refresh token; reutilización revoca sesión.
- `POST /auth/logout`: limpia cookies y revoca refresh.
- `GET /auth/me`: usuario actual.
- `GET /auth/google` + `/auth/google/callback`: OAuth Google. Auto-registro solo si dominio en `GOOGLE_ALLOWED_DOMAINS`.

### 7.2 Clientes (`/clients`)
- Listado paginado, detalle, crear, actualizar, desactivar.
- Modelo actual soporta `contacts[]` además de campos legacy.
- UI: `/clients`, `/clients/new`, `/clients/[id]`.

### 7.3 Cotizaciones (`/quotes`)
- CRUD, paginación/búsqueda, historial, tracking.
- Export/import Excel.
- PDF comercial, PDF técnico, Excel técnico.
- Soporte de solicitud: `POST /:id/support`, `GET /:id/support`.
- Requisición desde cotización: `POST /:id/requisition` (idempotente).
- UI: `/quotes`, `/quotes/new`, `/quotes/[id]`.

**Flujo cotización:**
1. Comercial crea cotización con cliente, items, canal, condiciones y contactos.
2. Opcionalmente adjunta soporte (pantallazo/correo/registro).
3. Puede marcar “Generar requisición a compras”: se crea/vincula requisición con consecutivo automático.
4. Se puede generar PDF comercial/técnico, Excel técnico, actualizar estado y tracking.

### 7.4 Requisiciones (`/requisitions`)
- CRUD, PDF, Excel.
- Consecutivo automático `REQ-0000` si no llega.
- Idempotencia por `quoteId`.
- UI: `/requisitions`, `/requisitions/new`, `/requisitions/[id]`.

### 7.5 Equipos (`/equipment`)
- CRUD equipos, recepciones por cotización, sincronización desde cotización.
- UI: `/equipment`, `/equipment/new`.

### 7.6 Órdenes de trabajo (`/work-orders`)
- CRUD OT, stats, historial por item, sticker, cambio estado por item.
- Fotos por item: subida a Cloudinary, eliminación.
- PDF/Excel por OT; import Excel.
- Socket.IO para eventos de creación/actualización.
- UI: `/work-orders`, `/work-orders/new`, `/work-orders/[id]`.

**Flujo OT:**
1. Se crea OT para cliente/cotización con items/equipos.
2. Técnico actualiza estado por item: `RECIBIDO -> EN_PROCESO -> CALIBRADO -> LISTO_ENVIO -> DESPACHADO`.
3. Puede adjuntar fotos, imprimir sticker, generar PDF/Excel.

### 7.7 Solicitudes email / contacto público
- Interno: `/email-requests`, crear/procesar/descartar/export/import.
- Público: `/public/contact` recibe formulario del sitio público.
- UI interna: `/email-requests`.

### 7.8 Dashboard (`/dashboard`)
- KPIs, cotizaciones por estado, revenue timeline, métricas avanzadas, alertas, export Excel.
- Solo ADMIN.
- UI: `/dashboard`.

### 7.9 Usuarios, Admin, Settings, Notificaciones, Import
- **Users**: `/users`, CRUD básico y desactivación.
- **Notifications**: listar recientes, marcar leída.
- **Activity logs**: `/activity-logs`, consulta ADMIN.
- **Settings**: servicio de settings; revisar controlador/UI antes de documentar endpoints públicos.
- **Import**: `/import/excel` para carga legacy/admin.

### 7.10 Sitio público
Rutas públicas: `/`, `/servicios`, `/acreditacion`, `/equipos`, `/sobre-nosotros`, `/login` y assets permitidos por proxy. El contenido visual debe respetar `docs/PUBLIC-DESIGN-SYSTEM.md` y `docs/PUBLIC-CONTENT-INVENTORY.md` cuando existan cambios de diseño.

## 8. Flujos clave

### 8.1 Autenticación
```text
Usuario -> /login -> POST /auth/login
Backend valida credenciales/bloqueo -> set cookies jwt + refresh_token
Frontend /auth/me -> carga usuario
401 en API privada -> interceptor intenta /auth/refresh
Refresh OK -> reintenta request
Refresh inválido/reutilizado -> limpia cookies y redirige a /login (si ruta privada)
```

### 8.2 Cotización -> Requisición
```text
Crear/editar cotización
  -> guardar datos comerciales/contactos/canal
  -> opcional subir soporte a Cloudinary (autenticado)
  -> marcar/generar requisición
      -> POST /quotes/:id/requisition
      -> backend busca requisición por quoteId/requisitionId
      -> si existe: retorna existente (idempotente)
      -> si no: genera consecutivo REQ-0000, crea requisición, vincula quote.requisitionId
```

### 8.3 Soporte de cotización
```text
Usuario sube archivo -> POST /quotes/:id/support (multipart)
Backend valida tipo/tamaño -> sube a Cloudinary folder labtronix/quote-support
Guarda publicId/name/mime en quote
Ver soporte -> GET /quotes/:id/support -> backend genera signed URL -> frontend abre URL
```

### 8.4 OT y fotos
```text
Crear OT -> items/equipos
Técnico cambia estado item -> StatusHistory + notificación/evento WS
Subir foto -> Cloudinary autenticado -> guardar WorkOrderPhoto
Consultar OT -> backend agrega photo.url firmada calculada
```

## 9. Despliegue y operación

### CI/CD
Workflow: `.github/workflows/deploy.yml`
- Trigger: push a `main` o manual.
- `checks`: instala deps, build backend, test backend `--runInBand`, test public routes frontend, build frontend.
- `deploy`: SSH al VPS y ejecuta `bash scripts/deploy.sh`.

### Script de deploy (`scripts/deploy.sh`)
1. `git fetch/reset/clean` a `origin/main`.
2. `docker compose up -d`.
3. Espera PostgreSQL.
4. `bash scripts/db-migrate.sh`.
5. Build backend (`npm install --include=dev && npm run build`).
6. Build frontend (`rm -rf .next`, install, build).
7. `pm2 reload/start ecosystem.config.js --update-env`.
8. Health checks backend/frontend.
9. Si falla, intenta rollback de aplicación al commit previo; **no revierte migraciones DB**.

### Comandos útiles

```bash
# Desarrollo
cd backend && npm run start:dev
cd frontend && npm run dev

# Build
cd backend && npm run build
cd frontend && npm run build

# Tests backend
cd backend && npm.cmd test -- --runInBand

# Deploy manual VPS (solo con aprobación)
ssh labtronix "cd /home/camilo/labtronixmetrology && bash scripts/deploy.sh"
```

## 10. Observaciones y deuda actual

1. **README raíz desactualizado**: menciona Next 14, estructura antigua y no incluye módulos nuevos (requisitions, dashboard, notifications, settings, import, cloudinary, soporte cotización, contactos JSONB, migraciones SQL).
2. **Cloudinary en prod**: requiere credenciales reales; sin ellas, carga/ver soporte/fotos falla.
3. **Google OAuth**: depende de credenciales y dominio/configuración.
4. **Redis**: contenedor activo, sin uso funcional en app; evaluar retiro o uso real.
5. **TypeORM `synchronize`**: activo fuera de producción; en producción se depende de migraciones SQL. Mantener migraciones idempotentes.
6. **Edición cotización**: la captura completa de nuevos campos está más madura en “nueva cotización” que en edición detallada.
7. **Import/export contactos**: `contacts[]` no está totalmente integrado a importaciones legacy/exportaciones.
8. **PDF “toda la info”**: validar checklist exacto con Johana para PDF comercial/técnico.
9. **Seguridad operativa**: revisar `SEED_*_PASSWORD`, backups offsite, hardening SSH/actualizaciones.

## 11. Referencias rápidas de archivos

- API cliente frontend: `frontend/lib/api.ts`
- Tipos frontend: `frontend/lib/types/index.ts`
- Rutas públicas: `frontend/lib/public-paths.ts`
- Protección rutas: `frontend/proxy.ts`
- Bootstrap backend: `backend/src/main.ts`, `backend/src/app.module.ts`
- Deploy: `scripts/deploy.sh`, `scripts/db-migrate.sh`, `.github/workflows/deploy.yml`
- Nginx: `nginx/labtronix.conf`
- Migraciones: `backend/src/database/migrations/*.sql`
- Requerimientos Johana recientes: migración `003_johana_quote_contacts_requisition.sql`, módulo quotes/requisitions/clients.