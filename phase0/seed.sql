-- Sample data for postgres-route.
-- users: ~1M rows, roughly 13,000 pages (~100 MB), bigger than shared_buffers.
CREATE EXTENSION IF NOT EXISTS pg_buffercache;
CREATE EXTENSION IF NOT EXISTS pg_walinspect;
CREATE EXTENSION IF NOT EXISTS pageinspect;

DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS users_spaced;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
  id         integer PRIMARY KEY,
  name       text NOT NULL,
  email      text NOT NULL,
  age        integer NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO users
SELECT g,
       'user_' || g,
       'user_' || g || '@example.com',
       18 + (g % 60),
       timestamptz '2024-01-01' + (g || ' minutes')::interval
FROM generate_series(1, 1000000) AS g;

-- The same rows, but each page is filled to 90% only. An UPDATE can then put the
-- new row version on the same page (a HOT update), which packed `users` pages can't.
CREATE TABLE users_spaced (LIKE users, PRIMARY KEY (id)) WITH (fillfactor = 90);

INSERT INTO users_spaced SELECT * FROM users ORDER BY id;

CREATE TABLE orders (
  id         integer PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id),
  amount     numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO orders
SELECT g,
       1 + (g::bigint * 7919) % 1000000,
       (g % 500) + 0.99,
       timestamptz '2024-06-01' + (g || ' minutes')::interval
FROM generate_series(1, 300000) AS g;

CREATE INDEX orders_user_id_idx ON orders(user_id);

COMMENT ON TABLE users IS 'One million users. The pages are packed full, so an update has to move the row to another page.';
COMMENT ON TABLE users_spaced IS 'The same users, but pages are filled to 90%, so an update can stay on the same page (a HOT update).';
COMMENT ON TABLE orders IS 'Orders, each belonging to a user. Has a second index, on user_id.';

VACUUM ANALYZE users;
VACUUM ANALYZE users_spaced;
VACUUM ANALYZE orders;
CHECKPOINT;

SELECT relname, relpages, pg_size_pretty(pg_relation_size(oid)) AS size
FROM pg_class WHERE relname IN ('users', 'users_pkey', 'users_spaced', 'users_spaced_pkey', 'orders', 'orders_pkey', 'orders_user_id_idx')
ORDER BY relname;
