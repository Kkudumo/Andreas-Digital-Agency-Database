# Staff onboarding and original-document filing

## Scope and current release status

This upgrade extends existing ADA Core staff, project, document, storage and audit mechanisms. It does not create another organization or data store. Deployment is held for controlled staging/production acceptance.

### User administration
1. An authorized administrator creates a named staff record in **Staff → Add staff** using the individual's verified work address and real position/division. The record is invited, with no linked login.
2. The authorized identity-provider administrator invites the exact work address in Supabase Authentication. The person accepts and sets their own password at /auth/accept-invite; no shared credentials. The invitation email template must supply the one-time code ({{ .Token }}) and a link to that page, not a password. Configure and verify the template only in authorized staging before any live change.
3. On the staff member's page, the authorized role administrator selects a job-appropriate role and explicit division; the role grant requires a reason and an authenticated AAL2 session. Organizational scope is exceptional.
4. Activate the verified matching login from the staff page. The existing `link_staff_account` command now rejects unconfirmed, mismatched, previously linked or ineligible identities, and requires AAL2. Direct API writes cannot change linked identity or activate an unlinked profile. Existing anti-escalation, audit and last-administrator guards remain.
5. Staff sign in with their separate identity and authenticator. Suspend and restore access through the same page. Suspension is enforced by the database on subsequent queries, not just the UI. Do not delete records or share passwords. Session/token revocation and signed URL expiration remain separate controls.

**Hosted acceptance:** Confirm email confirmation is enabled (otherwise Auth can mark an unverified address confirmed), public signup is disabled or tightly controlled, invitation redirect and SMTP are correct, actual invitation-code delivery, acceptance and password setup function, and new users enroll MFA. Verify separate CEO, administration, finance and division staff with named accounts. No real or fictional new accounts were created during development. Staff names, emails and scopes must reflect actual hires and approvals. Keep administrator ownership and at least one independent active executive. See https://supabase.com/docs/guides/auth/users and https://supabase.com/docs/guides/auth/auth-mfa.

### Document filing

- **Documents** is a paginated, searchable document explorer. Division/type folders group only authorized metadata rows. Project folders lead to the existing project workspace, where selecting a card opens the original stored file through authorized short-lived access.
- A document's detail page can link it to a visible project via the existing `document_link_add` command. The link is an audited relationship and changes effective classification where needed; no byte duplication or silent movement. A single document can be linked to multiple authorized entities.
- New document registration exposes document type, authorized division, filing notes, and (for authorized classifiers) internal/restricted/confidential classification. It preserves type defaults and the database's classification checks. If a file/link step fails after registration, continue from that existing record instead of creating duplicates.
- Actual supported originals: PDF, Word DOCX, Excel XLSX up to the existing 50 MB limit; retain unsupported source formats separately pending approved conversion. Native Docs/Sheets exports are snapshots, not a replacement for their editable sources.

## Controlled source migration

The owner-private filing inventory is separate from the repository and contains actual business source metadata, a folder path and proposed classification/type/division. It is a review queue, not evidence of uploaded files, existing ADA IDs or client acceptance.

1. Verify each source's ownership/sharing and exact source version. Do not import personal documents, client credentials, fictional governance profiles as real people, temporary lock files, or unapproved client material. Leave duplicate candidates separate until content hashes and version relationships are compared.
2. Match the source to existing ADA client/project/contract/invoice and permanent document identities using authorized lookup. Title matches are not sufficient. Resolve ambiguous records rather than creating new customers or fake staff. Keep the existing source intact.
3. Preserve source provider ID, original path and version in the private ledger. Choose document type and classification based on contents and verified business responsibility, never infer access only from the source folder label. Match or tighten source/target access; never widen.
4. Export or retrieve the original bytes into a private staging area; compute digest and size. For native files choose an explicit export format and label it as a snapshot. Record digest and source version in the ledger before registering. Do not copy public links, tokens or passwords into the narrative field.
5. Register via the authenticated, guarded document UI, upload the original bytes, retain the permanent ID and version, and link the actual project/other record. Verify the opened bytes and classification from a permitted account and denial from an unauthorized account. Mark import complete only after evidence is recorded.
6. Reconcile source and target counts, exceptions, duplicate/revision decisions and access results. No destructive moves or source deletions. Use a separately reviewed staging migration and live release.

## Tests

- Run `scripts/test-db.sh` on a disposable database. `126_staff_account_activation.sql` covers matching/confirmation, MFA, direct binding bypass, scoped grants, suspension, and audit chain.
- Run the production-format build with local test settings. The synthetic browser pilot in `scripts/pilot-live/run-enterprise.sh` verifies document filing and the named user activation path through the actual UI in an isolated database.
- A passing synthetic pilot does not prove hosted Auth email delivery or real project entitlement. Repeat with approved staging users and synthetic content before release.

## Hosted release preflight (23 December 2026)

Read-only migration listing showed base migrations 0001–0060 plus eight hosted-only migrations. The development branch must be rebased/reconciled with that actual hosted schema, not treated as a complete production export. No development branch was returned by the hosted branch listing. No provisioning or live writes occurred.

The hosted advisor reported 17 RLS-enabled/no-policy informational findings, 92 anonymous and 355 authenticated SECURITY DEFINER execution warnings, and one password-protection warning. Many of the flagged functions are trigger functions or deliberately guarded RPCs; these counts are not proof of exploitable access or compromise. Classify the actual return types and grants, validate the intended API boundary and test unapproved callers in an isolated schema-equivalent environment. See https://supabase.com/docs/guides/database/database-linter and https://supabase.com/docs/guides/auth/password-security. Do not apply blanket grants/revokes or modify the founder/private and client portal schemas from a baseline that does not include their hosted migrations.

Before production, take and verify an approved backup including auth and private storage, test the actual invitation template and MFA flow, check separate audit-chain anchoring, run the migrations on a schema-equivalent staging copy using synthetic fixtures, then verify rollback, user invitations and the two distinct financial approvers. Actual document import and staff provisioning require verified source mappings and named real people; test records are not production employees.
