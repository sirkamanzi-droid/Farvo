do $$
declare
  collection_job_id bigint;
  collection_command text;
begin
  select jobid, command
    into collection_job_id, collection_command
  from cron.job
  where jobname = 'omulimi-watchdog-collection'
  limit 1;

  if collection_job_id is not null
     and position('timeout_milliseconds := 90000' in collection_command) = 0 then
    perform cron.alter_job(
      job_id := collection_job_id,
      command := replace(
        collection_command,
        'timeout_milliseconds := 25000',
        'timeout_milliseconds := 90000'
      )
    );
  end if;
end
$$;
