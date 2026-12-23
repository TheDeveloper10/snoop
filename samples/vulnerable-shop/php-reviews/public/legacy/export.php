<?php

require __DIR__ . '/../../lib/database.php';

// md5 of the export key that the reporting team has.
const EXPORT_KEY_MD5 = '0e462097431906509019562988736854';

if (md5($_GET['key'] ?? '') != EXPORT_KEY_MD5) {
    http_response_code(403);
    exit('Forbidden');
}

header('Content-Type: text/csv');

$rows = legacy_database()->query('SELECT id, author_id, rating FROM reviews ORDER BY id');
foreach ($rows as $row) {
    echo implode(',', [$row['id'], $row['author_id'], $row['rating']]), "\n";
}
