<?php

namespace App\Repositories;

use Illuminate\Support\Facades\DB;

class ReviewRepository
{
    public function findByProduct(int $productId, string $sort): array
    {
        return DB::select(
            'SELECT id, author_id, rating, body FROM reviews WHERE product_id = ? ORDER BY ' . $sort . ' DESC',
            [$productId],
        );
    }

    public function findByAuthor(int $authorId, int $minimumRating): array
    {
        return DB::select(
            'SELECT id, product_id, rating, body FROM reviews WHERE author_id = ? AND rating >= ?',
            [$authorId, $minimumRating],
        );
    }

    public function find(int $id): ?object
    {
        return DB::selectOne('SELECT id, author_id, rating, body FROM reviews WHERE id = ?', [$id]);
    }

    public function insert(int $authorId, int $productId, int $rating, string $body): int
    {
        DB::insert(
            'INSERT INTO reviews (author_id, product_id, rating, body) VALUES (?, ?, ?, ?)',
            [$authorId, $productId, $rating, $body],
        );

        return (int) DB::getPdo()->lastInsertId();
    }

    public function updateBody(int $id, string $body): void
    {
        DB::update('UPDATE reviews SET body = ? WHERE id = ?', [$body, $id]);
    }

    public function delete(int $id): void
    {
        DB::delete('DELETE FROM reviews WHERE id = ?', [$id]);
    }
}
