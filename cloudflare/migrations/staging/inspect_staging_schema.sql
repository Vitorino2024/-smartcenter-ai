-- READ-ONLY staging D1 schema inspection. Safe to run in the D1 Console.
-- This query does not modify tables or data.
SELECT 'products' AS table_name, name AS column_name, type AS column_type, "notnull" AS not_null, dflt_value AS default_value FROM pragma_table_info('products')
UNION ALL SELECT 'tasks', name, type, "notnull", dflt_value FROM pragma_table_info('tasks')
UNION ALL SELECT 'research_items', name, type, "notnull", dflt_value FROM pragma_table_info('research_items')
UNION ALL SELECT 'campaigns', name, type, "notnull", dflt_value FROM pragma_table_info('campaigns')
UNION ALL SELECT 'finance_entries', name, type, "notnull", dflt_value FROM pragma_table_info('finance_entries')
UNION ALL SELECT 'agent_runs', name, type, "notnull", dflt_value FROM pragma_table_info('agent_runs')
UNION ALL SELECT 'app_settings', name, type, "notnull", dflt_value FROM pragma_table_info('app_settings')
UNION ALL SELECT 'login_attempts', name, type, "notnull", dflt_value FROM pragma_table_info('login_attempts')
UNION ALL
SELECT expected.table_name, '<TABLE MISSING>', '', 0, NULL
FROM (
  SELECT 'products' AS table_name UNION ALL SELECT 'tasks' UNION ALL
  SELECT 'research_items' UNION ALL SELECT 'campaigns' UNION ALL
  SELECT 'finance_entries' UNION ALL SELECT 'agent_runs' UNION ALL
  SELECT 'app_settings' UNION ALL SELECT 'login_attempts'
) AS expected
WHERE NOT EXISTS (
  SELECT 1 FROM sqlite_schema
  WHERE type = 'table' AND name = expected.table_name
)
ORDER BY table_name, column_name;