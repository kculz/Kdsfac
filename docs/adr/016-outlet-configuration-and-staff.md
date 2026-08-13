# ADR-016: Scoped outlet configuration and staff bundles

Status: Accepted

Date: 2026-11-06

## Decision

Managers configure stations and current/archived menu items through versioned commands. Routing validates station ownership through its exported service. Catalog edits never update already purchased order lines or their station snapshots. New order lines use current active catalog records; saving an amended draft explicitly reprices its replacement lines.

Permissions remain the authorization unit. `routing.manage`, `catalog.manage`, `staff.manage`, `orders.amend` and `orders.cancel` are added in migration 003. Existing roles receive these only when they already hold both devices.manage and orders.write. New seeded owners receive the complete bundle. Staff creation offers cashier, cook and kitchen-manager bundles, but the creator must hold every permission in the chosen bundle. Creating an account never silently reuses or changes another account with the same tenant-scoped email.

Outlet selection lists only the user's assigned outlets. Switching validates membership, revokes the previous session and issues fresh outlet-scoped tokens. The client clears its previous device binding and rejects late responses from the previous scope.

## Consequences

A provisioned tenant owner can configure a new outlet entirely through the UI. Tenant signup, staff password reset, staff revocation, custom permission editing and cross-outlet staff linking are separate administrative workflows, not implicit side effects of this phase. Deploy migration 003 before the updated server and client. Initial owner provisioning still uses the development seed or an authorized provisioning process.
