-- Additive: existing records and v1 clients remain readable.
ALTER TABLE devices ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);
ALTER TABLE devices ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE kitchen_ticket_items ADD COLUMN started_at timestamptz;
ALTER TABLE kitchen_ticket_items ADD COLUMN recalled_at timestamptz;
INSERT INTO permissions(code) VALUES ('kitchen.start'),('kitchen.recall') ON CONFLICT DO NOTHING;
-- Preserve existing cooks' preparation access; only existing managers receive recall by default.
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT tenant_id,role_id,'kitchen.start' FROM role_permissions WHERE permission='kitchen.bump' ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT p.tenant_id,p.role_id,'kitchen.recall' FROM role_permissions p
WHERE p.permission='kitchen.bump' AND EXISTS (
 SELECT 1 FROM role_permissions m WHERE m.tenant_id=p.tenant_id AND m.role_id=p.role_id AND m.permission='devices.manage'
) ON CONFLICT DO NOTHING;
