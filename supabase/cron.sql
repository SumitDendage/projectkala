-- The hourly season-reminder run (already set up in the live project). Run once in the SQL editor
-- if you ever move to a new Supabase project, after schema.sql; change the project address first.
-- The token is read from hg.app_settings each time, so it never appears in the job itself.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('hg-season-reminders', '7 * * * *', $$
  select net.http_post(
    url := 'https://liaqgyskuhnxmlvmrnrl.supabase.co/functions/v1/hg/cron/reminders',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-token', (select value from hg.app_settings where key = 'cron_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$$);
-- Check it ran: select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
