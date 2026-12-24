import pool from './pool.js'

const statements = [
  `CREATE TABLE IF NOT EXISTS users (
    id CHAR(36) PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('super_admin','pharmacy_admin') NOT NULL DEFAULT 'pharmacy_admin',
    pharmacy_id CHAR(36) NULL,
    name VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_users_pharmacy (pharmacy_id),
    INDEX idx_users_role (role)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS pharmacies (
    id CHAR(36) PRIMARY KEY,
    slug VARCHAR(120) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    licence_number VARCHAR(100) NULL,
    licence_forms VARCHAR(120) NULL,
    licence_holder VARCHAR(255) NULL,
    premises_address TEXT NULL,
    phone VARCHAR(40) NULL,
    email VARCHAR(255) NULL,
    gstin VARCHAR(30) NULL,
    is_hospital_pharmacy TINYINT(1) NOT NULL DEFAULT 0,
    website_url VARCHAR(500) NULL,
    theme VARCHAR(40) NOT NULL DEFAULT 'classic',
    logo_url VARCHAR(500) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    last_updated DATE NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_pharmacies_slug (slug),
    INDEX idx_pharmacies_active (is_active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS pharmacists (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL,
    name VARCHAR(255) NOT NULL,
    registration_number VARCHAR(100) NULL,
    qualification VARCHAR(120) NULL,
    photo_url TEXT NULL,
    is_primary TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_pharmacists_pharmacy (pharmacy_id),
    CONSTRAINT fk_pharmacists_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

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
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_stock_pharmacy (pharmacy_id),
    INDEX idx_stock_in_stock (in_stock),
    CONSTRAINT fk_stock_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS settings (
    id CHAR(36) PRIMARY KEY,
    pharmacy_id CHAR(36) NOT NULL UNIQUE,
    weekly_stock_note TEXT NULL,
    disclosure_text TEXT NULL,
    contact_hours VARCHAR(255) NULL,
    extra_json JSON NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_settings_pharmacy FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
]

async function migrate() {
  const conn = await pool.getConnection()
  try {
    console.log('Running migrations...')
    for (const sql of statements) {
      await conn.query(sql)
    }
    // Soft FK for users.pharmacy_id (added after pharmacies exists)
    try {
      await conn.query(`
        ALTER TABLE users
        ADD CONSTRAINT fk_users_pharmacy
        FOREIGN KEY (pharmacy_id) REFERENCES pharmacies(id) ON DELETE SET NULL
      `)
    } catch (e) {
      // already exists – ignore
    }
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
