package com.shop.store.stock;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

@Component
public class StockClient {

    @Value("${stock.base-url}")
    private String baseUrl;

    private WebClient client() {
        return WebClient.builder().baseUrl(baseUrl).build();
    }
}
