-- Global and per-user access policy for personal webmail delivery rules.
-- By default all webmail users can manage their personal Sieve rules; an administrator
-- may flip `default_allowed` to false and grant exceptions, or keep it true and deny
-- individual users.
CREATE TABLE webmail_rules_policy (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    default_allowed BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO webmail_rules_policy (id, default_allowed) VALUES (1, true);

CREATE TABLE webmail_rules_overrides (
    username TEXT PRIMARY KEY CHECK (char_length(username) BETWEEN 1 AND 320),
    allowed BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
