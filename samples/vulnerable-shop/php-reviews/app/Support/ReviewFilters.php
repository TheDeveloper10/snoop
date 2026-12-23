<?php

namespace App\Support;

class ReviewFilters
{
    public int $minimumRating = 1;

    /**
     * Reads the filters that the app keeps in the "filters" parameter of its links.
     */
    public static function fromToken(string $token): self
    {
        if ($token === '') {
            return new self();
        }

        $filters = unserialize(base64_decode($token));

        return $filters instanceof self ? $filters : new self();
    }
}
