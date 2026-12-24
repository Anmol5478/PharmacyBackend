import jwt from 'jsonwebtoken'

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

/** Pharmacy admin can only act on their own pharmacy; super_admin can act on any */
export function pharmacyScope(req, res, next) {
  if (req.user.role === 'super_admin') return next()
  const pharmacyId =
    req.params.pharmacyId || req.body?.pharmacy_id || req.query?.pharmacy_id
  if (pharmacyId && pharmacyId !== req.user.pharmacy_id) {
    return res.status(403).json({ error: 'Not allowed for this pharmacy' })
  }
  next()
}
