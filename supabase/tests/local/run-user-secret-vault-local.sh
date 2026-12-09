#!/usr/bin/env bash
# Runs the user secret vault migration and its regression test against a
# throwaway PostgreSQL 14+ database that has no Supabase extensions installed.
#
#   DATABASE_URL=postgresql://postgres@127.0.0.1:5432/vaulttest \
#     supabase/tests/local/run-user-secret-vault-local.sh
#
# The stubs file recreates only the Supabase-provided pieces the vault depends
# on (roles, auth.uid()/auth.role(), and the vault schema). It must never be
# applied to a real project.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to an empty PostgreSQL database}"
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$here/supabase-stubs.sql"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$root/migrations/20261209170000_user_secret_vault.sql"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$root/migrations/20261209173000_user_vault_permissions.sql"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$root/tests/user_secret_vault_regression.sql"
