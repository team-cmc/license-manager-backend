-- Required for gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Companies — keyed directly by Keycloak group UUID
CREATE TABLE IF NOT EXISTS companies (
    kc_group_id VARCHAR(255) PRIMARY KEY,
    name        VARCHAR(255) NOT NULL,
    max_users   INTEGER DEFAULT 50,
    created_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. Products — one row per licensable product
CREATE TABLE IF NOT EXISTS products (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    identifier  VARCHAR(100) UNIQUE NOT NULL,
    name        VARCHAR(255) NOT NULL,
    description TEXT,
    created_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 3. License pool — how many seats a company has per product
CREATE TABLE IF NOT EXISTS company_licenses (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         VARCHAR(255) NOT NULL REFERENCES companies(kc_group_id) ON DELETE CASCADE,
    product_identifier VARCHAR(100) NOT NULL REFERENCES products(identifier) ON UPDATE CASCADE ON DELETE CASCADE,
    total_seats        INTEGER NOT NULL DEFAULT 0,
    is_floating        BOOLEAN DEFAULT FALSE,
    expiry_date        TIMESTAMP WITH TIME ZONE,
    updated_at         TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id, product_identifier)
);

-- 4. Active seat assignments — who currently holds which seat
CREATE TABLE IF NOT EXISTS user_assignments (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         VARCHAR(255) NOT NULL REFERENCES companies(kc_group_id) ON DELETE CASCADE,
    kc_user_id         VARCHAR(255),           -- NULL allowed for hardware/projector seats
    product_identifier VARCHAR(100) NOT NULL REFERENCES products(identifier) ON UPDATE CASCADE ON DELETE CASCADE,
    assigned_at        TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    last_heartbeat     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    is_active          BOOLEAN DEFAULT TRUE,
    session_guid       VARCHAR(255),           -- hardware UUID / device fingerprint
    is_offline_license BOOLEAN DEFAULT FALSE,
    expiry_date        TIMESTAMP WITH TIME ZONE
);

-- 5. Ghost roles — node-locked role present in Keycloak but without a matching assignment
--    Written by acquireLicense; cleaned up manually or by admin action.
CREATE TABLE IF NOT EXISTS ghost_roles (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kc_user_id         VARCHAR(255) NOT NULL,
    product_identifier VARCHAR(100) NOT NULL,
    company_id         VARCHAR(255) REFERENCES companies(kc_group_id) ON DELETE CASCADE,
    created_at         TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(kc_user_id, product_identifier)
);

-- ── Indexes ──────────────────────────────────────────────────────────────────

-- One active online assignment per user+product+company
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_user_product_company
    ON user_assignments (kc_user_id, product_identifier, company_id)
    WHERE kc_user_id IS NOT NULL;

-- One hardware assignment per device+product+company (offline license dedup)
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_hardware_product_company
    ON user_assignments (session_guid, product_identifier, company_id)
    WHERE session_guid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_assignments_user ON user_assignments(kc_user_id);
CREATE INDEX IF NOT EXISTS idx_assignments_active ON user_assignments(is_active);
