-- maNOWj GeoIntel - erase IP addresses and browser details 30 days after a submission.
--
-- NOT run automatically. Run it yourself in the Supabase SQL Editor (or with
-- `supabase db push`) when you have decided to: running it ERASES, straight
-- away, the IP address and user agent of every feedback message and job
-- application older than 30 days, and then does the same every day.
--
-- Why. 0003_submission_metadata.sql records the submitter's IP address and
-- browser user agent with each feedback message and job application, to spot
-- abuse such as one address flooding the forms. That need is short-lived; a
-- month-old IP address is personal data with no use left. The message, the
-- reply address and the time are kept: only those two columns are blanked.
--
-- What it creates:
--   erase_old_submission_ips(keep_days) - blanks ip_address and user_agent on
--     rows older than keep_days days (default 30) and returns how many rows
--     it changed. Callable only by the service role, like everything else in
--     this project (RLS on, no public policies).
--   a daily pg_cron job at 03:17 UTC, when the pg_cron extension is enabled
--     (Supabase: Database > Extensions > pg_cron). Without pg_cron the
--     function still exists; run `select public.erase_old_submission_ips();`
--     by hand, or enable pg_cron and run this file again.
--
-- Safe to run more than once: the function is replaced, the job rescheduled.

create or replace function public.erase_old_submission_ips(keep_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  erased_feedback integer := 0;
  erased_applications integer := 0;
begin
  if keep_days is null or keep_days < 1 then
    raise exception 'keep_days must be at least 1, got %', keep_days;
  end if;

  update public.feedback
     set ip_address = null, user_agent = null
   where created_at < now() - make_interval(days => keep_days)
     and (ip_address is not null or user_agent is not null);
  get diagnostics erased_feedback = row_count;

  update public.team_applications
     set ip_address = null, user_agent = null
   where created_at < now() - make_interval(days => keep_days)
     and (ip_address is not null or user_agent is not null);
  get diagnostics erased_applications = row_count;

  return erased_feedback + erased_applications;
end;
$$;

revoke all on function public.erase_old_submission_ips(integer) from public;
revoke all on function public.erase_old_submission_ips(integer) from anon, authenticated;

-- Every day at 03:17 UTC, when pg_cron is there to run it.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'erase-old-submission-ips';
    perform cron.schedule('erase-old-submission-ips', '17 3 * * *', 'select public.erase_old_submission_ips(30)');
  end if;
end;
$$;

-- And once now, so nothing older than 30 days waits for the first night.
select public.erase_old_submission_ips(30) as rows_erased_now;
