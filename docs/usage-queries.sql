-- docs/usage-queries.sql
-- Run in the Supabase SQL editor. All of these skip our own testing
-- (internal = true). Mark your own browsers by opening the site once with
-- ?bs_internal=1 on the URL.

-- 1. Weekly report-makers (different people) and reports
select date_trunc('week', created_at)::date as week,
       count(distinct visitor_id) as report_makers,
       count(*)                   as reports,
       count(*) filter (where event = 'full_report') as full_reports
from report_events
where not internal
group by 1 order by 1 desc;

-- 2. Daily, last 14 days
select created_at::date as day,
       count(distinct visitor_id) as report_makers,
       count(*) as reports
from report_events
where not internal and created_at > now() - interval '14 days'
group by 1 order by 1 desc;

-- 3. Repeat users: people who looked at 2+ different places
select count(*) as repeat_users from (
  select visitor_id
  from report_events
  where not internal
  group by visitor_id
  having count(distinct coalesce(pin_code, '') || round(lat::numeric, 3) || round(lon::numeric, 3)) > 1
) t;

-- 4. People who came back on a different day
select count(*) as came_back from (
  select visitor_id from report_events
  where not internal
  group by visitor_id
  having count(distinct created_at::date) > 1
) t;

-- 5. Which kind of report, by week
select date_trunc('week', created_at)::date as week, event, report_type, count(*)
from report_events where not internal
group by 1,2,3 order by 1 desc, 4 desc;

-- 6. Top pincodes
select pin_code, count(*) as reports, count(distinct visitor_id) as people
from report_events where not internal and pin_code is not null
group by 1 order by 2 desc limit 20;
