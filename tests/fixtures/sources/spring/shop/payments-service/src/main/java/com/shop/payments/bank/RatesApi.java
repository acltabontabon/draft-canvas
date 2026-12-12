package com.shop.payments.bank;

import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.annotation.HttpExchange;

@HttpExchange("/rates")
public interface RatesApi {

    @GetExchange("/{currency}")
    String rate(String currency);
}
