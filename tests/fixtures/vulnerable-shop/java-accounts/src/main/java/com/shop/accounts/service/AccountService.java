package com.shop.accounts.service;

import com.shop.accounts.model.Account;
import java.math.BigDecimal;
import java.util.List;

public interface AccountService {

    Account getOwnedAccount(long id, String user);

    List<Account> searchByOwner(String owner);

    void transfer(long fromId, long toId, BigDecimal amount, String user);
}
