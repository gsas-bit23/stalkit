-- The server secret is checked against its sha256 hash in private.server_secret; this plaintext copy is unused.
drop table if exists app_private.server_secret;
drop schema if exists app_private restrict;
