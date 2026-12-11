// Neo4j Cypher sample query
/* Find co-actors and recommend collaborations */
MATCH (p:Person {name: $actorName})-[r:ACTED_IN]->(m:Movie)
WHERE m.released >= 1995 AND NOT m.tagline IS NULL
OPTIONAL MATCH (m)<-[:ACTED_IN]-(coActor:Person)
WHERE coActor <> p AND coActor.active = TRUE
WITH coActor, count(DISTINCT m) AS `shared movies`, collect(m.title) AS titles
ORDER BY `shared movies` DESC, coActor.name ASC
SKIP 0
LIMIT 10
RETURN coActor.name AS name, `shared movies`, titles;

MERGE (u:User:Member {id: $userId})
ON CREATE SET u.createdAt = timestamp(), u.verified = FALSE
ON MATCH SET u.lastSeen = timestamp()
RETURN u;
