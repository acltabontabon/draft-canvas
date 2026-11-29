package com.shop.store.stock;

import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

@Component
public class LegacyClient {

    private final RestTemplate rest;

    public LegacyClient(RestTemplateBuilder builder) {
        this.rest = builder.rootUri("http://legacy-erp.internal:8080").build();
    }

    public String sku(String id) {
        return rest.getForObject("/skus/{id}", String.class, id);
    }
}
