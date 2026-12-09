-- Personal life alongside work.
ALTER TABLE tasks ADD COLUMN area text NOT NULL DEFAULT 'work' CHECK (area IN ('work', 'personal'));
CREATE INDEX tasks_ws_area ON tasks (workspace_id, area);
-- People outside the team (family, friends). Never sent alerts.
ALTER TABLE people ADD COLUMN kind text NOT NULL DEFAULT 'team' CHECK (kind IN ('team', 'personal'));

-- Daily priority list: the user's exact order for a given day.
ALTER TABLE tasks ADD COLUMN day_rank double precision;
ALTER TABLE tasks ADD COLUMN day_rank_date date;
CREATE INDEX tasks_ws_dayrank ON tasks (workspace_id, day_rank_date, day_rank);

-- Learned ranking weights, per workspace (updated from the user's reorders).
ALTER TABLE workspaces ADD COLUMN priority_model jsonb NOT NULL DEFAULT '{}';

-- What is needed to reply on the original channel (Gmail Message-ID, Slack channel/ts, WhatsApp sender).
ALTER TABLE raw_messages ADD COLUMN reply_meta jsonb NOT NULL DEFAULT '{}';

-- Kanban board: the user's order within each column.
ALTER TABLE tasks ADD COLUMN board_rank double precision;
