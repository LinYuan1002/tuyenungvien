-- Current recruitment scope: Indonesian candidates for Japan Tokutei Ginou roles.
-- Updates only the column default for new rows; existing candidate records remain untouched.
ALTER TABLE public.candidates
  ALTER COLUMN nationality SET DEFAULT 'Indonesia';
