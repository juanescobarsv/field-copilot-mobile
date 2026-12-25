# Publish the demo (owner steps)

Nothing here has been run. The agent that wrote it cannot and did not touch Vercel, Neon, repository visibility or GitHub settings.

The repository and the demo are now public (https://field-copilot-mobile.vercel.app); this runbook records how the public demo was set up.

## 1. Read-only database role (Neon)

Run as the project owner against the demo database. The role can only read.

```sql
CREATE ROLE demo_reader LOGIN PASSWORD '<generate a long random password>';
GRANT CONNECT ON DATABASE neondb TO demo_reader;
GRANT USAGE ON SCHEMA public TO demo_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO demo_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO demo_reader;
ALTER ROLE demo_reader SET default_transaction_read_only = on;
REVOKE TEMP ON DATABASE neondb FROM PUBLIC;
```

Replace `neondb` with your database name. No INSERT, UPDATE, DELETE, CREATE or sequence privileges are granted. The `ALTER ROLE` line works through Neon's pooler; the app also sets `default_transaction_read_only` per connection, but the grants are the real control.

Check it (expect `permission denied` or `read-only transaction`):

```bash
psql "<demo_reader connection string>" -c "INSERT INTO work_orders (id,title,status,created_at,updated_at) VALUES ('x','x','open',0,0)"
```

## 2. Vercel environment (production)

Run migrations and seed once with the owner connection string, not the demo role:

```bash
DATABASE_URL=<owner url> pnpm --filter @field/api db:migrate && DATABASE_URL=<owner url> pnpm --filter @field/api db:seed
```

Then set these for Production (without `PUBLIC_DEMO=1` the function refuses to start, so a preview needs its own):

```bash
vercel env add PUBLIC_DEMO production        # value: 1
vercel env add DATABASE_URL production       # value: the demo_reader connection string
vercel env add DEMO_MODE production          # value: true
vercel env add AI_PROVIDER production        # value: replay
```

Do not set `ANTHROPIC_API_KEY_DEMO`. Remove it if present. Redeploy after changing env.

## 3. Shared rate limit backstop (Vercel firewall)

The app limiter is per function instance. Add a project firewall rule for `/api/*` (for example 60 requests per minute per IP, action: rate limit) in Project, Firewall.

## 4. Verify after deploy

```bash
curl -s https://<domain>/health                       # {"ok":true,"db":"ok","publicDemo":true}
curl -s -X POST https://<domain>/api/sync -d '{}' -H 'content-type: application/json'   # 403 {"error":"demo_read_only"}
```

Deep links must load on refresh, and an unknown path must show the app's own not-found page:

```bash
for p in /records /sync-log /records/wo-sample-03 /nope; do curl -s -o /dev/null -w "$p %{http_code}\n" https://<domain>$p; done   # 200 200 200 404
```

Open the site: the banner "Public demo: read-only, recorded data" must show.

## 5. Protection

Done: Deployment Protection is off for production and the repository is public.
