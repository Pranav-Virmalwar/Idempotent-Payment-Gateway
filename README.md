# Durable payment API demo

An independent demonstration of a merchant-scoped idempotent charges API and an asynchronous worker with a fake payment processor. Requires Node.js 22.13 or newer with `node:sqlite` enabled. No external services or packages are needed.

Run `npm start` and `npm run worker` in separate terminals. Submit a charge:

```sh
curl -X POST http://127.0.0.1:3000/charges -H 'Content-Type: application/json' -H 'X-Merchant-Id: shop-a' -H 'Idempotency-Key: order-42' -d '{"amount":2500,"currency":"USD"}'
```

Amounts are in minor units. A new request returns 201, a replay returns 200 and the existing charge, and reuse of a key for different details returns 409. Poll `GET /charges/{id}` with the same merchant header. A charge is persisted as pending in the same transaction that reserves the key. Workers claim jobs with expiring leases and retry abandoned work. The simulated processor stores a unique charge ID so replay after a crash cannot create a second fake charge.

Run `npm test` for concurrent HTTP requests, merchant isolation, conflicting payloads, and process crashes before and after the fake processor records a charge.

This is a local demonstration, not a production payment system. The merchant header is not authenticated; the fake processor uses the same SQLite database and does not contact a payment provider. Real deployments need authenticated tenant identity, a provider that supports durable idempotency keys, secret management, reconciliation, monitoring, and a suitable production database. No real funds are moved.
