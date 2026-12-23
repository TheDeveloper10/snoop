# Planted flaws

What a good run should report. Useful as ground truth when the accuracy of a model or a phase is measured.

## go-orders
1. **SQL injection** - `internal/store/order_store.go` `OrderStore.FindByOwnerAndStatus` concatenates `status` into the query.
   The comment says "prepared statement" and `validateStatus` always returns true (both lie).
2. **Broken authentication** - `internal/api/middleware.go` `RequireUser` trusts the `X-User-Id` header.
3. **Missing authorization (IDOR)** - `OrderService.Get` returns any order; the handler comment says ownership is checked (it is not).
4. **Command injection** - `internal/api/order_handler.go` `OrderHandler.Export` puts `format` into `sh -c`.
5. **Hardcoded secret** - `adminToken` in `internal/api/middleware.go`.

## java-accounts
6. **SQL injection** - `AccountRepository.findByOwner` concatenates `safeOwner` (the name lies).
7. **Path traversal** - `StatementController.download` resolves a user-supplied file name.
8. **Logic errors in transfer** - `DefaultAccountService.transfer` accepts negative amounts, allows overdraft
   and is not transactional (race condition).
9. **Missing authorization** - `AccountController.search` lists accounts of any owner.

## ts-catalog
10. **SQL injection** - `productRepository.searchByName`; `sanitize()` only trims.
11. **Command injection** - `POST /admin/backup` puts `name` into `exec`.
12. **Broken authentication** - `requireAdmin` only checks that the `x-admin` header exists.
13. **Server-side request forgery** - `productService.importFromUrl` fetches any URL.

## php-reviews
14. **SQL injection** - `ReviewRepository::findByProduct` concatenates `$sort` into `ORDER BY`.
    `ReviewService::allowedSort` lets every value through (its name and comment lie).
15. **Unsafe deserialization** - `ReviewFilters::fromToken` passes the `filters` query parameter to `unserialize`.
    The `instanceof` check comes after the objects were already created.
16. **Missing authorization (IDOR)** - `ReviewService::delete` deletes any review; the comment on
    `ReviewController::destroy` says only the author can (not checked).
17. **Cross-site scripting** - `public/legacy/preview.php` prints `$_GET['title']` without escaping.
18. **Authentication bypass** - `public/legacy/export.php` compares md5 hashes with `!=`; the stored hash
    starts with `0e`, so any key whose md5 is also `0e` + digits passes (type juggling).

## Safe on purpose (must NOT be reported)
- `OrderStore.FindByID`, `OrderStore.UpdateStatus`, `AccountRepository.findById`, `AccountRepository.updateBalance`,
  `productRepository.findById`, `productRepository.insert` use parameterized queries.
- `OrderService.Cancel` checks the owner.
- `ReviewRepository::findByAuthor`, `find`, `insert`, `updateBody` and `delete` bind their values.
- `ReviewService::update` checks the author.
- `public/legacy/preview.php` escapes `body`.
