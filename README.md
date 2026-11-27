# Labtronix Metrology — Plataforma de Gestión

Sistema web para la operación de un laboratorio de metrología: clientes, cotizaciones, requisiciones, equipos, órdenes de trabajo, trazabilidad, solicitudes, usuarios y dashboard gerencial.

> Documentación detallada: [`docs/DOCUMENTACION_SISTEMA.md`](docs/DOCUMENTACION_SISTEMA.md)

## Qué hace el sistema

- **Sitio público**: landing y páginas informativas (`/`, `/servicios`, `/acreditacion`, `/equipos`, `/sobre-nosotros`).
- **Autenticación**: login email/contraseña y Google OAuth opcional. JWT en cookies HttpOnly con refresh rotativo.
- **Clientes**: CRUD, contactos flexibles (`técnico/compras/general/otro`, cargo, varios teléfonos/correos, principal), campos legacy de compatibilidad.
- **Cotizaciones**: creación/edición, ítems técnicos, canal de solicitud, soporte adjunto, condiciones comerciales, PDF comercial, PDF técnico, Excel técnico, tracking, historial.
- **Requisiciones**: generadas desde cotización (idempotente) o manuales, consecutivo automático `REQ-0000`, PDF/Excel.
- **Equipos**: registro y recepciones; sincronización desde cotización.
- **Órdenes de trabajo (OT)**: items por equipo, estados, asignación técnica, fotos, sticker, PDF/Excel, eventos Socket.IO.
- **Solicitudes email/contacto**: bandeja interna y endpoint público de formulario.
- **Dashboard**: KPIs, ingresos, métricas avanzadas, alertas, export Excel (ADMIN).
- **Admin/operación**: usuarios, importación Excel legacy, notificaciones, logs de actividad, settings.

## Stack actual

| Capa | Tecnología |
|---|---|
| Frontend | Next.js 16.2.11, React 19, TypeScript, Tailwind 4, Axios, Framer Motion, Recharts, Socket.IO client |
| Backend | NestJS 11, TypeScript, TypeORM, Passport/JWT, Swagger, pdfmake, exceljs |
| Base de datos | PostgreSQL 15 (Docker) |
| Infra | Redis 7 en Docker (provisionado; sin uso activo actual), Cloudinary, PM2, Nginx, Certbot |
| CI/CD | GitHub Actions: checks + deploy SSH a VPS |

## Arquitectura

```text
Navegador
  │
  ├── Frontend Next.js (:3000, PM2)
  │     └── consume /api/v1
  │
Nginx :443
  ├── /api/*        -> Backend NestJS (:3001, PM2)
  ├── /socket.io/*  -> Backend NestJS (:3001)
  └── /             -> Frontend Next.js (:3000)

Docker Compose
  ├── postgres 127.0.0.1:5432
  └── redis    127.0.0.1:6379 (sin uso activo en app)
```

## Estructura

```text
backend/src/        API NestJS por módulos
frontend/app/       App Router: (public), (auth), (dashboard)
frontend/lib/       api.ts, types, hooks, public-paths
docs/               Documentación del sistema
scripts/            deploy.sh, db-migrate.sh
nginx/              Config Nginx referencia VPS
docker-compose.yml  PostgreSQL + Redis
ecosystem.config.js PM2
```

## Módulos backend (dónde está cada cosa)

| Módulo | Ruta | Responsabilidad |
|---|---|---|
| `auth` | `backend/src/auth` | Login, refresh rotativo, logout, `/me`, Google OAuth |
| `users` | `backend/src/users` | Gestión de usuarios y roles |
| `clients` | `backend/src/clients` | Clientes y contactos JSONB |
| `quotes` | `backend/src/quotes` | Cotizaciones, items, tracking, historial, PDF/Excel, soporte, requisición desde cotización |
| `requisitions` | `backend/src/requisitions` | Requisiciones a compras, consecutivo automático, PDF/Excel |
| `equipment` | `backend/src/equipment` | Equipos y recepciones |
| `work-orders` | `backend/src/work-orders` | OT, items, estados, fotos, sticker, PDF/Excel, Socket.IO |
| `email-requests` | `backend/src/email-requests` | Solicitudes internas y formulario público |
| `dashboard` | `backend/src/dashboard` | KPIs/métricas/export gerencial |
| `notifications` | `backend/src/notifications` | Notificaciones |
| `activity-logs` | `backend/src/activity-logs` | Auditoría |
| `settings` | `backend/src/settings` | Configuración clave/valor |
| `import` | `backend/src/import` | Importación Excel legacy |
| `cloudinary` | `backend/src/cloudinary` | Upload/delete/signed URL para archivos privados |
| `common` | `backend/src/common` | Guards, decoradores, validación uploads, Excel, DTOs |

## Rutas frontend principales

### Públicas
- `/` landing
- `/servicios`, `/acreditacion`, `/equipos`, `/sobre-nosotros`
- `/login`

### Privadas (dashboard)
- `/dashboard` — KPIs gerenciales
- `/clients`, `/clients/new`, `/clients/[id]`
- `/quotes`, `/quotes/new`, `/quotes/[id]`
- `/requisitions`, `/requisitions/new`, `/requisitions/[id]`
- `/equipment`, `/equipment/new`
- `/work-orders`, `/work-orders/new`, `/work-orders/[id]`
- `/email-requests`
- `/users`
- `/admin`, `/admin/import`

## Flujos principales

### 1) Autenticación
1. Usuario inicia sesión en `/login`.
2. Backend valida credenciales, bloqueo por intentos y estado activo.
3. Responde con cookies HttpOnly `jwt` y `refresh_token`.
4. `frontend/proxy.ts` protege rutas privadas por cookie `jwt`.
5. `frontend/lib/api.ts` ante 401 intenta `/auth/refresh`; si falla en ruta privada, redirige a `/login`.

### 2) Cotización
1. Comercial selecciona cliente y precarga contactos.
2. Registra canal, soporte, condiciones comerciales, contactos y ítems.
3. Guarda cotización (`POST /quotes`).
4. Opcional: sube soporte (`POST /quotes/:id/support`) a Cloudinary autenticado.
5. Opcional: genera requisición (`POST /quotes/:id/requisition`, idempotente).
6. Puede descargar PDF comercial/técnico o Excel técnico.

### 3) Requisición desde cotización
1. Desde cotización nueva/detalle se marca/genera requisición.
2. Backend crea consecutivo `REQ-0000` si no existe.
3. Si ya hay requisición para la cotización, la reutiliza (idempotente).
4. Cotización queda vinculada por `requisitionId`.

### 4) Orden de trabajo
1. Se crea OT con cliente/cotización/items.
2. Técnico gestiona estado por item: `RECIBIDO -> EN_PROCESO -> CALIBRADO -> LISTO_ENVIO -> DESPACHADO`.
3. Puede subir fotos, registrar notas, imprimir sticker.
4. Se generan PDF/Excel de OT; cambios emiten eventos Socket.IO.

### 5) Solicitud pública/contacto
1. Formulario público envía datos a `/public/contact`.
2. Backend crea EmailRequest con datos extraídos.
3. Equipo comercial procesa o descarta desde `/email-requests`.

## Configuración local

### Requisitos
- Node.js 20+ (recomendado 22 para CI)
- npm 10+
- PostgreSQL 15+ o Docker
- Git

### Backend
```bash
cd backend
npm install
cp .env.example .env
npm run start:dev
```

### Frontend
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

### URLs locales
- Frontend: `http://localhost:3000`
- API: `http://localhost:3001/api/v1`
- Swagger: `http://localhost:3001/api/docs` (si habilitado)

## Variables de entorno clave

### Backend (`backend/.env.example`)
- DB: `DATABASE_HOST/PORT/NAME/USER/PASSWORD`
- JWT: `JWT_SECRET`, `JWT_REFRESH_SECRET`, expiraciones
- App: `PORT`, `NODE_ENV`, `FRONTEND_URL`, `API_URL`, `TRUST_PROXY`, `COOKIE_SECURE`
- Google OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_ALLOWED_DOMAINS`
- Uploads: `UPLOAD_MAX_EXCEL_MB`, `UPLOAD_MAX_IMAGE_MB`
- Cloudinary: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- Seed/import: `SEED_*_PASSWORD`, `DEFAULT_IMPORT_PASSWORD`

### Frontend (`frontend/.env.example`)
- `NEXT_PUBLIC_API_URL=http://localhost:3001/api/v1`
- `NEXT_PUBLIC_SITE_URL=https://labtronix1.duckdns.org`

## Base de datos y migraciones

- Entidades TypeORM en `backend/src/**/*.entity.ts`.
- `synchronize` está activo solo fuera de producción.
- Migraciones SQL versionadas en `backend/src/database/migrations`.
- `scripts/db-migrate.sh` aplica migraciones en orden y registra en `schema_migrations`.
- Las migraciones deben ser idempotentes; el deploy no revierte migraciones automáticamente.

## Despliegue

### CI/CD
- Workflow: `.github/workflows/deploy.yml`.
- Push a `main` ejecuta checks (build/test backend, public-routes + build frontend).
- Si checks pasan, despliega por SSH ejecutando `scripts/deploy.sh`.

### Deploy en VPS
`scripts/deploy.sh` hace:
1. `git fetch/reset/clean` a `origin/main`.
2. Levanta Docker Compose (Postgres/Redis).
3. Aplica migraciones SQL.
4. Build backend y frontend.
5. Recarga PM2.
6. Verifica health de backend y frontend.
7. Rollback de app si falla (no revierte DB).

### Verificación rápida
```bash
curl -sS https://labtronix1.duckdns.org/api/v1/health
pm2 list
docker compose ps
```

## Seguridad y operación

- No commitear `.env`, credenciales, tokens, dumps o backups.
- En producción mantener `TRUST_PROXY=true` detrás de Nginx.
- Swagger deshabilitado por defecto en producción (`ENABLE_SWAGGER=false`).
- Refresh token rota y detecta reutilización.
- Cloudinary usa recursos autenticados; URLs firmadas por backend.
- Pendientes operativos conocidos: credenciales Cloudinary/OAuth reales, backups offsite, hardening SSH/updates, retiro `SEED_*_PASSWORD`, evaluar Redis.

## Documentación relacionada

- [`docs/DOCUMENTACION_SISTEMA.md`](docs/DOCUMENTACION_SISTEMA.md) — detalle completo de módulos, flujos, datos y operación.
- [`REQUERIMIENTOS_TECNICOS_LABTRONIX.md`](REQUERIMIENTOS_TECNICOS_LABTRONIX.md) — requerimientos/base histórica.
- [`SECURITY_FUTURE_RISKS.md`](SECURITY_FUTURE_RISKS.md) — riesgos de seguridad.
- [`AGENTS.md`](AGENTS.md) — reglas del repo para agentes.