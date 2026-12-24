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
        `SELECT * FROM settings WHERE pharmacy_id = ? LIMIT 1`,
        [req.params.pharmacyId]
      )
      res.json({ settings: rows[0] || null })
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch settings' })
    }
  }
)

router.put(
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
      const [existing] = await pool.query(
        `SELECT id FROM settings WHERE pharmacy_id = ? LIMIT 1`,
        [pharmacyId]
      )
      if (existing[0]) {
        await pool.query(
          `UPDATE settings SET
             weekly_stock_note = COALESCE(?, weekly_stock_note),
             disclosure_text = COALESCE(?, disclosure_text),
             contact_hours = COALESCE(?, contact_hours),
             extra_json = COALESCE(?, extra_json)
           WHERE pharmacy_id = ?`,
          [
            b.weekly_stock_note ?? b.weeklyStockNote ?? null,
            b.disclosure_text ?? b.disclosureText ?? null,
            b.contact_hours ?? b.contactHours ?? null,
            b.extra_json ? JSON.stringify(b.extra_json) : null,
            pharmacyId,
          ]
        )
      } else {
        await pool.query(
          `INSERT INTO settings (id, pharmacy_id, weekly_stock_note, disclosure_text, contact_hours, extra_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            pharmacyId,
            b.weekly_stock_note ?? b.weeklyStockNote ?? null,
            b.disclosure_text ?? b.disclosureText ?? null,
            b.contact_hours ?? b.contactHours ?? null,
            b.extra_json ? JSON.stringify(b.extra_json) : null,
          ]
        )
      }
      const [rows] = await pool.query(
        `SELECT * FROM settings WHERE pharmacy_id = ? LIMIT 1`,
        [pharmacyId]
      )
      res.json({ settings: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to update settings' })
    }
  }
)

export default router
