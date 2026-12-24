import { Router } from 'express'
import { v4 as uuidv4 } from 'uuid'
import pool from '../db/pool.js'
import { authRequired, requireRole, pharmacyScope } from '../middleware/auth.js'

const router = Router()

router.get(
  '/:pharmacyId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT * FROM pharmacists WHERE pharmacy_id = ? ORDER BY is_primary DESC, name`,
        [req.params.pharmacyId]
      )
      res.json({ pharmacists: rows })
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch pharmacists' })
    }
  }
)

router.post(
  '/:pharmacyId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== pharmacyId) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      if (!b.name) return res.status(400).json({ error: 'name required' })
      const id = uuidv4()
      await pool.query(
        `INSERT INTO pharmacists
         (id, pharmacy_id, name, registration_number, qualification, photo_url, is_primary)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          pharmacyId,
          b.name,
          b.registration_number || b.registrationNumber || null,
          b.qualification || null,
          b.photo_url || b.photoUrl || null,
          b.is_primary || b.isPrimary ? 1 : 0,
        ]
      )
      const [rows] = await pool.query(`SELECT * FROM pharmacists WHERE id = ?`, [id])
      res.status(201).json({ pharmacist: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to create pharmacist' })
    }
  }
)

router.put(
  '/:pharmacyId/:pharmacistId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, pharmacistId } = req.params
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== pharmacyId) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      const map = {
        name: b.name,
        registration_number: b.registration_number ?? b.registrationNumber,
        qualification: b.qualification,
        photo_url: b.photo_url ?? b.photoUrl,
        is_primary: b.is_primary ?? b.isPrimary,
      }
      const updates = []
      const params = []
      for (const [col, val] of Object.entries(map)) {
        if (val !== undefined) {
          updates.push(`${col} = ?`)
          params.push(col === 'is_primary' ? (val ? 1 : 0) : val)
        }
      }
      if (!updates.length) return res.status(400).json({ error: 'No fields' })
      params.push(pharmacistId, pharmacyId)
      await pool.query(
        `UPDATE pharmacists SET ${updates.join(', ')} WHERE id = ? AND pharmacy_id = ?`,
        params
      )
      const [rows] = await pool.query(
        `SELECT * FROM pharmacists WHERE id = ? AND pharmacy_id = ?`,
        [pharmacistId, pharmacyId]
      )
      res.json({ pharmacist: rows[0] })
    } catch (err) {
      res.status(500).json({ error: 'Failed to update pharmacist' })
    }
  }
)

router.delete(
  '/:pharmacyId/:pharmacistId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, pharmacistId } = req.params
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== pharmacyId) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      await pool.query(
        `DELETE FROM pharmacists WHERE id = ? AND pharmacy_id = ?`,
        [pharmacistId, pharmacyId]
      )
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete pharmacist' })
    }
  }
)

export default router
