import { Router } from 'express'
import { v4 as uuidv4 } from 'uuid'
import pool from '../db/pool.js'
import { authRequired, requireRole, pharmacyScope } from '../middleware/auth.js'

const router = Router()

function assertAccess(req, pharmacyId) {
  if (req.user.role === 'super_admin') return true
  return req.user.pharmacy_id === pharmacyId
}

router.get(
  '/:pharmacyId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'purchase_manager', 'inventory_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      if (!assertAccess(req, req.params.pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const [rows] = await pool.query(
        `SELECT * FROM suppliers WHERE pharmacy_id = ? AND is_active = 1 ORDER BY company_name`,
        [req.params.pharmacyId]
      )
      res.json({ suppliers: rows })
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch suppliers' })
    }
  }
)

router.post(
  '/:pharmacyId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'purchase_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      const pharmacyId = req.params.pharmacyId
      if (!assertAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      if (!b.company_name && !b.companyName) {
        return res.status(400).json({ error: 'company_name is required' })
      }
      const id = uuidv4()
      await pool.query(
        `INSERT INTO suppliers
         (id, pharmacy_id, company_name, contact_person, phone, email, address, gstin,
          drug_licence, payment_terms, opening_balance, current_balance, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          id,
          pharmacyId,
          b.company_name || b.companyName,
          b.contact_person || b.contactPerson || null,
          b.phone || null,
          b.email || null,
          b.address || null,
          b.gstin || null,
          b.drug_licence || b.drugLicence || null,
          b.payment_terms || b.paymentTerms || null,
          Number(b.opening_balance ?? 0),
          Number(b.opening_balance ?? 0),
        ]
      )
      const [rows] = await pool.query(`SELECT * FROM suppliers WHERE id = ?`, [id])
      res.status(201).json({ supplier: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to create supplier' })
    }
  }
)

router.put(
  '/:pharmacyId/:supplierId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin', 'purchase_manager'),
  pharmacyScope,
  async (req, res) => {
    try {
      const { pharmacyId, supplierId } = req.params
      if (!assertAccess(req, pharmacyId)) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const b = req.body || {}
      const map = {
        company_name: b.company_name ?? b.companyName,
        contact_person: b.contact_person ?? b.contactPerson,
        phone: b.phone,
        email: b.email,
        address: b.address,
        gstin: b.gstin,
        drug_licence: b.drug_licence ?? b.drugLicence,
        payment_terms: b.payment_terms ?? b.paymentTerms,
        is_active: b.is_active != null ? (b.is_active ? 1 : 0) : undefined,
      }
      const updates = []
      const params = []
      for (const [k, v] of Object.entries(map)) {
        if (v !== undefined) {
          updates.push(`${k} = ?`)
          params.push(v)
        }
      }
      if (!updates.length) return res.status(400).json({ error: 'No fields to update' })
      params.push(supplierId, pharmacyId)
      await pool.query(
        `UPDATE suppliers SET ${updates.join(', ')} WHERE id = ? AND pharmacy_id = ?`,
        params
      )
      const [rows] = await pool.query(
        `SELECT * FROM suppliers WHERE id = ? AND pharmacy_id = ?`,
        [supplierId, pharmacyId]
      )
      if (!rows[0]) return res.status(404).json({ error: 'Supplier not found' })
      res.json({ supplier: rows[0] })
    } catch (err) {
      res.status(500).json({ error: 'Failed to update supplier' })
    }
  }
)

export default router
