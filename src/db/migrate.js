import pool from './pool.js'

/**
 * Migration strategy:
 * - CREATE TABLE IF NOT EXISTS for all core tables (idempotent)
 * - Preserve existing stock_items for backward compatibility & public site
 * - Add medicines + medicine_batches + stock_transactions for proper inventory
 * - Add domains, subscriptions, suppliers, audit_logs foundations
 * - Safe ALTER statements that ignore "already exists" errors
 */

const statements = [
  // ─── Users ───────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS users (
    id CHAR(36) PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('super_admin','pharmacy_admin','pharmacist','billing_operator','inventory_manager','purchase_manager','auditor') NOT NULL DEFAULT 'pharmacy_admin',
    pharmacy_id CHAR(36) NULL,
    name VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    last_login_at TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_users_pharmacy (pharmacy_id),
    INDEX idx_users_role (role)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Pharmacies ──────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS pharmacies (
    id CHAR(36) PRIMARY KEY,
    slug VARCHAR(120) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    licence_number VARCHAR(100) NULL,
    licence_forms VARCHAR(120) NULL,
    licence_holder VARCHAR(255) NULL,
    licence_issue_date DATE NULL,
    licence_valid_until DATE NULL,
    premises_address TEXT NULL,
    phone VARCHAR(40) NULL,
    email VARCHAR(255) NULL,
    gstin VARCHAR(30) NULL,
    is_hospital_pharmacy TINYINT(1) NOT NULL DEFAULT 0,
    website_url VARCHAR(500) NULL,
    theme VARCHAR(40) NOT NULL DEFAULT 'classic',
    logo_url VARCHAR(500) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    subscription_status ENUM('trial','active','grace','expired','suspended') NOT NULL DEFAULT 'trial',
    subscription_plan VARCHAR(60) NULL DEFAULT 'basic',
    subscription_starts_at DATE NULL,
    subscription_expires_at DATE NULL,
    grace_days INT NOT NULL DEFAULT 7,
    last_updated DATE NULL,
    seo_title VARCHAR(255) NULL,
    seo_description TEXT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_pharmacies_slug (slug),
    INDEX idx_pharmacies_active (is_active),
    INDEX idx_pharmacies_sub (subscription_status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Pharmacy domains / subdomains ───────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS pharmacy_domains (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    domain VARCHAR(255) NOT NULL,
    is_primary TINYINT(1) NOT NULL DEFAULT 0,
    is_verified TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_domain (domain),
    INDEX idx_domain_pharmacy (pharmacy_id),
    CONSTRAINT fk_domains_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Pharmacists ─────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS pharmacists (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    name VARCHAR(255) NOT NULL,
    registration_number VARCHAR(100) NULL,
    qualification VARCHAR(120) NULL,
    photo_url TEXT NULL,
    is_primary TINYINT(1) NOT NULL DEFAULT 1,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_pharmacists_pharmacy (pharmacy_id),
    CONSTRAINT fk_pharmacists_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Legacy stock_items (kept for public site + backward compat) ─────────
  `CREATE TABLE IF NOT EXISTS stock_items (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    brand_name VARCHAR(255) NOT NULL,
    generic_name VARCHAR(255) NULL,
    manufacturer VARCHAR(255) NULL,
    pack VARCHAR(100) NULL,
    strength VARCHAR(80) NULL,
    batch_no VARCHAR(80) NULL,
    expiry VARCHAR(20) NULL,
    quantity INT NOT NULL DEFAULT 0,
    mrp DECIMAL(12,2) NULL,
    ptr DECIMAL(12,2) NULL,
    ptc DECIMAL(12,2) NULL,
    in_stock TINYINT(1) NOT NULL DEFAULT 1,
    sort_order INT NOT NULL DEFAULT 0,
    medicine_id CHAR(36) NULL,
    batch_id CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_stock_pharmacy (pharmacy_id),
    INDEX idx_stock_in_stock (in_stock),
    INDEX idx_stock_medicine (medicine_id),
    CONSTRAINT fk_stock_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Medicine catalogue (pharmacy-scoped) ────────────────────────────────
  `CREATE TABLE IF NOT EXISTS medicines (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    brand_name VARCHAR(255) NOT NULL,
    generic_name VARCHAR(255) NULL,
    manufacturer VARCHAR(255) NULL,
    composition TEXT NULL,
    strength VARCHAR(80) NULL,
    dosage_form VARCHAR(80) NULL,
    pack_size VARCHAR(100) NULL,
    unit_of_measure VARCHAR(40) NULL DEFAULT 'unit',
    hsn_code VARCHAR(20) NULL,
    gst_rate DECIMAL(5,2) NULL DEFAULT 12.00,
    schedule_class ENUM('OTC','H','H1','X','OTHER') NOT NULL DEFAULT 'OTC',
    barcode VARCHAR(64) NULL,
    min_stock_threshold INT NOT NULL DEFAULT 10,
    requires_prescription TINYINT(1) NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_med_pharmacy (pharmacy_id),
    INDEX idx_med_brand (pharmacy_id, brand_name),
    INDEX idx_med_generic (pharmacy_id, generic_name),
    INDEX idx_med_barcode (pharmacy_id, barcode),
    CONSTRAINT fk_med_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Batch inventory ─────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS medicine_batches (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    medicine_id CHAR(36) NOT NULL,
    batch_number VARCHAR(80) NOT NULL,
    manufacturing_date DATE NULL,
    expiry_date DATE NOT NULL,
    purchase_price DECIMAL(12,2) NULL,
    ptr DECIMAL(12,2) NULL,
    ptc DECIMAL(12,2) NULL,
    mrp DECIMAL(12,2) NULL,
    gst_rate DECIMAL(5,2) NULL,
    purchased_qty INT NOT NULL DEFAULT 0,
    available_qty INT NOT NULL DEFAULT 0,
    free_qty INT NOT NULL DEFAULT 0,
    supplier_id CHAR(36) NULL,
    storage_location VARCHAR(120) NULL DEFAULT 'main',
    status ENUM('active','quarantined','expired','recalled','damaged','sold_out') NOT NULL DEFAULT 'active',
    purchase_item_id CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_batch (pharmacy_id, medicine_id, batch_number),
    INDEX idx_batch_pharmacy (pharmacy_id),
    INDEX idx_batch_medicine (medicine_id),
    INDEX idx_batch_expiry (pharmacy_id, expiry_date),
    INDEX idx_batch_status (pharmacy_id, status),
    CONSTRAINT fk_batch_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE,
    CONSTRAINT fk_batch_medicine FOREIGN KEY (medicine_id) REFERENCES medicines(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Stock transactions (ledger – never hard-delete financial history) ───
  `CREATE TABLE IF NOT EXISTS stock_transactions (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    medicine_id CHAR(36) NULL,
    batch_id CHAR(36) NULL,
    transaction_type ENUM(
      'purchase','purchase_return','sale','sale_return',
      'adjustment','transfer','damage','expiry','quarantine','opening'
    ) NOT NULL,
    quantity_change INT NOT NULL,
    quantity_before INT NULL,
    quantity_after INT NULL,
    reference_type VARCHAR(40) NULL,
    reference_id CHAR(36) NULL,
    notes TEXT NULL,
    created_by CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_stx_pharmacy (pharmacy_id),
    INDEX idx_stx_batch (batch_id),
    INDEX idx_stx_type (pharmacy_id, transaction_type),
    INDEX idx_stx_created (pharmacy_id, created_at),
    CONSTRAINT fk_stx_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Suppliers ───────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS suppliers (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    company_name VARCHAR(255) NOT NULL,
    contact_person VARCHAR(255) NULL,
    phone VARCHAR(40) NULL,
    email VARCHAR(255) NULL,
    address TEXT NULL,
    gstin VARCHAR(30) NULL,
    drug_licence VARCHAR(100) NULL,
    payment_terms VARCHAR(120) NULL,
    opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    current_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_sup_pharmacy (pharmacy_id),
    CONSTRAINT fk_sup_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Purchase invoices (header) ──────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS purchase_invoices (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    supplier_id CHAR(36) NOT NULL,
    invoice_number VARCHAR(80) NOT NULL,
    invoice_date DATE NOT NULL,
    total_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    discount_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    tax_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    net_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    payment_status ENUM('unpaid','partial','paid') NOT NULL DEFAULT 'unpaid',
    paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    notes TEXT NULL,
    created_by CHAR(36) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_purchase_inv (pharmacy_id, supplier_id, invoice_number),
    INDEX idx_pi_pharmacy (pharmacy_id),
    INDEX idx_pi_supplier (supplier_id),
    CONSTRAINT fk_pi_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE,
    CONSTRAINT fk_pi_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Purchase items ──────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS purchase_items (
    id CHAR(36) PRIMARY KEY,
    purchase_invoice_id CHAR(36) NOT NULL,
    pharmacy_id CHAR(36) NOT NULL,
    medicine_id CHAR(36) NOT NULL,
    batch_id CHAR(36) NULL,
    batch_number VARCHAR(80) NOT NULL,
    expiry_date DATE NOT NULL,
    quantity INT NOT NULL,
    free_quantity INT NOT NULL DEFAULT 0,
    purchase_price DECIMAL(12,2) NOT NULL,
    ptr DECIMAL(12,2) NULL,
    ptc DECIMAL(12,2) NULL,
    mrp DECIMAL(12,2) NULL,
    discount_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
    gst_rate DECIMAL(5,2) NULL,
    line_total DECIMAL(14,2) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_pitem_inv (purchase_invoice_id),
    INDEX idx_pitem_pharmacy (pharmacy_id),
    CONSTRAINT fk_pitem_inv FOREIGN KEY (purchase_invoice_id) REFERENCES purchase_invoices(id) ON DELETE CASCADE,
    CONSTRAINT fk_pitem_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Settings ────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS settings (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL UNIQUE,
    weekly_stock_note TEXT NULL,
    disclosure_text TEXT NULL,
    contact_hours VARCHAR(255) NULL,
    expiry_alert_days INT NOT NULL DEFAULT 90,
    low_stock_threshold_default INT NOT NULL DEFAULT 10,
    enable_hospital_features TINYINT(1) NOT NULL DEFAULT 0,
    public_show_mrp TINYINT(1) NOT NULL DEFAULT 1,
    public_show_ptr TINYINT(1) NOT NULL DEFAULT 0,
    public_show_ptc TINYINT(1) NOT NULL DEFAULT 0,
    public_show_quantity TINYINT(1) NOT NULL DEFAULT 1,
    extra_json JSON NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_settings_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  // ─── Audit logs ──────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NULL,
    user_id CHAR(36) NULL,
    action VARCHAR(80) NOT NULL,
    entity_type VARCHAR(80) NULL,
    entity_id CHAR(36) NULL,
    previous_value JSON NULL,
    new_value JSON NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(500) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_pharmacy (pharmacy_id),
    INDEX idx_audit_user (user_id),
    INDEX idx_audit_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
]

async function safeAlter(conn, sql) {
  try {
    await conn.query(sql)
  } catch (e) {
    // Ignore duplicate column / key / constraint errors
    if (
      e.code === 'ER_DUP_FIELDNAME' ||
      e.code === 'ER_DUP_KEYNAME' ||
      e.code === 'ER_CANT_DROP_FIELD_OR_KEY' ||
      e.errno === 1060 ||
      e.errno === 1061 ||
      e.errno === 1091 ||
      e.errno === 1826
    ) {
      return
    }
    // FK already exists
    if (String(e.message || '').includes('Duplicate') || String(e.message || '').includes('already exists')) {
      return
    }
    console.warn('ALTER warning:', e.message)
  }
}

async function migrate() {
  const conn = await pool.getConnection()
  try {
    console.log('Running migrations...')
    for (const sql of statements) {
      await conn.query(sql)
    }

    // Soft FK for users.pharmacy_id
    await safeAlter(
      conn,
      `ALTER TABLE users ADD CONSTRAINT fk_users_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE SET NULL`
    )

    // Expand role enum if table already existed with old enum
    await safeAlter(
      conn,
      `ALTER TABLE users MODIFY COLUMN role ENUM('super_admin','pharmacy_admin','pharmacist','billing_operator','inventory_manager','purchase_manager','auditor') NOT NULL DEFAULT 'pharmacy_admin'`
    )

    // Add new pharmacy columns if missing
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN licence_issue_date DATE NULL`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN licence_valid_until DATE NULL`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN subscription_status ENUM('trial','active','grace','expired','suspended') NOT NULL DEFAULT 'trial'`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN subscription_plan VARCHAR(60) NULL DEFAULT 'basic'`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN subscription_starts_at DATE NULL`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN subscription_expires_at DATE NULL`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN grace_days INT NOT NULL DEFAULT 7`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN seo_title VARCHAR(255) NULL`)
    await safeAlter(conn, `ALTER TABLE pharmacies ADD COLUMN seo_description TEXT NULL`)

    // Link legacy stock to medicines/batches
    await safeAlter(conn, `ALTER TABLE stock_items ADD COLUMN medicine_id CHAR(36) NULL`)
    await safeAlter(conn, `ALTER TABLE stock_items ADD COLUMN batch_id CHAR(36) NULL`)
    await safeAlter(conn, `ALTER TABLE stock_items ADD INDEX idx_stock_medicine (medicine_id)`)

    // Settings extras
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN expiry_alert_days INT NOT NULL DEFAULT 90`)
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN low_stock_threshold_default INT NOT NULL DEFAULT 10`)
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN enable_hospital_features TINYINT(1) NOT NULL DEFAULT 0`)
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN public_show_mrp TINYINT(1) NOT NULL DEFAULT 1`)
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN public_show_ptr TINYINT(1) NOT NULL DEFAULT 0`)
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN public_show_ptc TINYINT(1) NOT NULL DEFAULT 0`)
    await safeAlter(conn, `ALTER TABLE settings ADD COLUMN public_show_quantity TINYINT(1) NOT NULL DEFAULT 1`)

    // Pharmacists active flag
    await safeAlter(conn, `ALTER TABLE pharmacists ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1`)

    console.log('Migrations completed successfully.')
  } finally {
    conn.release()
    await pool.end()
  }
}

migrate().catch((err) => {
  console.error('Migration failed:', err)
  process.exit(1)
})
