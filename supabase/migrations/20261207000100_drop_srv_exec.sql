-- Audit #6, step 2. Run only after the app that calls the named srv_* functions is deployed:
-- removes the old run-any-SQL RPC, whatever its argument list was.
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname = 'srv_exec' loop
    execute format('drop function %s', f);
  end loop;
end $$;
