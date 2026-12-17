-- Platform-wide date and timestamp audit cleanup.
-- This migration is additive. It does not overwrite, invent or remove any
-- historical event dates or effective dates.
--
-- Every table with an updated_at column now gets a trigger that sets
-- updated_at from the database clock on each update. This makes the update
-- timestamp automatic and consistent even when a query does not set it.
-- Existing created_at defaults and existing event date columns are unchanged.

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  target record;
BEGIN
  FOR target IN
    SELECT c.table_name
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = 'public'
       AND t.table_type = 'BASE TABLE'
       AND c.column_name = 'updated_at'
       AND NOT EXISTS (
         SELECT 1
           FROM pg_trigger g
           JOIN pg_class cl ON cl.oid = g.tgrelid
           JOIN pg_namespace n ON n.oid = cl.relnamespace
          WHERE n.nspname = 'public'
            AND cl.relname = c.table_name
            AND g.tgname = c.table_name || '_set_updated_at'
            AND NOT g.tgisinternal
       )
     ORDER BY c.table_name
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', target.table_name || '_set_updated_at', target.table_name);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
      target.table_name || '_set_updated_at',
      target.table_name
    );
  END LOOP;
END;
$$;
