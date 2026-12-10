# The vault's rules

Two rules, both from him, on 2026-12-10. They hold for the vault screen, for every skill that reads
a stored secret, and for anything built later.

## 1. A key in the vault is authorised

> Anything in the vault is his, and the assistant uses it without asking. Added to the vault means
> authorised. The only thing that still needs a person is spending on an account that is not his.

Where this stands in the code: the value is handed out by `suly_service_vault_use_secret`, and the
migration `supabase/migrations/20261210100000_vault_use_without_asking.sql` makes the entry itself
the authority. When the entry's own allowed actions include the action being asked for, the use goes
through on the entry's ceiling alone, with no grant and no question. The permission flow is kept for
the two cases it was built for: an entry that declares no actions, and a use outside what the entry
declares. In both of those an explicit grant is still the only way in, and its own ceiling still
applies.

What this rule does not authorise: spending money on an account that is not his. That one case still
goes to a person.

## 2. Duplicates

- **Same service, same account.** One live key. A second deposit for it takes from the same
  allowance and helps nothing, so it is marked as a duplicate of the first: never counted, never
  offered.
- **Same service, different account.** All of them live, ranked, and the rotation between them is
  the feature. This is how he gets more allowance; it is not a mess to clean up.

Where this lives: `apps/mobile/src/features/vault/vault-copy.ts`, `splitDeposits` for deposits
(keyed on service + account). One limit is worth knowing: `user_vault_entries` stores `slot_key`,
`label` and `description` but no service and no account, so a stored key cannot be ranked or rotated
against another key for the same service until those two facts are on the entry. That needs a
migration before any consumer can rotate.
