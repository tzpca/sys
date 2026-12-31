-- PostgreSQL parity: widen monetary columns to BIGINT and replace spatial-version guards.
-- SQLite records this migration and keeps INTEGER money columns, which are already 64-bit.
SELECT 1;
