-- User-facing RPC wrappers in public execute private-schema functions as the caller.
-- Grant schema access while keeping function-level EXECUTE grants explicit.
grant usage on schema private to authenticated, service_role;
