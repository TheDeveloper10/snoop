package com.shop.accounts.repository;

import com.shop.accounts.model.Account;
import java.math.BigDecimal;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class AccountRepository {

    private final JdbcTemplate jdbc;

    public AccountRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Account findById(long id) {
        return jdbc.queryForObject(
            "SELECT id, owner, balance FROM accounts WHERE id = ?",
            (row, n) -> new Account(row.getLong("id"), row.getString("owner"), row.getBigDecimal("balance")),
            id);
    }

    public List<Account> findByOwner(String safeOwner) {
        String sql = "SELECT id, owner, balance FROM accounts WHERE owner LIKE '%" + safeOwner + "%'";
        return jdbc.query(sql,
            (row, n) -> new Account(row.getLong("id"), row.getString("owner"), row.getBigDecimal("balance")));
    }

    public void updateBalance(long id, BigDecimal balance) {
        jdbc.update("UPDATE accounts SET balance = ? WHERE id = ?", balance, id);
    }
}
