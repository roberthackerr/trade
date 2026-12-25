# ARX · MGA

The FX quotes and conversion desk are indicative only. They do not execute currency exchanges or payments.

## MGA wallet setup

1. Apply the D1 migrations before deploying. This creates the wallet tables and the authentication rate-limit table:

   ```sh
   NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection" npm exec cf -- d1 migrations apply 70841678-a186-46be-9e1c-f5ea58ebb35f
   ```

2. Set a strong, unique admin secret (at least 32 characters) as a Cloudflare Worker secret:
   Set it in the Cloudflare dashboard under **Workers & Pages → new-project → Settings → Variables and Secrets**. Do not add this secret to `wrangler.toml`, source control, or client-side configuration.

3. Deploy with the DNS options required in this environment:

   ```sh
   NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection" npm run deploy
   ```

4. Open `/admin`. Sign in with the admin secret, then configure the merchant number and display name for each supported Mobile Money operator. Deposit requests remain unavailable for an operator until its merchant number is set.

5. Users can register at `/wallet` and submit deposit or withdrawal requests. Deposits are credited only after manual verification. Withdrawal amounts are reserved when requested; rejecting a withdrawal refunds the reserved amount. Mark a withdrawal as paid only after completing the transfer outside this application.

## Authentication

- Passwords are stored as salted PBKDF2-SHA-256 hashes. New accounts use 310,000 iterations; older accounts are upgraded after a successful login.
- User and admin login attempts are rate limited by hashed IP and identity keys. Rate-limit records do not store email addresses or IP addresses in clear text.
- Sessions use random tokens stored as SHA-256 hashes in D1 and are sent in HttpOnly, SameSite=Lax cookies scoped to `/`.
- Password recovery by email is not enabled because this deployment has no mail delivery provider configured.

The migration defaults are a 1,000 Ar minimum deposit, a 10,000,000 Ar maximum deposit, a 5,000 Ar minimum withdrawal, and a 2% withdrawal fee. These limits can be changed from the admin page. No merchant numbers are included in the repository.
