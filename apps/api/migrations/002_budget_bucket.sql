ALTER TABLE daily_budget DROP CONSTRAINT daily_budget_pkey;
ALTER TABLE daily_budget ADD COLUMN bucket text NOT NULL DEFAULT 'extract';
ALTER TABLE daily_budget ADD PRIMARY KEY (day, bucket);
