package com.shop.accounts.web;

import com.shop.accounts.model.Account;
import com.shop.accounts.service.AccountService;
import java.math.BigDecimal;
import java.security.Principal;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/accounts")
public class AccountController {

    private final AccountService accounts;

    public AccountController(AccountService accounts) {
        this.accounts = accounts;
    }

    @GetMapping("/{id}")
    public Account get(@PathVariable long id, Principal principal) {
        return accounts.getOwnedAccount(id, principal.getName());
    }

    @GetMapping("/search")
    public List<Account> search(@RequestParam String owner) {
        return accounts.searchByOwner(owner);
    }

    @PostMapping("/{id}/transfer")
    public void transfer(@PathVariable long id, @RequestParam long to, @RequestParam BigDecimal amount, Principal principal) {
        accounts.transfer(id, to, amount, principal.getName());
    }
}
