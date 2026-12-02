CREATE SEQUENCE work_orders_seq;

CREATE TABLE work_orders (
  id text PRIMARY KEY,
  seq bigint NOT NULL DEFAULT nextval('work_orders_seq'),
  title text NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'in_progress', 'blocked', 'done')),
  site text NOT NULL DEFAULT '',
  asset text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  transcript text NOT NULL DEFAULT '',
  parts_used jsonb NOT NULL DEFAULT '[]',
  follow_ups jsonb NOT NULL DEFAULT '[]',
  field_hlc jsonb NOT NULL DEFAULT '{}',
  sample boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);
CREATE UNIQUE INDEX work_orders_seq_idx ON work_orders (seq);

CREATE TABLE applied_mutations (
  mutation_id text PRIMARY KEY,
  work_order_id text NOT NULL REFERENCES work_orders (id),
  applied_at bigint NOT NULL
);

CREATE TABLE conflict_log (
  id bigserial PRIMARY KEY,
  work_order_id text NOT NULL REFERENCES work_orders (id),
  field text NOT NULL,
  winner_mutation_id text NOT NULL,
  loser_mutation_id text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at bigint NOT NULL
);
CREATE INDEX conflict_log_work_order_idx ON conflict_log (work_order_id);

CREATE TABLE daily_budget (
  day text PRIMARY KEY,
  spent_micros bigint NOT NULL DEFAULT 0,
  calls integer NOT NULL DEFAULT 0
);
