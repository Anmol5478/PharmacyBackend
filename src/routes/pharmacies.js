import { Router } from 'express'
import { v4 as uuidv4 } from 'uuid'
import bcrypt from 'bcryptjs'
import pool from '../db/pool.js'
import { authRequired, requireRole, pharmacyScope } from '../middleware/auth.js'

const router = Router()

const THEMES = ['theme1', 'theme2', 'theme3', 'theme4', 'classic', 'modern', 'green', 'corporate']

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

/** Public: resolve by custom domain or subdomain host header */
router.get('/public/by-domain', async (req, res) => {
  try {
    const host = (req.query.host || req.headers.host || '').split(':')[0].toLowerCase()
    if (!host) return res.status(400).json({ error: 'host required' })
    // pharmacy_domains table may not exist until migration
    try {
      const [dom] = await pool.query(
        `SELECT pharmacy_id FROM pharmacy_domains WHERE domain = ? LIMIT 1`,
        [host]
      )
      if (dom[0]) {
        const [ph] = await pool.query(
          `SELECT slug FROM pharmacies WHERE id = ? AND is_active = 1`,
          [dom[0].pharmacy_id]
        )
        if (ph[0]) return res.json({ slug: ph[0].slug })
      }
    } catch (e) {
      console.warn('pharmacy_domains lookup skipped:', e.message)
    }
    // Fallback: first label as slug (e.g. arogya.pharmist.in → arogya)
    const parts = host.split('.')
    if (parts.length >= 2) {
      const maybeSlug = parts[0]
      const [ph] = await pool.query(
        `SELECT slug FROM pharmacies WHERE slug = ? AND is_active = 1`,
        [maybeSlug]
      )
      if (ph[0]) return res.json({ slug: ph[0].slug })
    }
    res.status(404).json({ error: 'No pharmacy for this domain' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Domain lookup failed', detail: err.message })
  }
})

/** Public: full pharmacy site data by slug – never exposes purchase prices or private fields.
 *  Defensive queries so the endpoint works even before the v1.1 migration has been applied.
 */
router.get('/public/:slug', async (req, res) => {
  try {
    const [phRows] = await pool.query(
      `SELECT * FROM pharmacies WHERE slug = ? AND is_active = 1 LIMIT 1`,
      [req.params.slug]
    )
    if (!phRows[0]) return res.status(404).json({ error: 'Pharmacy not found' })
    const pharmacy = phRows[0]

    // Pharmacists: is_active column may not exist until migration
    let pharmacists = []
    try {
      const [rows] = await pool.query(
        `SELECT id, name, registration_number, qualification, photo_url, is_primary
         FROM pharmacists WHERE pharmacy_id = ? AND (is_active = 1 OR is_active IS NULL)
         ORDER BY is_primary DESC, name`,
        [pharmacy.id]
      )
      pharmacists = rows
    } catch {
      const [rows] = await pool.query(
        `SELECT id, name, registration_number, qualification, photo_url, is_primary
         FROM pharmacists WHERE pharmacy_id = ? ORDER BY is_primary DESC, name`,
        [pharmacy.id]
      )
      pharmacists = rows
    }

    // Settings: public_show_* columns may not exist until migration
    let settings = {}
    try {
      const [settingsRows] = await pool.query(
        `SELECT weekly_stock_note, disclosure_text, contact_hours, extra_json,
                public_show_mrp, public_show_ptr, public_show_ptc, public_show_quantity
         FROM settings WHERE pharmacy_id = ? LIMIT 1`,
        [pharmacy.id]
      )
      settings = settingsRows[0] || {}
    } catch {
      try {
        const [settingsRows] = await pool.query(
          `SELECT weekly_stock_note, disclosure_text, contact_hours, extra_json
           FROM settings WHERE pharmacy_id = ? LIMIT 1`,
          [pharmacy.id]
        )
        settings = settingsRows[0] || {}
      } catch (e2) {
        console.warn('settings query failed', e2.message)
        settings = {}
      }
    }

    const [stock] = await pool.query(
      `SELECT id, brand_name AS brandName, generic_name AS genericName, manufacturer,
              pack, strength, batch_no AS batchNo, expiry, quantity, mrp, ptr, ptc,
              in_stock AS inStock
       FROM stock_items
       WHERE pharmacy_id = ? AND in_stock = 1 AND quantity > 0
       ORDER BY sort_order, brand_name`,
      [pharmacy.id]
    )

    // Default: show quantity + MRP; hide PTR/PTC unless explicitly enabled
    const showQty = settings.public_show_quantity !== 0
    const showMrp = settings.public_show_mrp !== 0
    const showPtr = settings.public_show_ptr === 1
    const showPtc = settings.public_show_ptc === 1

    const publicStock = stock.map((s) => {
      const item = {
        id: s.id,
        brandName: s.brandName,
        genericName: s.genericName,
        manufacturer: s.manufacturer,
        pack: s.pack,
        strength: s.strength,
        batchNo: s.batchNo,
        expiry: s.expiry,
        inStock: !!s.inStock,
      }
      if (showQty) item.quantity = s.quantity
      if (showMrp && s.mrp != null) item.mrp = s.mrp
      if (showPtr && s.ptr != null) item.ptr = s.ptr
      if (showPtc && s.ptc != null) item.ptc = s.ptc
      return item
    })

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
        seoTitle: pharmacy.seo_title || null,
        seoDescription: pharmacy.seo_description || null,
      },
      pharmacists,
      stock: publicStock,
      settings: {
        weeklyStockNote: settings.weekly_stock_note || null,
        disclosureText: settings.disclosure_text || null,
        contactHours: settings.contact_hours || null,
        extra: settings.extra_json || null,
      },
    })
  } catch (err) {
    console.error('GET /pharmacies/public/:slug failed:', err)
    res.status(500).json({ error: 'Failed to load pharmacy site', detail: err.message })
  }
})

/** Super admin: list all pharmacies */
router.get(
  '/',
  authRequired,
  requireRole('super_admin'),
  async (_req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT * FROM pharmacies ORDER BY created_at DESC`
      )
      res.json({ pharmacies: rows })
    } catch (err) {
      res.status(500).json({ error: 'Failed to list pharmacies' })
    }
  }
)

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

/** Super admin: create pharmacy (+ optional admin user + primary domain) */
router.post(
  '/',
  authRequired,
  requireRole('super_admin'),
  async (req, res) => {
    const conn = await pool.getConnection()
    try {
      const b = req.body || {}
      if (!b.name || !b.slug) {
        return res.status(400).json({ error: 'name and slug are required' })
      }
      const slug = String(b.slug)
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
      const id = uuidv4()
      await conn.beginTransaction()
      await conn.query(
        `INSERT INTO pharmacies
         (id, slug, name, licence_number, licence_forms, licence_holder, premises_address,
          phone, email, gstin, is_hospital_pharmacy, website_url, theme, logo_url, is_active,
          subscription_status, subscription_plan, subscription_starts_at, subscription_expires_at,
          grace_days, last_updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, CURDATE())`,
        [
          id,
          slug,
          b.name,
          b.licence_number || b.licenceNumber || null,
          b.licence_forms || b.licenceForms || null,
          b.licence_holder || b.licenceHolder || null,
          b.premises_address || b.premisesAddress || null,
          b.phone || null,
          b.email || null,
          b.gstin || null,
          b.is_hospital_pharmacy || b.isHospitalPharmacy ? 1 : 0,
          b.website_url || b.websiteUrl || null,
          THEMES.includes(b.theme) ? b.theme : 'theme1',
          b.logo_url || b.logoUrl || null,
          b.subscription_status || 'trial',
          b.subscription_plan || 'basic',
          b.subscription_starts_at || null,
          b.subscription_expires_at || null,
          b.grace_days != null ? Number(b.grace_days) : 7,
        ]
      )
      await conn.query(
        `INSERT INTO settings (id, pharmacy_id, weekly_stock_note, contact_hours)
         VALUES (?, ?, ?, ?)`,
        [
          uuidv4(),
          id,
          'Stock list updated weekly as per applicable disclosure requirements.',
          b.contact_hours || 'Mon–Sat 9:00 AM – 9:00 PM',
        ]
      )
      if (b.domain) {
        await conn.query(
          `INSERT INTO pharmacy_domains (id, pharmacy_id, domain, is_primary, is_verified)
           VALUES (?, ?, ?, 1, 0)`,
          [uuidv4(), id, String(b.domain).toLowerCase()]
        )
      }
      let adminUser = null
      if (b.admin_email && b.admin_password) {
        const userId = uuidv4()
        const hash = await bcrypt.hash(b.admin_password, 10)
        await conn.query(
          `INSERT INTO users (id, email, password_hash, role, pharmacy_id, name, is_active)
           VALUES (?, ?, ?, 'pharmacy_admin', ?, ?, 1)`,
          [userId, b.admin_email, hash, id, b.admin_name || b.name + ' Admin']
        )
        adminUser = { id: userId, email: b.admin_email }
      }
      await conn.commit()
      const [rows] = await pool.query(`SELECT * FROM pharmacies WHERE id = ?`, [id])
      res.status(201).json({ pharmacy: rows[0], adminUser })
    } catch (err) {
      await conn.rollback()
      console.error(err)
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Slug or domain already exists' })
      }
      res.status(500).json({ error: 'Failed to create pharmacy' })
    } finally {
      conn.release()
    }
  }
)

/** Update pharmacy (super or own pharmacy admin) */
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
        'licence_issue_date',
        'licence_valid_until',
        'premises_address',
        'phone',
        'email',
        'gstin',
        'is_hospital_pharmacy',
        'website_url',
        'logo_url',
        'seo_title',
        'seo_description',
      ]
      // Only super_admin can change theme, activation & subscription
      if (req.user.role === 'super_admin') {
        fields.push(
          'theme',
          'is_active',
          'subscription_status',
          'subscription_plan',
          'subscription_starts_at',
          'subscription_expires_at',
          'grace_days'
        )
      }
      const updates = []
      const params = []
      for (const f of fields) {
        if (req.body[f] !== undefined) {
          updates.push(`${f} = ?`)
          let val = req.body[f]
          if (f === 'is_hospital_pharmacy' || f === 'is_active') val = val ? 1 : 0
          if (f === 'theme' && !THEMES.includes(val)) val = 'theme1'
          if (f === 'grace_days') val = Number(val)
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
      await pool.query(`UPDATE pharmacies SET is_active = 0, subscription_status = 'suspended' WHERE id = ?`, [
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
