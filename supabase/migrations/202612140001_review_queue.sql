-- Admin review queue for age-rated (18+/R18/NC-17) titles.
-- Review jobs wait in 'pending_review'. The existing claim functions only pick
-- status = 'queued', so a pending job can never reach the worker until an admin
-- approves it (which moves it to 'queued').

begin;

alter table public.download_jobs drop constraint if exists download_jobs_status_check;
alter table public.download_jobs add constraint download_jobs_status_check
  check (status in ('pending_review','queued','dispatching','running','completed','failed','rejected'));

alter table public.download_jobs add column if not exists review_reason text;
alter table public.download_jobs add column if not exists reviewed_at timestamptz;

commit;
