-- Run separately on the verified API database. No join to agent records.
-- psql -X -qAt -v ON_ERROR_STOP=1 with assets, start and end as in entry-bench.md.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '45s';
SET LOCAL TIME ZONE 'UTC';
WITH requested AS (
  SELECT * FROM jsonb_to_recordset(:'assets'::jsonb) AS a("coinId" text, symbol text)
), allowed AS (
  SELECT c.ucid, c.symbol, c."priceHistoryValidFrom"
  FROM public."Coin" c
  JOIN requested r ON c.ucid=r."coinId" AND c.symbol=r.symbol
), bounds AS (
  SELECT date_trunc('hour', :'start'::timestamptz AT TIME ZONE 'UTC') - interval '25 hours' AS first_hour,
         (:'end'::timestamptz AT TIME ZONE 'UTC') - interval '7 days' AS cutoff
)
SELECT jsonb_build_object(
  'market','paper-hourly','coinId',a.ucid,'symbol',a.symbol,
  't',p."timestamp" AT TIME ZONE 'UTC', 'openUsd',p."openUsd",
  'volumeMissingVenues',p."volumeMissingVenues"
)
FROM allowed a
JOIN public."Price1h" p ON p.ucid=a.ucid
CROSS JOIN bounds b
WHERE (SELECT count(*)=count(DISTINCT ucid) AND count(*)=(SELECT count(*) FROM requested) FROM allowed)
  AND (a."priceHistoryValidFrom" IS NULL OR p."timestamp" >= a."priceHistoryValidFrom")
  AND p."timestamp" >= b.first_hour
  AND p."timestamp" < b.cutoff
  AND :'end'::timestamptz <= statement_timestamp()
  AND b.cutoff=date_trunc('day',b.cutoff)
  AND p."timestamp"=date_trunc('hour',p."timestamp")
ORDER BY p.ucid,p."timestamp";
-- Keep this immediately after the data SELECT. psql supplies its row count.
SELECT jsonb_build_object('entryExport','paper-hourly','rows',:'ROW_COUNT'::bigint,
  'start',:'start'::timestamptz,'end',:'end'::timestamptz);
COMMIT;
