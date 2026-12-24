# UP Pharmacy Backend (Node.js + MySQL / TiDB) v1.1

Multi-tenant API for pharmacy management SaaS (UP FSDA–oriented public disclosure + internal inventory).

## What is new in 1.1

- **Batch inventory**: `medicines` + `medicine_batches` + `stock_transactions` ledger
- **Expiry / low-stock alerts** APIs
- **Suppliers** CRUD (foundation for purchase invoices)
- **Subscription fields** on pharmacies (`trial|active|grace|expired|suspended`)
- **pharmacy_domains** for custom domain / subdomain resolution
- **Safer public stock**: configurable which price fields are exposed; no purchase prices
- **Expanded roles** enum (pharmacist, billing_operator, inventory_manager, purchase_manager, auditor)
- **Audit log** table
- Legacy `stock_items` **preserved** for public weekly disclosure and existing admin Stock UI

## Setup

```bash
cd backend
cp .env.example .env
# Edit DB_* and JWT_SECRET

npm install
npm run migrate
npm run seed
npm run dev
```

API base: `http://localhost:4000/api`

### Default credentials (after seed)

| Role            | Email                         | Password     |
|-----------------|-------------------------------|--------------|
| Super Admin     | superadmin@uppharmacy.local   | ChangeMe@123 |
| Demo Pharmacy   | admin@arogya.local            | Admin@123    |

Demo public site slug: `arogya-medical`

## API Overview

### Auth
- `POST /api/auth/login` `{ email, password }` → `{ token, user }`
- `GET  /api/auth/me` (Bearer)

### Public
- `GET /api/pharmacies/public` – list active pharmacies
- `GET /api/pharmacies/public/by-domain?host=` – resolve slug from domain
- `GET /api/pharmacies/public/:slug` – full **public** site data (filtered stock)

### Super Admin
- `GET/POST /api/pharmacies` – list / create (supports subscription_* fields, optional domain, admin user)
- `PUT/DELETE /api/pharmacies/:id`
- `GET/POST /api/users` – manage users
- `PATCH /api/users/:id`

### Pharmacy Admin (or Super)
- `PUT /api/pharmacies/:pharmacyId` – profile & theme (subscription only for super)
- `GET/POST/PUT/DELETE /api/stock/:pharmacyId[/:itemId]` – legacy public stock list
- `PUT /api/stock/:pharmacyId/bulk`
- `GET/POST/PUT/DELETE /api/pharmacists/:pharmacyId[/:id]`
- `GET/PUT /api/settings/:pharmacyId`

### Inventory (batch-wise)
- `GET/POST /api/inventory/:pharmacyId/medicines`
- `PUT /api/inventory/:pharmacyId/medicines/:id`
- `GET/POST /api/inventory/:pharmacyId/batches`
- `GET /api/inventory/:pharmacyId/medicines/:id/sellable-batches` (FEFO)
- `POST /api/inventory/:pharmacyId/batches/:id/adjust`
- `GET /api/inventory/:pharmacyId/alerts/expiry`
- `GET /api/inventory/:pharmacyId/alerts/low-stock`
- `GET /api/inventory/:pharmacyId/transactions`

### Suppliers
- `GET/POST /api/suppliers/:pharmacyId`
- `PUT /api/suppliers/:pharmacyId/:id`

### Themes
`classic` | `modern` | `green` | `corporate`

## Tenant isolation

Every inventory/stock/supplier query filters by `pharmacy_id`. Middleware `pharmacyScope` rejects cross-tenant access for non–super-admin users. Public endpoints never return purchase_price or private staff data.

## Migration safety

`npm run migrate` is idempotent (`CREATE IF NOT EXISTS` + safe ALTERs). Existing `stock_items` rows are not dropped. New batch tables start empty; create medicines/batches from admin Inventory UI (or migrate data later).

## TiDB

```
DB_HOST=gateway01....tidbcloud.com
DB_PORT=4000
DB_SSL=true
```

## Known limitations (roadmap)

- Full POS / sales invoices UI & atomic sale deduction (API hooks for FEFO exist)
- Complete purchase invoice → auto-batch workflow
- Schedule H1 register UI
- Hospital IPD/OPD modules
- Swagger OpenAPI file
- Automated concurrent oversell tests
