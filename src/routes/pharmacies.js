import { Router } from 'express'
import { v4 as uuidv4 } from 'uuid'
import bcrypt from 'bcryptjs'
import pool from '../db/pool.js'
import { authRequired, requireRole, pharmacyScope } from '../middleware/auth.js'

const router = Router()

const THEMES = ['classic', 'modern', 'green', 'corporate']

/** Public: list active pharmacies (optional search) */
router.get('/public', async (req, res) => {
  try {
    const q = (req.query.q || '').trim()
    let sql = `SELECT id, slug, name, premises_address, phone, theme, logo_url
               FROM pharmacies WHERE is_active = 1`
    const params = []
    if (q) {
      sql += ` AND (name LIKE ? OR slug LIKE ? OR premises_address LIKE ?)`
      params.push(`%${q}%`, `%${q}%`, `%${q}%`)
    }
    sql += ` ORDER BY name ASC LIMIT 100`
    const [rows] = await pool.query(sql, params)
    res.json({ pharmacies: rows })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to list pharmacies' })
  }
})

/** Public: full pharmacy site data by slug */
router.get('/public/:slug', async (req, res) => {
  try {
    const [phRows] = await pool.query(
      `SELECT * FROM pharmacies WHERE slug = ? AND is_active = 1 LIMIT 1`,
      [req.params.slug]
    )
    if (!phRows[0]) return res.status(404).json({ error: 'Pharmacy not found' })
    const pharmacy = phRows[0]

    const [pharmacists] = await pool.query(
      `SELECT id, name, registration_number, qualification, photo_url, is_primary
       FROM pharmacists WHERE pharmacy_id = ? ORDER BY is_primary DESC, name`,
      [pharmacy.id]
    )
    const [stock] = await pool.query(
      `SELECT id, brand_name AS brandName, generic_name AS genericName, manufacturer,
              pack, strength, batch_no AS batchNo, expiry, quantity, mrp, ptr, ptc,
              in_stock AS inStock
       FROM stock_items WHERE pharmacy_id = ? ORDER BY sort_order, brand_name`,
      [pharmacy.id]
    )
    const [settings] = await pool.query(
      `SELECT weekly_stock_note, disclosure_text, contact_hours, extra_json
       FROM settings WHERE pharmacy_id = ? LIMIT 1`,
      [pharmacy.id]
    )

    res.json({
      pharmacy: {
        id: pharmacy.id,
        slug: pharmacy.slug,
        name: pharmacy.name,
        licenceNumber: pharmacy.licence_number,
        licenceForms: pharmacy.licence_forms,
        licenceHolder: pharmacy.licence_holder,
        premisesAddress: pharmacy.premises_address,
        phone: pharmacy.phone,
        email: pharmacy.email,
        gstin: pharmacy.gstin,
        isHospitalPharmacy: !!pharmacy.is_hospital_pharmacy,
        websiteUrl: pharmacy.website_url,
        theme: pharmacy.theme,
        logoUrl: pharmacy.logo_url,
        lastUpdated: pharmacy.last_updated,
      },
      pharmacists,
      stock,
      settings: settings[0] || null,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load pharmacy' })
  }
})

/** Super admin: list all pharmacies */
router.get(
  '/',
  authRequired,
  requireRole('super_admin'),
  async (req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT p.*,
           (SELECT COUNT(*) FROM stock_items s WHERE s.pharmacy_id = p.id) AS stock_count,
           (SELECT u.email FROM users u WHERE u.pharmacy_id = p.id AND u.role = 'pharmacy_admin' LIMIT 1) AS admin_email
         FROM pharmacies p
         ORDER BY p.created_at DESC`
      )
      res.json({ pharmacies: rows })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to list pharmacies' })
    }
  }
)

/** Super admin: create pharmacy + optional admin user */
router.post(
  '/',
  authRequired,
  requireRole('super_admin'),
  async (req, res) => {
    const conn = await pool.getConnection()
    try {
      const {
        name,
        slug,
        licence_number,
        licence_forms,
        licence_holder,
        premises_address,
        phone,
        email,
        gstin,
        is_hospital_pharmacy,
        theme,
        admin_email,
        admin_password,
        admin_name,
      } = req.body || {}

      if (!name || !slug) {
        return res.status(400).json({ error: 'name and slug are required' })
      }
      const cleanSlug = String(slug)
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
      if (!cleanSlug) return res.status(400).json({ error: 'Invalid slug' })

      const chosenTheme = THEMES.includes(theme) ? theme : 'classic'
      const pharmacyId = uuidv4()

      await conn.beginTransaction()

      await conn.query(
        `INSERT INTO pharmacies
         (id, slug, name, licence_number, licence_forms, licence_holder, premises_address,
          phone, email, gstin, is_hospital_pharmacy, theme, last_updated, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE(), 1)`,
        [
          pharmacyId,
          cleanSlug,
          name,
          licence_number || null,
          licence_forms || null,
          licence_holder || null,
          premises_address || null,
          phone || null,
          email || null,
          gstin || null,
          is_hospital_pharmacy ? 1 : 0,
          chosenTheme,
        ]
      )

      await conn.query(
        `INSERT INTO settings (id, pharmacy_id, weekly_stock_note, contact_hours)
         VALUES (?, ?, ?, ?)`,
        [
          uuidv4(),
          pharmacyId,
          'Stock list updated weekly as per UP FSDA requirements.',
          'Mon–Sat 9:00 AM – 9:00 PM',
        ]
      )

      let adminUser = null
      if (admin_email && admin_password) {
        const hash = await bcrypt.hash(admin_password, 10)
        const adminId = uuidv4()
        await conn.query(
          `INSERT INTO users (id, email, password_hash, role, pharmacy_id, name, is_active)
           VALUES (?, ?, ?, 'pharmacy_admin', ?, ?, 1)`,
          [
            adminId,
            admin_email.trim().toLowerCase(),
            hash,
            pharmacyId,
            admin_name || 'Pharmacy Admin',
          ]
        )
        adminUser = { id: adminId, email: admin_email.trim().toLowerCase() }
      }

      await conn.commit()
      res.status(201).json({
        pharmacy: { id: pharmacyId, slug: cleanSlug, name, theme: chosenTheme },
        admin: adminUser,
      })
    } catch (err) {
      await conn.rollback()
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Slug or admin email already exists' })
      }
      console.error(err)
      res.status(500).json({ error: 'Failed to create pharmacy' })
    } finally {
      conn.release()
    }
  }
)

/** Super admin or pharmacy admin: update pharmacy profile */
router.put(
  '/:pharmacyId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const id = req.params.pharmacyId
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== id) {
        return res.status(403).json({ error: 'Not allowed' })
      }

      const fields = [
        'name',
        'licence_number',
        'licence_forms',
        'licence_holder',
        'premises_address',
        'phone',
        'email',
        'gstin',
        'is_hospital_pharmacy',
        'website_url',
        'theme',
        'logo_url',
        'is_active',
      ]
      const updates = []
      const params = []
      for (const f of fields) {
        if (req.body[f] !== undefined) {
          updates.push(`${f} = ?`)
          let val = req.body[f]
          if (f === 'is_hospital_pharmacy' || f === 'is_active') val = val ? 1 : 0
          if (f === 'theme' && !THEMES.includes(val)) val = 'classic'
          params.push(val)
        }
      }
      if (req.body.slug !== undefined && req.user.role === 'super_admin') {
        updates.push('slug = ?')
        params.push(
          String(req.body.slug)
            .toLowerCase()
            .replace(/[^a-z0-9-]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '')
        )
      }
      updates.push('last_updated = CURDATE()')
      if (!updates.length) return res.status(400).json({ error: 'No fields to update' })

      params.push(id)
      await pool.query(
        `UPDATE pharmacies SET ${updates.join(', ')} WHERE id = ?`,
        params
      )
      const [rows] = await pool.query(`SELECT * FROM pharmacies WHERE id = ?`, [id])
      res.json({ pharmacy: rows[0] })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Failed to update pharmacy' })
    }
  }
)

/** Super admin: soft-delete / deactivate */
router.delete(
  '/:pharmacyId',
  authRequired,
  requireRole('super_admin'),
  async (req, res) => {
    try {
      await pool.query(`UPDATE pharmacies SET is_active = 0 WHERE id = ?`, [
        req.params.pharmacyId,
      ])
      res.json({ ok: true })
    } catch (err) {
      res.status(500).json({ error: 'Failed to deactivate pharmacy' })
    }
  }
)

export default router
export { THEMES }

/** Authenticated: get one pharmacy by id */
router.get(
  '/id/:pharmacyId',
  authRequired,
  requireRole('super_admin', 'pharmacy_admin'),
  pharmacyScope,
  async (req, res) => {
    try {
      const id = req.params.pharmacyId
      if (req.user.role === 'pharmacy_admin' && req.user.pharmacy_id !== id) {
        return res.status(403).json({ error: 'Not allowed' })
      }
      const [rows] = await pool.query(`SELECT * FROM pharmacies WHERE id = ?`, [id])
      if (!rows[0]) return res.status(404).json({ error: 'Not found' })
      res.json({ pharmacy: rows[0] })
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch pharmacy' })
    }
  }
)
