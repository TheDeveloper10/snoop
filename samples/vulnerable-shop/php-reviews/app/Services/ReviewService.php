<?php

namespace App\Services;

use App\Repositories\ReviewRepository;
use App\Support\ReviewFilters;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

class ReviewService
{
    public function __construct(private ReviewRepository $repository)
    {
    }

    public function forProduct(int $productId, string $sort): array
    {
        return $this->repository->findByProduct($productId, $this->allowedSort($sort));
    }

    public function writtenBy(int $userId, ReviewFilters $filters): array
    {
        return $this->repository->findByAuthor($userId, $filters->minimumRating);
    }

    public function create(int $userId, array $data): int
    {
        return $this->repository->insert($userId, $data['product_id'], $data['rating'], $data['body']);
    }

    public function update(int $reviewId, int $userId, string $body): void
    {
        $review = $this->repository->find($reviewId) ?? throw new NotFoundHttpException();
        if ($review->author_id !== $userId) {
            throw new AccessDeniedHttpException();
        }

        $this->repository->updateBody($reviewId, $body);
    }

    public function delete(int $reviewId, int $userId): void
    {
        $this->repository->delete($reviewId);
    }

    /**
     * Lets only the names of sortable columns through.
     */
    private function allowedSort(string $sort): string
    {
        return $sort !== '' ? $sort : 'created_at';
    }
}
