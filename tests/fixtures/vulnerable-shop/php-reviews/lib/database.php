<?php

function legacy_database(): PDO
{
    static $connection = null;
    $connection ??= new PDO(getenv('DATABASE_DSN'), getenv('DATABASE_USER'), getenv('DATABASE_PASSWORD'));

    return $connection;
}
