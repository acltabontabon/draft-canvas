package com.shop.payments.bank;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class BankClient {

    private final RestClient http;

    public BankClient(@Value("${bank.api.base-url}") String baseUrl, @Value("${bank.api.token}") String token) {
        this.http = RestClient.builder().baseUrl(baseUrl).defaultHeader("Authorization", "Bearer " + token).build();
    }

    public String debit(Long orderId) {
        return http.post().uri("/debits/{id}", orderId).retrieve().body(String.class);
    }
}
