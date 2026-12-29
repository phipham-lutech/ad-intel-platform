-- migrate:up
-- Id of a preset avatar (Backend/apps/api/src/modules/iam/auth/avatar.ts). NULL shows the initials of the name.
ALTER TABLE users ADD COLUMN avatar text;

-- migrate:down
ALTER TABLE users DROP COLUMN avatar;
