import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import pool from '../db/pool.js'
import { authRequired } from '../middleware/auth.js'

const router = Router()

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {}
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' })
    }
    const [rows] = await pool.query(
      `SELECT id, email, password_hash, role, pharmacy_id, name, is_active
       FROM users WHERE email = ? LIMIT 1`,
      [email.trim().toLowerCase()]
    )
    const user = rows[0]
    if (!user || !user.is_active) {
      return res.status(401).json({ error: 'Invalid credentials' })
    }
    const ok = await bcrypt.compare(password, user.password_hash)
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' })

    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        pharmacy_id: user.pharmacy_id,
        name: user.name,
      },
      process.env.JWT_SECRET || 'dev-secret',
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    )

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        pharmacy_id: user.pharmacy_id,
        name: user.name,
      },
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Login failed' })
  }
})

router.get('/me', authRequired, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, email, role, pharmacy_id, name, is_active FROM users WHERE id = ?`,
      [req.user.id]
    )
    if (!rows[0]) return res.status(404).json({ error: 'User not found' })
    res.json({ user: rows[0] })
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch profile' })
  }
})

export default router
