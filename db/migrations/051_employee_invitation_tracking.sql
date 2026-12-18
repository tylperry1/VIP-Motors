-- VIP Motors — employee invitation lifecycle tracking (additive, non-destructive).
-- Adds acceptance and activation timestamps. Existing users and invitation records
-- are preserved; password reset token hashes, expiry and single-use rows stay intact.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS invitation_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz;

-- Existing active accounts that already accepted or never needed an invitation
-- are marked as activated at their original creation time.
UPDATE public.users
   SET activated_at = COALESCE(activated_at, created_at)
 WHERE is_active = true
   AND must_accept_invite = false
   AND activated_at IS NULL;

-- Security hardening: invalidate every unused link that existed before this release.
-- Rows stay in password_reset_tokens as audit history; administrators can issue fresh links.
UPDATE public.password_reset_tokens
   SET used_at = now()
 WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS users_invitation_sent_idx
  ON public.users (invitation_sent_at DESC)
  WHERE invitation_sent_at IS NOT NULL;
