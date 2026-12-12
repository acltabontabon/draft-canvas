package com.shop.store.stock;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class ReviewsClient {

    private final RestClient http;

    public ReviewsClient(RestClient.Builder builder, @Value("${reviews.base-url}") String baseUrl) {
        this.http = builder.baseUrl(baseUrl).build();
    }
}
