import { Router } from 'express'
import { v4 as uuidv4 } from 'uuid'
import bcrypt from 'bcryptjs'
import pool from '../db/pool.js'
import { authRequired, requireRole } from '../middleware/auth.js'

const router = Router()

router.get('/', authRequired, requireRole('super_admin'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.email, u.role, u.pharmacy_id, u.name, u.is_active, u.created_at,
              p.name AS pharmacy_name, p.slug AS pharmacy_slug
       FROM users u
       LEFT JOIN pharmacies p ON p.id = u.pharmacy_id
       ORDER BY u.created_at DESC`
    )
    res.json({ users: rows })
  } catch (err) {
    res.status(500).json({ error: 'Failed to list users' })
  }
})

router.post('/', authRequired, requireRole('super_admin'), async (req, res) => {
  try {
    const { email, password, name, role, pharmacy_id } = req.body || {}
    if (!email || !password) {
      return res.status(400).json({ error: 'email and password required' })
    }
    const r = role === 'super_admin' ? 'super_admin' : 'pharmacy_admin'
    if (r === 'pharmacy_admin' && !pharmacy_id) {
      return res.status(400).json({ error: 'pharmacy_id required for pharmacy_admin' })
    }
    const hash = await bcrypt.hash(password, 10)
    const id = uuidv4()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, role, pharmacy_id, name, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [id, email.trim().toLowerCase(), hash, r, r === 'pharmacy_admin' ? pharmacy_id : null, name || null]
    )
    res.status(201).json({ user: { id, email: email.trim().toLowerCase(), role: r, pharmacy_id } })
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Email already exists' })
    }
    console.error(err)
    res.status(500).json({ error: 'Failed to create user' })
  }
})

router.patch('/:id', authRequired, requireRole('super_admin'), async (req, res) => {
  try {
    const { is_active, name, password } = req.body || {}
    const updates = []
    const params = []
    if (is_active !== undefined) {
      updates.push('is_active = ?')
      params.push(is_active ? 1 : 0)
    }
    if (name !== undefined) {
      updates.push('name = ?')
      params.push(name)
    }
    if (password) {
      updates.push('password_hash = ?')
      params.push(await bcrypt.hash(password, 10))
    }
    if (!updates.length) return res.status(400).json({ error: 'No fields' })
    params.push(req.params.id)
    await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params)
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to update user' })
  }
})

export default router
