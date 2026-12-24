import jwt from 'jsonwebtoken'
import pool from '../db/pool.js'

export function authRequired(req, res, next) {
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' })
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'dev-secret')
    req.user = payload
    next()
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' })
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' })
    }
    next()
  }
}

/** Pharmacy admin (and staff) can only act on their own pharmacy; super_admin can act on any */
export function pharmacyScope(req, res, next) {
  if (req.user.role === 'super_admin') return next()
  const pharmacyId =
    req.params.pharmacyId || req.body?.pharmacy_id || req.query?.pharmacy_id
  if (pharmacyId && pharmacyId !== req.user.pharmacy_id) {
    return res.status(403).json({ error: 'Not allowed for this pharmacy' })
  }
  next()
}

/**
 * Optional middleware: block write operations when subscription is expired/suspended.
 * Super admin always bypasses. Grace period allows limited access.
 */
export async function requireActiveSubscription(req, res, next) {
  if (req.user.role === 'super_admin') return next()
  const pharmacyId = req.user.pharmacy_id
  if (!pharmacyId) return next()
  try {
    const [rows] = await pool.query(
      `SELECT subscription_status, subscription_expires_at, grace_days FROM pharmacies WHERE id = ?`,
      [pharmacyId]
    )
    if (!rows[0]) return res.status(403).json({ error: 'Pharmacy not found' })
    const p = rows[0]
    if (p.subscription_status === 'suspended') {
      return res.status(403).json({
        error: 'Subscription suspended. Contact platform administrator.',
        code: 'SUBSCRIPTION_SUSPENDED',
      })
    }
    if (p.subscription_status === 'expired') {
      return res.status(403).json({
        error: 'Subscription expired. Renew to continue.',
        code: 'SUBSCRIPTION_EXPIRED',
      })
    }
    // Auto-detect expiry into grace
    if (
      p.subscription_expires_at &&
      new Date(p.subscription_expires_at) < new Date() &&
      p.subscription_status === 'active'
    ) {
      const graceEnd = new Date(p.subscription_expires_at)
      graceEnd.setDate(graceEnd.getDate() + (p.grace_days || 7))
      if (new Date() > graceEnd) {
        await pool.query(
          `UPDATE pharmacies SET subscription_status = 'expired' WHERE id = ?`,
          [pharmacyId]
        )
        return res.status(403).json({
          error: 'Subscription expired. Renew to continue.',
          code: 'SUBSCRIPTION_EXPIRED',
        })
      }
      await pool.query(
        `UPDATE pharmacies SET subscription_status = 'grace' WHERE id = ?`,
        [pharmacyId]
      )
    }
    next()
  } catch (err) {
    console.error(err)
    next()
  }
}
