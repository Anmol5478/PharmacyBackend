import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import dotenv from 'dotenv'

import authRoutes from './routes/auth.js'
import pharmacyRoutes from './routes/pharmacies.js'
import stockRoutes from './routes/stock.js'
import pharmacistRoutes from './routes/pharmacists.js'
import settingsRoutes from './routes/settings.js'
import userRoutes from './routes/users.js'
import inventoryRoutes from './routes/inventory.js'
import supplierRoutes from './routes/suppliers.js'

dotenv.config()

const app = express()
const PORT = process.env.PORT || 4000

const origins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:5174')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || origins.includes(origin) || process.env.NODE_ENV !== 'production') {
        return cb(null, true)
      }
      return cb(new Error('Not allowed by CORS'))
    },
    credentials: true,
  })
)
app.use(express.json({ limit: '2mb' }))
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    standardHeaders: true,
    legacyHeaders: false,
  })
)

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'up-pharmacy-api',
    version: '1.1.0',
    time: new Date().toISOString(),
  })
})

app.use('/api/auth', authRoutes)
app.use('/api/pharmacies', pharmacyRoutes)
app.use('/api/stock', stockRoutes)
app.use('/api/pharmacists', pharmacistRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api/users', userRoutes)
app.use('/api/inventory', inventoryRoutes)
app.use('/api/suppliers', supplierRoutes)

app.use((err, _req, res, _next) => {
  console.error(err)
  res.status(500).json({ error: err.message || 'Internal server error' })
})

app.listen(PORT, () => {
  console.log(`UP Pharmacy API listening on http://localhost:${PORT}`)
})
