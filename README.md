# UP Pharmacy Backend (Node.js + MySQL / TiDB)

Multi-tenant API for UP FSDA-compliant pharmacy websites.

## Features

- Super Admin: create / manage all pharmacy websites, users, themes
- Pharmacy Admin: manage own pharmacy profile, pharmacist, stock, settings
- Public APIs: load any pharmacy site by slug (for frontend themes)
- MySQL-compatible → works with **TiDB Cloud** or plain MySQL / MariaDB

## Setup

```bash
cd backend
cp .env.example .env
# Edit .env with your TiDB / MySQL credentials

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
- `GET /api/pharmacies/public/:slug` – full site data (pharmacy + pharmacists + stock + settings)

### Super Admin
- `GET/POST /api/pharmacies` – list / create pharmacy (+ optional admin user)
- `PUT/DELETE /api/pharmacies/:id`
- `GET/POST /api/users` – manage users
- `PATCH /api/users/:id`

### Pharmacy Admin (or Super)
- `PUT /api/pharmacies/:pharmacyId` – profile & theme
- `GET/POST/PUT/DELETE /api/stock/:pharmacyId[/:itemId]`
- `PUT /api/stock/:pharmacyId/bulk` – weekly stock replace
- `GET/POST/PUT/DELETE /api/pharmacists/:pharmacyId[/:id]`
- `GET/PUT /api/settings/:pharmacyId`

### Themes
`classic` | `modern` | `green` | `corporate`

## TiDB connection

Set in `.env`:

```
DB_HOST=gateway01....tidbcloud.com
DB_PORT=4000
DB_USER=...
DB_PASSWORD=...
DB_NAME=up_pharmacy
DB_SSL=true
```

Create the database first in TiDB console, then run `npm run migrate`.
