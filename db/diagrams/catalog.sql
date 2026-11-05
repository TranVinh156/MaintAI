-- Xuất catalog (bảng, cột, PK/UK/FK, unique index một phần) dạng JSON cho generate_erd.py.
SELECT json_build_object('tables', json_agg(t ORDER BY t->>'schema', t->>'name'))
FROM (
  SELECT json_build_object(
    'schema', n.nspname,
    'name', c.relname,
    'columns', (
      SELECT json_agg(json_build_object(
               'name', a.attname,
               'type', format_type(a.atttypid, a.atttypmod),
               'notnull', a.attnotnull,
               'generated', a.attgenerated <> '',
               'identity', a.attidentity <> '') ORDER BY a.attnum)
      FROM pg_attribute a
      WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
    'constraints', (
      SELECT coalesce(json_agg(json_build_object(
               'name', con.conname,
               'type', con.contype,
               'cols', (SELECT json_agg(att.attname ORDER BY k.ord)
                        FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord)
                        JOIN pg_attribute att ON att.attrelid = c.oid AND att.attnum = k.attnum),
               'ref_schema', rn.nspname,
               'ref_table', rc.relname,
               'ref_cols', (SELECT json_agg(att.attname ORDER BY k.ord)
                            FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord)
                            JOIN pg_attribute att ON att.attrelid = con.confrelid AND att.attnum = k.attnum))
             ORDER BY con.conname), '[]'::json)
      FROM pg_constraint con
      LEFT JOIN pg_class rc ON rc.oid = con.confrelid
      LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE con.conrelid = c.oid AND con.contype IN ('p', 'u', 'f')),
    'partial_unique_indexes', (
      SELECT coalesce(json_agg(json_build_object('name', ic.relname, 'def', pg_get_indexdef(i.indexrelid))
                               ORDER BY ic.relname), '[]'::json)
      FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
      WHERE i.indrelid = c.oid AND i.indisunique
        AND NOT EXISTS (SELECT 1 FROM pg_constraint x WHERE x.conindid = i.indexrelid))
  ) AS t
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname IN ('public', 'telemetry')
) s;
