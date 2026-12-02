-- Keep audit_log append-only for application writes while allowing the database
-- itself to null out actor references when a user row is deleted.
--
-- A directly-fired trigger sees pg_trigger_depth() = 1; the UPDATE performed by
-- a foreign-key ON DELETE SET NULL action fires it at depth 2, so only depth 1
-- is rejected.
CREATE OR REPLACE FUNCTION reject_audit_mutation()
RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'audit_log is append-only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_audit_mutation();
