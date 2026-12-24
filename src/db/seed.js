import bcrypt from 'bcryptjs'
import { v4 as uuidv4 } from 'uuid'
import pool from './pool.js'
import dotenv from 'dotenv'

dotenv.config()

async function seed() {
  const conn = await pool.getConnection()
  try {
    console.log('Seeding...')

    // Super admin
    const superId = uuidv4()
    const superEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@uppharmacy.local'
    const superPass = process.env.SUPER_ADMIN_PASSWORD || 'ChangeMe@123'
    const hash = await bcrypt.hash(superPass, 10)

    await conn.query(
      `INSERT IGNORE INTO users (id, email, password_hash, role, name, is_active)
       VALUES (?, ?, ?, 'super_admin', 'Super Admin', 1)`,
      [superId, superEmail, hash]
    )

    // Demo pharmacy
    const pharmacyId = uuidv4()
    await conn.query(
      `INSERT IGNORE INTO pharmacies
       (id, slug, name, licence_number, licence_forms, licence_holder, premises_address,
        phone, email, gstin, is_hospital_pharmacy, website_url, theme, last_updated, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'classic', CURDATE(), 1)`,
      [
        pharmacyId,
        'arogya-medical',
        'Arogya Medical Store',
        'UP/DL/20/21/12345',
        'Form 20 & Form 21',
        'Rajesh Kumar Sharma',
        'Shop No. 12, Main Market, Civil Lines, Lucknow, Uttar Pradesh – 226001',
        '+91 98765 43210',
        'arogyamedical@email.com',
        '09ABCDE1234F1Z5',
        'http://localhost:5173/p/arogya-medical',
      ]
    )

    // Pharmacy admin
    const adminId = uuidv4()
    const adminHash = await bcrypt.hash('Admin@123', 10)
    await conn.query(
      `INSERT IGNORE INTO users (id, email, password_hash, role, pharmacy_id, name, is_active)
       VALUES (?, ?, ?, 'pharmacy_admin', ?, 'Pharmacy Admin', 1)`,
      [adminId, 'admin@arogya.local', adminHash, pharmacyId]
    )

    // Pharmacist
    const pharmId = uuidv4()
    await conn.query(
      `INSERT IGNORE INTO pharmacists (id, pharmacy_id, name, registration_number, qualification, is_primary)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [pharmId, pharmacyId, 'Dr. Priya Verma', 'UPPC/REG/2018/04567', 'B.Pharm']
    )

    // Sample stock
    const stocks = [
      ['Crocin Advance', 'Paracetamol', 'GSK', '15 tablets', '500 mg', 'CR2401', '2027-06', 120, 30, 18.5, 28],
      ['Augmentin 625', 'Amoxicillin + Clavulanic Acid', 'GSK', '10 tablets', '625 mg', 'AG2412', '2027-03', 45, 210, 145, 195],
      ['Allegra 120', 'Fexofenadine', 'Sanofi', '10 tablets', '120 mg', 'AL2388', '2026-11', 8, 185, 120, 170],
      ['Insulin Human', 'Insulin', 'Biocon', '10 ml vial', '40 IU/ml', 'IN2501', '2027-01', 20, 450, 310, 420],
      ['Dolo 650', 'Paracetamol', 'Micro Labs', '15 tablets', '650 mg', 'DL2490', '2027-08', 0, 32, 20, 30],
    ]

    for (const [brand, generic, mfr, pack, strength, batch, expiry, qty, mrp, ptr, ptc] of stocks) {
      await conn.query(
        `INSERT INTO stock_items
         (id, pharmacy_id, brand_name, generic_name, manufacturer, pack, strength, batch_no, expiry,
          quantity, mrp, ptr, ptc, in_stock)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          pharmacyId,
          brand,
          generic,
          mfr,
          pack,
          strength,
          batch,
          expiry,
          qty,
          mrp,
          ptr,
          ptc,
          qty > 0 ? 1 : 0,
        ]
      )
    }

    await conn.query(
      `INSERT IGNORE INTO settings (id, pharmacy_id, weekly_stock_note, contact_hours)
       VALUES (?, ?, ?, ?)`,
      [
        uuidv4(),
        pharmacyId,
        'Stock list updated weekly as per UP FSDA requirements.',
        'Mon–Sat 9:00 AM – 9:00 PM',
      ]
    )

    console.log('Seed completed.')
    console.log('Super Admin login:', superEmail, '/', superPass)
    console.log('Demo Pharmacy Admin:', 'admin@arogya.local', '/', 'Admin@123')
    console.log('Demo pharmacy slug: arogya-medical')
  } finally {
    conn.release()
    await pool.end()
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err)
  process.exit(1)
})
