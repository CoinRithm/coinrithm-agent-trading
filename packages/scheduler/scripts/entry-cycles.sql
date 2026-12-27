-- Operator only. Run psql -X -qAt -v ON_ERROR_STOP=1 with the verified
-- house roster and UTC boundaries. One JSON object per line, private output.
-- No carryover of customer cycles, account balances, raw prompts or prose.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '45s';
SET LOCAL TIME ZONE 'UTC';
WITH roster AS (
  SELECT * FROM jsonb_to_recordset(:'roster'::jsonb) AS a(id bigint, owner bigint)
), house(handle, owner) AS (
  -- Keep aligned with HOUSE_ROSTER in src/houseRollout.ts. Also require
  -- independently verified immutable agent IDs supplied by the operator.
  VALUES ('mia-trend-rider',57), ('contrarian-carl',58),
         ('leo-breakout-hunter',59), ('olivia-calibrated-quant',60),
         ('sam-risk-managed-swinger',61)
), allowed AS (
  SELECT a.id FROM agent_runtime.agents a
  JOIN roster r ON r.id=a.id AND r.owner=a.owner_user_id
  JOIN house h ON h.handle=a.handle AND h.owner=r.owner
  WHERE a.is_house IS TRUE AND a.model_provider <> 'mechanical'
), cycles AS (
  SELECT c.id,c.agent_id,c.ts,c.decision,c.actions,c.model_failed,c.llm_call_made,
         CASE WHEN nullif(btrim(c.effective_provider),'') IS NOT NULL
                AND nullif(btrim(c.effective_model),'') IS NOT NULL
              THEN dense_rank() OVER (ORDER BY c.effective_provider,c.effective_model)
         END AS route_id,
         c.decision_input_record AS d
  FROM agent_runtime.agent_cycles c JOIN allowed a ON a.id=c.agent_id
  WHERE (SELECT count(*)=5 AND count(DISTINCT id)=5 FROM allowed)
    AND (SELECT count(*)=5 FROM roster)
    AND :'end'::timestamptz <= statement_timestamp()
    AND :'end'::timestamptz = date_trunc('day', :'end'::timestamptz)
    AND c.ts >= :'start'::timestamptz AND c.ts < :'end'::timestamptz - interval '7 days'
    AND c.decision_input_record_expires_at > statement_timestamp()
    AND c.decision_input_record IS NOT NULL
)
SELECT jsonb_build_object(
 'house',true,'agent',agent_id,'cycle',id::text,'ts',ts,
 'version',d->'version','projection',d->'projectionVersion',
 'visibility',d->'visibility','completeness',d->'completeness',
 'asOf',d#>'{account,asOf}','config',d->'configFingerprint','route',route_id,
 'phase',d->'phase','outcome',d->'outcome',
 'decision',decision,'failed',model_failed,'called',llm_call_made,
 -- Eligibility flags only. Never return amounts, positions or guard history.
 'enabled',d#>'{guardState,disabled}'='false'::jsonb,
 'cashPositive',CASE WHEN jsonb_typeof(d#>'{account,cashAvailableMusd}')='number'
                     THEN (d#>>'{account,cashAvailableMusd}')::numeric > 0 END,
 'flat',d#>'{counts,futuresPositions,source}'='0'::jsonb
    AND d#>'{counts,futuresPositions,omitted}'='0'::jsonb
    AND d#>'{lists,futuresPositions}'='[]'::jsonb,
 'budgetDay',d#>'{dailyRiskBudget,utcDay}',
 'riskAvailable',CASE WHEN d#>>'{dailyRiskBudget,version}'='coinrithm.daily-risk-budget.v1'
   AND jsonb_typeof(d#>'{dailyRiskBudget,used}')='number'
   AND (d#>>'{dailyRiskBudget,used}')::numeric >= 0 THEN
     CASE WHEN d#>'{dailyRiskBudget,limit}'='null'::jsonb
          THEN d#>'{dailyRiskBudget,remaining}'='null'::jsonb
          WHEN jsonb_typeof(d#>'{dailyRiskBudget,limit}')='number'
           AND jsonb_typeof(d#>'{dailyRiskBudget,remaining}')='number'
          THEN (d#>>'{dailyRiskBudget,remaining}')::numeric > 0
           AND (d#>>'{dailyRiskBudget,limit}')::numeric =
               (d#>>'{dailyRiskBudget,remaining}')::numeric + (d#>>'{dailyRiskBudget,used}')::numeric
     END
   END,
 'truncated',coalesce((d#>>'{counts,watch,omitted}')::int,0)>0,
 'watch',coalesce((SELECT jsonb_agg(jsonb_build_object(
   'symbol',w->'symbol','coinId',w->'coinId','price',w->'priceUsd',
   'status',w#>'{freshness,status}','at',w#>'{freshness,asOf}',
   'ageSeconds',w#>'{freshness,ageSeconds}'))
   FROM jsonb_array_elements(d#>'{lists,watch}') w),'[]'::jsonb),
 'actions',coalesce((SELECT jsonb_agg(jsonb_build_object(
   'kind',p#>'{action,type}','symbol',p#>'{action,symbol}',
   'side',p#>'{action,side}','accepted',p->'accepted',
   'executed',p->'executed',
   -- The scheduler records the open response under result. HTTP 200 on an
   -- idempotent retry also sets executed=true. Close metadata alone misses it.
   -- Legacy successes omit the flags. Reject malformed or conflicting flags.
   'replayed',coalesce(p->'executionReplayed','false'::jsonb) <> 'false'::jsonb
       OR coalesce(p#>'{result,idempotentReplay}','false'::jsonb) <> 'false'::jsonb
       OR coalesce(p#>'{result,replayed}','false'::jsonb) <> 'false'::jsonb,
   -- Emit only a verified asset identifier, never the position or its ID.
   'fillCoinId',CASE WHEN p#>>'{action,type}'='futures_open'
       AND coalesce(p#>'{result,accepted}','true'::jsonb)='true'::jsonb
       AND coalesce(p#>'{result,executed}','true'::jsonb)='true'::jsonb
       AND jsonb_typeof(p#>'{result,position,id}')='number'
       AND p#>>'{result,position,id}' ~ '^[1-9][0-9]*$'
       AND p#>>'{result,position,status}'='open'
       AND p#>'{result,position,side}'=p#>'{action,side}'
       AND jsonb_typeof(p#>'{result,position,coin,ucid}')='string'
       AND p#>>'{result,position,coin,ucid}' ~ '^[a-zA-Z0-9._-]{1,32}$'
     THEN p#>>'{result,position,coin,ucid}' END))
   FROM jsonb_array_elements(actions) p),'[]'::jsonb)
) FROM cycles ORDER BY ts,id;
-- Keep this immediately after the data SELECT. psql supplies its row count.
SELECT jsonb_build_object('entryExport','cycles','fillEvidence','position-v1','rows',:'ROW_COUNT'::bigint,
  'start',:'start'::timestamptz,'end',:'end'::timestamptz);
COMMIT;
