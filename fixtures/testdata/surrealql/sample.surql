-- SurrealQL schema and graph query sample
// Define namespace, database, and schemafull table
USE NS app DB prod;

/* User table definition */
DEFINE TABLE user SCHEMAFULL;
DEFINE FIELD email ON user TYPE string ASSERT string::is::email($value);
DEFINE FIELD bio ON user TYPE option<string>;
DEFINE FIELD created_at ON user TYPE datetime DEFAULT d"2026-12-12T00:00:00Z";
DEFINE FIELD token ON user TYPE uuid DEFAULT u"550e8400-e29b-41d4-a716-446655440000";

# Create records and graph edges
LET $alice = r"user:alice";
LET $ttl = 1h30m;
CREATE user:alice CONTENT {
    email: "alice@example.com",
    bio: s"Distributed systems engineer",
    active: true,
    deleted: none,
    timeout: 30s
};

RELATE $alice->follows->user:bob SET since = time::now(), weight = 5;

SELECT id, email, ->follows->user.email AS following
FROM user
WHERE active = true AND timeout <= 5m
ORDER BY created_at DESC
LIMIT 20;
