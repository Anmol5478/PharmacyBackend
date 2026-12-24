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
        `SELECT * FROM stock_items WHERE pharmacy_id = ? ORDER BY sort_order, brand_name`,
        [req.params.pharmacyId]
      )
      res.json({ stock: rows })
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch stock' })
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
      const id = uuidv4()
      const qty = Number(b.quantity ?? 0)
      await pool.query(
        `INSERT INTO stock_items
         (id, pharmacy_id, brand_name, generic_name, manufacturer, pack, strength,
          batch_no, expiry, quantity, mrp, ptr, ptc, in_stock, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          pharmacyId,
          b.brand_name || b.brandName,
          b.generic_name || b.genericName || null,
          b.manufacturer || null,
          b.pack || null,
          b.strength || null,
          b.batch_no || b.batchNo || null,
          b.expiry || null,
          qty,
          b.mrp ?? null,
          b.ptr ?? null,
          b.ptc ?? null,
          qty > 0 ? 1 : 0,
          b.sort_order ?? 0,
        ]
      )
      await pool.query(`UPDATE pharmacies SET last_updated = CURDATE() WHERE id = ?`, [
        pharmacyId,
      ])
      const [rows] = await pool.query(`SELECT * FROM stock_items WHERE id = ?`, [id])
      res.status(201).json({ item: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to create stock item' })
    }
  }
)

router.put(
  '/:pharmacyId/:itemId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, itemId } = req.params
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== pharmacyId) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      const map = {
        brand_name: b.brand_name ?? b.brandName,
        generic_name: b.generic_name ?? b.genericName,
        manufacturer: b.manufacturer,
        pack: b.pack,
        strength: b.strength,
        batch_no: b.batch_no ?? b.batchNo,
        expiry: b.expiry,
        quantity: b.quantity,
        mrp: b.mrp,
        ptr: b.ptr,
        ptc: b.ptc,
        sort_order: b.sort_order,
      }
      const updates = []
      const params = []
      for (const [col, val] of Object.entries(map)) {
        if (val !== undefined) {
          updates.push(`${col} = ?`)
          params.push(val)
        }
      }
      if (b.quantity !== undefined || b.in_stock !== undefined || b.inStock !== undefined) {
        const qty = b.quantity !== undefined ? Number(b.quantity) : null
        if (qty !== null) {
          updates.push('in_stock = ?')
          params.push(qty > 0 ? 1 : 0)
        } else if (b.in_stock !== undefined || b.inStock !== undefined) {
          updates.push('in_stock = ?')
          params.push(b.in_stock || b.inStock ? 1 : 0)
        }
      }
      if (!updates.length) return res.status(400).json({ error: 'No fields' })
      params.push(itemId, pharmacyId)
      await pool.query(
        `UPDATE stock_items SET ${updates.join(', ')} WHERE id = ? AND pharmacy_id = ?`,
        params
      )
      await pool.query(`UPDATE pharmacies SET last_updated = CURDATE() WHERE id = ?`, [
        pharmacyId,
      ])
      const [rows] = await pool.query(
        `SELECT * FROM stock_items WHERE id = ? AND pharmacy_id = ?`,
        [itemId, pharmacyId]
      )
      res.json({ item: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to update stock item' })
    }
  }
)

router.delete(
  '/:pharmacyId/:itemId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, itemId } = req.params
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== pharmacyId) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      await pool.query(
        `DELETE FROM stock_items WHERE id = ? AND pharmacy_id = ?`,
        [itemId, pharmacyId]
      )
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: 'Failed to delete stock item' })
    }
  }
)

/** Bulk replace stock (useful for weekly upload) */
router.put(
  '/:pharmacyId/bulk',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    const conn = await pool.getConnection()
    try {
      const pharmacyId = req.params.pharmacyId
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== pharmacyId) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const items = Array.isArray(req.body?.items) ? req.body.items : []
      await conn.beginTransaction()
      await conn.query(`DELETE FROM stock_items WHERE pharmacy_id = ?`, [pharmacyId])
      for (const b of items) {
        const qty = Number(b.quantity ?? 0)
        await conn.query(
          `INSERT INTO stock_items
           (id, pharmacy_id, brand_name, generic_name, manufacturer, pack, strength,
            batch_no, expiry, quantity, mrp, ptr, ptc, in_stock, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            pharmacyId,
            b.brand_name || b.brandName,
            b.generic_name || b.genericName || null,
            b.manufacturer || null,
            b.pack || null,
            b.strength || null,
            b.batch_no || b.batchNo || null,
            b.expiry || null,
            qty,
            b.mrp ?? null,
            b.ptr ?? null,
            b.ptc ?? null,
            qty > 0 ? 1 : 0,
            b.sort_order ?? 0,
          ]
        )
      }
      await conn.query(`UPDATE pharmacies SET last_updated = CURDATE() WHERE id = ?`, [
        pharmacyId,
      ])
      await conn.commit()
      const [rows] = await pool.query(
        `SELECT * FROM stock_items WHERE pharmacy_id = ? ORDER BY sort_order, brand_name`,
        [pharmacyId]
      )
      res.json({ stock: rows })
    } catch (err) {
      await conn.rollback()
      console.error(err)
      res.status(500).json({ error: 'Bulk update failed' })
    } finally {
      conn.release()
    }
  }
)

export default router
