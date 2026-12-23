<?php

use App\Http\Controllers\ReviewController;
use Illuminate\Support\Facades\Route;

Route::get('/products/{productId}/reviews', [ReviewController::class, 'forProduct']);

Route::middleware('auth:sanctum')->prefix('reviews')->controller(ReviewController::class)->group(function () {
    Route::get('/', 'mine');
    Route::post('/', 'store');
    Route::put('/{id}', 'update');
    Route::delete('/{id}', 'destroy');
});
