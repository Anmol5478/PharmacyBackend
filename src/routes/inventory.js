/**
 * Batch-wise inventory API
 * - Medicines catalogue (pharmacy-scoped)
 * - Medicine batches with FEFO-aware queries
 * - Stock transactions ledger
 * - Expiry / low-stock alerts
 * Tenant isolation enforced on every query via pharmacy_id from JWT or scoped param.
 */
import { Router } from 'express'
import { v4 as uuidv4 } from 'uuid'
import pool from '../db/pool.js'
import { authRequired, requireRole, pharmacyScope } from '../middleware/auth.js'

const router = Router()

function assertPharmacyAccess(req, pharmacyId) {
  if (req.user.role === 'super_admin') return true
  if (req.user.pharmacy_id !== pharmacyId) {
    return false
  }
  return true
}

// ─── Medicines catalogue ─────────────────────────────────────────────────────

router.get(
  '/:pharmacyId/medicines',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'pharmacist', 'inventory_manager', 'billing_operator'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed for this pharmacy' })
      }
      const q = (req.query.q || '').trim()
      let sql = `SELECT * FROM medicines WHERE pharmacy_id = ? AND is_active = 1`
      const params = [pharmacyId]
      if (q) {
        sql += ` AND (brand_name LIKE ? OR generic_name LIKE ? OR barcode LIKE ?)`
        const like = `%${q}%`
        params.push(like, like, like)
      }
      sql += ` ORDER BY brand_name LIMIT 500`
      const [rows] = await pool.query(sql, params)
      res.json({ medicines: rows })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch medicines' })
    }
  }
)

router.post(
  '/:pharmacyId/medicines',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'inventory_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      if (!b.brand_name && !b.brandName) {
        return res.status(400).json({ error: 'brand_name is required' })
      }
      const id = uuidv4()
      await pool.query(
        `INSERT INTO medicines
         (id, pharmacy_id, brand_name, generic_name, manufacturer, composition, strength,
          dosage_form, pack_size, unit_of_measure, hsn_code, gst_rate, schedule_class,
          barcode, min_stock_threshold, requires_prescription, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          id,
          pharmacyId,
          b.brand_name || b.brandName,
          b.generic_name || b.genericName || null,
          b.manufacturer || null,
          b.composition || null,
          b.strength || null,
          b.dosage_form || b.dosageForm || null,
          b.pack_size || b.packSize || b.pack || null,
          b.unit_of_measure || b.unitOfMeasure || 'unit',
          b.hsn_code || b.hsnCode || null,
          b.gst_rate != null ? Number(b.gst_rate) : 12.0,
          b.schedule_class || b.scheduleClass || 'OTC',
          b.barcode || null,
          b.min_stock_threshold != null ? Number(b.min_stock_threshold) : 10,
          b.requires_prescription || b.requiresPrescription ? 1 : 0,
        ]
      )
      const [rows] = await pool.query(`SELECT * FROM medicines WHERE id = ?`, [id])
      res.status(201).json({ medicine: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to create medicine' })
    }
  }
)

router.put(
  '/:pharmacyId/medicines/:medicineId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'inventory_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, medicineId } = req.params
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      const fields = {
        brand_name: b.brand_name ?? b.brandName,
        generic_name: b.generic_name ?? b.genericName,
        manufacturer: b.manufacturer,
        composition: b.composition,
        strength: b.strength,
        dosage_form: b.dosage_form ?? b.dosageForm,
        pack_size: b.pack_size ?? b.packSize ?? b.pack,
        unit_of_measure: b.unit_of_measure ?? b.unitOfMeasure,
        hsn_code: b.hsn_code ?? b.hsnCode,
        gst_rate: b.gst_rate != null ? Number(b.gst_rate) : undefined,
        schedule_class: b.schedule_class ?? b.scheduleClass,
        barcode: b.barcode,
        min_stock_threshold:
          b.min_stock_threshold != null ? Number(b.min_stock_threshold) : undefined,
        requires_prescription:
          b.requires_prescription != null || b.requiresPrescription != null
            ? b.requires_prescription || b.requiresPrescription
              ? 1
              : 0
            : undefined,
        is_active: b.is_active != null ? (b.is_active ? 1 : 0) : undefined,
      }
      const updates = []
      const params = []
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) {
          updates.push(`${k} = ?`)
          params.push(v)
        }
      }
      if (!updates.length) return res.status(400).json({ error: 'No fields to update' })
      params.push(medicineId, pharmacyId)
      await pool.query(
        `UPDATE medicines SET ${updates.join(', ')} WHERE id = ? AND pharmacy_id = ?`,
        params
      )
      const [rows] = await pool.query(
        `SELECT * FROM medicines WHERE id = ? AND pharmacy_id = ?`,
        [medicineId, pharmacyId]
      )
      if (!rows[0]) return res.status(404).json({ error: 'Medicine not found' })
      res.json({ medicine: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to update medicine' })
    }
  }
)

// ─── Batches ─────────────────────────────────────────────────────────────────

router.get(
  '/:pharmacyId/batches',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'pharmacist', 'inventory_manager', 'billing_operator'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const medicineId = req.query.medicine_id
      const status = req.query.status
      const includeExpired = req.query.include_expired === '1'
      let sql = `
        SELECT b.*, m.brand_name, m.generic_name, m.strength, m.pack_size, m.schedule_class
        FROM medicine_batches b
        JOIN medicines m ON m.id = b.medicine_id
        WHERE b.pharmacy_id = ?
      `
      const params = [pharmacyId]
      if (medicineId) {
        sql += ` AND b.medicine_id = ?`
        params.push(medicineId)
      }
      if (status) {
        sql += ` AND b.status = ?`
        params.push(status)
      } else if (!includeExpired) {
        sql += ` AND b.status = 'active' AND b.expiry_date >= CURDATE() AND b.available_qty > 0`
      }
      sql += ` ORDER BY b.expiry_date ASC, m.brand_name ASC LIMIT 1000`
      const [rows] = await pool.query(sql, params)
      res.json({ batches: rows })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch batches' })
    }
  }
)

/** FEFO: available sellable batches for a medicine, earliest expiry first */
router.get(
  '/:pharmacyId/medicines/:medicineId/sellable-batches',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'pharmacist', 'billing_operator', 'inventory_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, medicineId } = req.params
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const [rows] = await pool.query(
        `SELECT * FROM medicine_batches
         WHERE pharmacy_id = ? AND medicine_id = ?
           AND status = 'active'
           AND available_qty > 0
           AND expiry_date >= CURDATE()
         ORDER BY expiry_date ASC, created_at ASC`,
        [pharmacyId, medicineId]
      )
      res.json({ batches: rows })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch sellable batches' })
    }
  }
)

router.post(
  '/:pharmacyId/batches',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'inventory_manager', 'purchase_manager'),
  pharmacyScope,
  async (req, res) => {
    const conn = await pool.getConnection()
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      if (!b.medicine_id || !b.batch_number || !b.expiry_date) {
        return res.status(400).json({
          error: 'medicine_id, batch_number and expiry_date are required',
        })
      }
      const qty = Number(b.available_qty ?? b.purchased_qty ?? b.quantity ?? 0)
      if (qty < 0) return res.status(400).json({ error: 'quantity must be >= 0' })

      // Verify medicine belongs to this pharmacy
      const [meds] = await conn.query(
        `SELECT id FROM medicines WHERE id = ? AND pharmacy_id = ?`,
        [b.medicine_id, pharmacyId]
      )
      if (!meds[0]) return res.status(404).json({ error: 'Medicine not found for this pharmacy' })

      await conn.beginTransaction()
      const id = uuidv4()
      const purchased = Number(b.purchased_qty ?? qty)
      await conn.query(
        `INSERT INTO medicine_batches
         (id, pharmacy_id, medicine_id, batch_number, manufacturing_date, expiry_date,
          purchase_price, ptr, ptc, mrp, gst_rate, purchased_qty, available_qty, free_qty,
          supplier_id, storage_location, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
        [
          id,
          pharmacyId,
          b.medicine_id,
          b.batch_number,
          b.manufacturing_date || null,
          b.expiry_date,
          b.purchase_price != null ? Number(b.purchase_price) : null,
          b.ptr != null ? Number(b.ptr) : null,
          b.ptc != null ? Number(b.ptc) : null,
          b.mrp != null ? Number(b.mrp) : null,
          b.gst_rate != null ? Number(b.gst_rate) : null,
          purchased,
          qty,
          Number(b.free_qty ?? 0),
          b.supplier_id || null,
          b.storage_location || 'main',
        ]
      )

      // Ledger entry
      await conn.query(
        `INSERT INTO stock_transactions
         (id, pharmacy_id, medicine_id, batch_id, transaction_type, quantity_change,
          quantity_before, quantity_after, reference_type, notes, created_by)
         VALUES (?, ?, ?, ?, 'opening', ?, 0, ?, 'manual_batch', ?, ?)`,
        [
          uuidv4(),
          pharmacyId,
          b.medicine_id,
          id,
          qty,
          qty,
          b.notes || 'Batch created',
          req.user.id || null,
        ]
      )

      // Keep legacy stock_items in sync for public website (one row per batch view)
      const [medRows] = await conn.query(`SELECT * FROM medicines WHERE id = ?`, [b.medicine_id])
      const med = medRows[0]
      if (med) {
        const stockId = uuidv4()
        await conn.query(
          `INSERT INTO stock_items
           (id, pharmacy_id, brand_name, generic_name, manufacturer, pack, strength,
            batch_no, expiry, quantity, mrp, ptr, ptc, in_stock, medicine_id, batch_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            stockId,
            pharmacyId,
            med.brand_name,
            med.generic_name,
            med.manufacturer,
            med.pack_size,
            med.strength,
            b.batch_number,
            b.expiry_date,
            qty,
            b.mrp != null ? Number(b.mrp) : null,
            b.ptr != null ? Number(b.ptr) : null,
            b.ptc != null ? Number(b.ptc) : null,
            qty > 0 ? 1 : 0,
            b.medicine_id,
            id,
          ]
        )
      }

      await conn.query(`UPDATE pharmacies SET last_updated = CURDATE() WHERE id = ?`, [
        pharmacyId,
      ])
      await conn.commit()

      const [rows] = await pool.query(`SELECT * FROM medicine_batches WHERE id = ?`, [id])
      res.status(201).json({ batch: rows[0] })
    } catch (err) {
      await conn.rollback()
      console.error(err)
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Batch number already exists for this medicine' })
      }
      res.status(500).json({ error: 'Failed to create batch' })
    } finally {
      conn.release()
    }
  }
)

/** Controlled stock adjustment (never silent delete of history) */
router.post(
  '/:pharmacyId/batches/:batchId/adjust',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'inventory_manager'),
  pharmacyScope,
  async (req, res) => {
    const conn = await pool.getConnection()
    try {
      const { pharmacyId, batchId } = req.params
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const { quantity_change, reason, notes } = req.body || {}
      const delta = Number(quantity_change)
      if (!Number.isFinite(delta) || delta === 0) {
        return res.status(400).json({ error: 'quantity_change must be a non-zero number' })
      }
      await conn.beginTransaction()
      const [batches] = await conn.query(
        `SELECT * FROM medicine_batches WHERE id = ? AND pharmacy_id = ? FOR UPDATE`,
        [batchId, pharmacyId]
      )
      if (!batches[0]) {
        await conn.rollback()
        return res.status(404).json({ error: 'Batch not found' })
      }
      const batch = batches[0]
      const before = batch.available_qty
      const after = before + delta
      if (after < 0) {
        await conn.rollback()
        return res.status(400).json({ error: 'Adjustment would make quantity negative' })
      }
      let status = batch.status
      if (after === 0 && status === 'active') status = 'sold_out'
      if (after > 0 && status === 'sold_out') status = 'active'

      await conn.query(
        `UPDATE medicine_batches SET available_qty = ?, status = ? WHERE id = ?`,
        [after, status, batchId]
      )
      await conn.query(
        `INSERT INTO stock_transactions
         (id, pharmacy_id, medicine_id, batch_id, transaction_type, quantity_change,
          quantity_before, quantity_after, notes, created_by)
         VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          pharmacyId,
          batch.medicine_id,
          batchId,
          delta,
          before,
          after,
          notes || reason || 'Stock adjustment',
          req.user.id || null,
        ]
      )
      // Sync legacy stock_items if linked
      await conn.query(
        `UPDATE stock_items SET quantity = ?, in_stock = ? WHERE batch_id = ? AND pharmacy_id = ?`,
        [after, after > 0 ? 1 : 0, batchId, pharmacyId]
      )
      await conn.commit()
      const [rows] = await pool.query(`SELECT * FROM medicine_batches WHERE id = ?`, [batchId])
      res.json({ batch: rows[0] })
    } catch (err) {
      await conn.rollback()
      console.error(err)
      res.status(500).json({ error: 'Failed to adjust stock' })
    } finally {
      conn.release()
    }
  }
)

// ─── Expiry & low-stock alerts ───────────────────────────────────────────────

router.get(
  '/:pharmacyId/alerts/expiry',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'pharmacist', 'inventory_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const [settings] = await pool.query(
        `SELECT expiry_alert_days FROM settings WHERE pharmacy_id = ?`,
        [pharmacyId]
      )
      const days = settings[0]?.expiry_alert_days || 90

      const [expired] = await pool.query(
        `SELECT b.*, m.brand_name, m.generic_name, m.strength
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.pharmacy_id = ? AND b.expiry_date < CURDATE() AND b.available_qty > 0
         ORDER BY b.expiry_date ASC`,
        [pharmacyId]
      )
      const [d30] = await pool.query(
        `SELECT b.*, m.brand_name, m.generic_name, m.strength
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.pharmacy_id = ? AND b.expiry_date >= CURDATE()
           AND b.expiry_date <= DATE_ADD(CURDATE(), INTERVAL 30 DAY)
           AND b.available_qty > 0 AND b.status = 'active'
         ORDER BY b.expiry_date ASC`,
        [pharmacyId]
      )
      const [d60] = await pool.query(
        `SELECT b.*, m.brand_name, m.generic_name, m.strength
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.pharmacy_id = ?
           AND b.expiry_date > DATE_ADD(CURDATE(), INTERVAL 30 DAY)
           AND b.expiry_date <= DATE_ADD(CURDATE(), INTERVAL 60 DAY)
           AND b.available_qty > 0 AND b.status = 'active'
         ORDER BY b.expiry_date ASC`,
        [pharmacyId]
      )
      const [d90] = await pool.query(
        `SELECT b.*, m.brand_name, m.generic_name, m.strength
         FROM medicine_batches b
         JOIN medicines m ON m.id = b.medicine_id
         WHERE b.pharmacy_id = ?
           AND b.expiry_date > DATE_ADD(CURDATE(), INTERVAL 60 DAY)
           AND b.expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
           AND b.available_qty > 0 AND b.status = 'active'
         ORDER BY b.expiry_date ASC`,
        [pharmacyId, days]
      )
      res.json({
        alert_days: days,
        expired,
        expiring_30: d30,
        expiring_60: d60,
        expiring_90: d90,
      })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch expiry alerts' })
    }
  }
)

router.get(
  '/:pharmacyId/alerts/low-stock',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'inventory_manager', 'pharmacist'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const [rows] = await pool.query(
        `SELECT m.*,
                COALESCE(SUM(CASE WHEN b.status = 'active' AND b.expiry_date >= CURDATE()
                                  THEN b.available_qty ELSE 0 END), 0) AS total_available
         FROM medicines m
         LEFT JOIN medicine_batches b ON b.medicine_id = m.id AND b.pharmacy_id = m.pharmacy_id
         WHERE m.pharmacy_id = ? AND m.is_active = 1
         GROUP BY m.id
         HAVING total_available <= m.min_stock_threshold
         ORDER BY total_available ASC, m.brand_name ASC`,
        [pharmacyId]
      )
      res.json({ low_stock: rows })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch low-stock alerts' })
    }
  }
)

// ─── Stock ledger ────────────────────────────────────────────────────────────

router.get(
  '/:pharmacyId/transactions',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'inventory_manager', 'auditor'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertPharmacyAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const limit = Math.min(Number(req.query.limit) || 100, 500)
      const [rows] = await pool.query(
        `SELECT t.*, m.brand_name, b.batch_number
         FROM stock_transactions t
         LEFT JOIN medicines m ON m.id = t.medicine_id
         LEFT JOIN medicine_batches b ON b.id = t.batch_id
         WHERE t.pharmacy_id = ?
         ORDER BY t.created_at DESC
         LIMIT ?`,
        [pharmacyId, limit]
      )
      res.json({ transactions: rows })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to fetch transactions' })
    }
  }
)

export default router
