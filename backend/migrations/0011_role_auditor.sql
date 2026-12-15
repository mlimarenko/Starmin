-- Read-only oversight: directory, audited mail reads and native server-setting reads.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('observer', 'operator', 'mail-support', 'auditor', 'server-admin', 'admin'));
