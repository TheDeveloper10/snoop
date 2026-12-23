package com.shop.accounts.model;

import java.math.BigDecimal;

public record Account(long id, String owner, BigDecimal balance) {
}
