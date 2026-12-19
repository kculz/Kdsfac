INSERT INTO permissions(code) VALUES ('outlets.create') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(tenant_id,role_id,permission)
SELECT r.tenant_id,r.id,'outlets.create'
FROM roles r
WHERE EXISTS(
 SELECT 1 FROM role_permissions p
 WHERE p.tenant_id=r.tenant_id AND p.role_id=r.id AND p.permission='orders.write'
)
AND EXISTS(
 SELECT 1 FROM role_permissions p
 WHERE p.tenant_id=r.tenant_id AND p.role_id=r.id AND p.permission='devices.manage'
)
AND EXISTS(
 SELECT 1 FROM role_permissions p
 WHERE p.tenant_id=r.tenant_id AND p.role_id=r.id AND p.permission='catalog.manage'
)
AND EXISTS(
 SELECT 1 FROM role_permissions p
 WHERE p.tenant_id=r.tenant_id AND p.role_id=r.id AND p.permission='staff.manage'
)
ON CONFLICT DO NOTHING;
