-- M7-B09: list previews cut from truncated HTML could hold CSS or comment
-- source. Clear the ones that start like code; the janitor's
-- RepairEmptySnippets rebuilds them from the stored body when it can.
UPDATE messages SET snippet = ''
 WHERE snippet LIKE '/*%'
    OR snippet LIKE '@media%'
    OR snippet LIKE '@font-face%'
    OR snippet LIKE '@import%'
    OR snippet LIKE '<!--%'
    OR snippet LIKE '{%';
