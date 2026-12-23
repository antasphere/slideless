# Upgrade

Upgrading a self-hosted instance recreates the containers on a newer image;
data survives in the Docker volumes and migrations apply themselves at boot.
How you trigger it depends on how you installed.

**Checkout-based install** (`setup.sh`) — one command:

```bash
./update.sh            # = docker compose pull && docker compose up -d
```

An upgrade never turns deck pictures on by itself: an install made before
they were on by default keeps plain blocks on its cards until
`./scripts/images.sh on` (it checks that the browser's sandbox starts on the
host first; see [Deck images](install.md#deck-images)).

**Hostinger one-file install** — there is no checkout and no `update.sh`.
Redeploy the existing Docker Manager project from the template URL,
`https://deploy.slideless.antasphere.com/hostinger/docker-compose.yml`, which
always serves the current tested pin. Keep the project name and every named
volume. The full procedure, including the snapshot to take first, is in
[the Hostinger guide](hostinger.md#upgrading).

Data survives in the `pg_data` and `app_data` volumes. Migrations are
forward-only and additive-first; the booting replica applies them exactly
once under a Postgres advisory lock (concurrent replicas wait, then find
nothing left to do). `/readyz` stays 503 until the schema is current.

## Pinning versions

`latest` follows tagged releases. To pin, set in `.env`:

```bash
APP_IMAGE=ghcr.io/antasphere/slideless:1.2.3
RENDERER_IMAGE=ghcr.io/antasphere/slideless-renderer:1.2.3   # with deck pictures on
```

Tags published per release (a `vX.Y.Z` tag): `latest`, `X`, `X.Y`, `X.Y.Z`; every
push to `prod` publishes `next` and `sha-<commit>` for early testing.

## Rollback

Take a backup before upgrading (`BACKUP_PASSPHRASE=… ./scripts/backup.sh`; the
script refuses to run without the passphrase, [Backup and restore](../operations/backup-restore.md)).

When the bad version applied no migration, pinning the previous one is the whole
rollback:

```bash
# pin the previous version in .env, then
docker compose up -d
```

When it did apply one, the pin is not enough: the previous version sees a database
newer than itself and refuses it ([why](../operations/backup-restore.md#a-downgrade-is-refused-not-reported-as-current)).
The containers look healthy, `/readyz` stays 503, and
`docker compose logs app` says `database is AHEAD of this image`. Restore the backup
taken before the upgrade, with the previous version still pinned; what was written
since that backup is lost:

```bash
BACKUP_PASSPHRASE=… ./scripts/restore.sh <STAMP>   # the passphrase the backup was made with
```

**One migration can be stepped back without a restore**: the one that brings
the sign-in library to Better Auth 1.7 (`0058_better_auth_1_7`). It only adds tables
and columns, which 0.17.0 ignores, and it can run twice. This works for going back to
**0.17.0 only**: an older version does not know the migration before it either, so going
back further takes the backup. Pin 0.17.0 in `.env`, take a backup, stop the app and look at the
last migrations:

```bash
docker compose stop app
docker compose exec -T db psql -U slideless -d slideless -c \
  "SELECT id, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 3"
```

The first line must read `1798061674606`. If it reads anything else, stop here and
restore the backup. If it does, remove that one row and start 0.17.0:

```bash
docker compose exec -T db psql -U slideless -d slideless -c \
  "DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798061674606"   # DELETE 1
docker compose up -d
```

`/readyz` turns green, and accounts, sessions, API keys and connected apps carry on.
Leave the added tables and columns in place: the next upgrade runs the same
migration again and finds them there.

## Manual migrations (AUTO_MIGRATE=false)

Operators who gate DDL run the same image once as a one-off:

```bash
docker compose run --rm -e AUTO_MIGRATE=true app node dist/index.js & sleep 8 && docker compose stop app
docker compose up -d
```
