-- ─────────────────────────────────────────────────────────────────────────────
-- Demo seed data for the License Manager quickstart.
--
-- DemoCompany UUID (11111111-2222-3333-4444-555555555555) matches the group
-- defined in keycloak/realm-demo.json so no manual UUID lookup is needed.
--
-- Product identifiers (reqProduct / optProduct) match the sample blueprint
-- included with the BasicIntegration sample scene.
-- ─────────────────────────────────────────────────────────────────────────────

-- Products
INSERT INTO products (identifier, name, description) VALUES
  ('reqProduct', 'Core Product',    'Mandatory base product — required for application access'),
  ('optProduct', 'Optional Add-on', 'Optional feature module')
ON CONFLICT (identifier) DO NOTHING;

-- Demo company — UUID must match keycloak/realm-demo.json DemoCompany group id
INSERT INTO companies (kc_group_id, name, max_users) VALUES
  ('11111111-2222-3333-4444-555555555555', 'DemoCompany', 50)
ON CONFLICT (kc_group_id) DO NOTHING;

-- Floating seat licenses: 10 seats each, no expiry
INSERT INTO company_licenses (company_id, product_identifier, total_seats, is_floating) VALUES
  ('11111111-2222-3333-4444-555555555555', 'reqProduct', 10, true),
  ('11111111-2222-3333-4444-555555555555', 'optProduct',  10, true)
ON CONFLICT (company_id, product_identifier) DO NOTHING;
