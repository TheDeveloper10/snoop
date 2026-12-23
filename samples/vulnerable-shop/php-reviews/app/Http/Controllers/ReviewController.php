<?php

namespace App\Http\Controllers;

use App\Services\ReviewService;
use App\Support\ReviewFilters;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ReviewController
{
    public function __construct(private ReviewService $reviews)
    {
    }

    public function forProduct(Request $request, int $productId): JsonResponse
    {
        $sort = $request->query('sort', 'created_at');

        return response()->json($this->reviews->forProduct($productId, $sort));
    }

    public function mine(Request $request): JsonResponse
    {
        $filters = ReviewFilters::fromToken($request->query('filters', ''));

        return response()->json($this->reviews->writtenBy($request->user()->id, $filters));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'product_id' => 'required|integer',
            'rating' => 'required|integer|between:1,5',
            'body' => 'required|string|max:2000',
        ]);

        return response()->json(['id' => $this->reviews->create($request->user()->id, $data)], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $data = $request->validate(['body' => 'required|string|max:2000']);
        $this->reviews->update($id, $request->user()->id, $data['body']);

        return response()->json(['updated' => true]);
    }

    // Only the author of a review can delete it.
    public function destroy(Request $request, int $id): JsonResponse
    {
        $this->reviews->delete($id, $request->user()->id);

        return response()->json(['deleted' => true]);
    }
}
