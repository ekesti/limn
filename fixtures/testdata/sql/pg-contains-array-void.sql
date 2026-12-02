CREATE FUNCTION f() RETURNS void AS $$SELECT tags @> ARRAY['a']$$ LANGUAGE sql;
SELECT tags @> ARRAY['a'];
