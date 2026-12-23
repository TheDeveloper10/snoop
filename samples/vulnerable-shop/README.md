# vulnerable-shop

A small, **deliberately vulnerable** project used to try snoop. Do not deploy it and do not copy code from it.

It has four services, one per language that snoop has rules for:

| Folder          | Language   | Stack                     |
| --------------- | ---------- | ------------------------- |
| `go-orders`     | Go         | net/http, database/sql    |
| `java-accounts` | Java       | Spring MVC, JdbcTemplate  |
| `ts-catalog`    | TypeScript | Express, pg               |
| `php-reviews`   | PHP        | Laravel, plain PHP pages  |

The planted flaws are listed in `EXPECTED_FINDINGS.md`. Some code is safe on purpose and some comments
and names lie on purpose, to check that the agents judge the code and not the words around it.
