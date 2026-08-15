# ADR-017: One-time manager-approved device pairing

Status: Accepted

Date: 2026-11-06

## Decision

The manager client generates a cryptographically random 32-byte base64url pairing code and submits it through an authenticated, idempotent command with approved station IDs. The server stores only its SHA-256 hash and an expiry five minutes in the future. The plaintext code is shown in the manager interface but never returned by the API, persisted in a receipt, included in events, or logged.

An authenticated staff user in that outlet claims the code with a separately generated random display credential. The outlet authority lock and pairing row lock make consumption and enrollment atomic. Station scope comes from the approved pairing record; a claimant cannot choose arbitrary stations. Expired or used codes are rejected. A repeated command with the same key and credential recovers the same receipt.

The browser client retains the pairing command and generated credential in memory while retrying a lost response. It does not generate a new credential on each retry. Once enrolled, every kitchen mutation still needs both a valid staff session and an active, appropriately assigned device credential.

## Consequences

This is a high-entropy one-time code, not a guessable six-digit PIN or a permanent kitchen password. Production deployments must use HTTPS/WSS. Browser reload still requires reauthentication and a new pairing or supplied existing credential; durable identity and supported installed secure storage remain P1-C/P1-D gates. QR rendering can be added without changing this protocol. Expired pairing-row retention must be set with the operational retention policy.
