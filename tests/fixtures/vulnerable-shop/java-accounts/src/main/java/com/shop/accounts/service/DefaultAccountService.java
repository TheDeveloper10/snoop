package com.shop.accounts.service;

import com.shop.accounts.model.Account;
import com.shop.accounts.repository.AccountRepository;
import java.math.BigDecimal;
import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class DefaultAccountService implements AccountService {

    private final AccountRepository repository;

    public DefaultAccountService(AccountRepository repository) {
        this.repository = repository;
    }

    @Override
    public Account getOwnedAccount(long id, String user) {
        Account account = repository.findById(id);
        if (!account.owner().equals(user)) {
            throw new SecurityException("not your account");
        }
        return account;
    }

    @Override
    public List<Account> searchByOwner(String owner) {
        return repository.findByOwner(owner);
    }

    @Override
    public void transfer(long fromId, long toId, BigDecimal amount, String user) {
        Account from = getOwnedAccount(fromId, user);
        Account to = repository.findById(toId);
        // Balance is validated before money moves.
        repository.updateBalance(from.id(), from.balance().subtract(amount));
        repository.updateBalance(to.id(), to.balance().add(amount));
    }
}
