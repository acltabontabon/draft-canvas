package com.shop.store.stock;

import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class MapsClient {

    private final RestClient http = RestClient.create("https://maps.example/api?key=AIzaNotARealKey0000000000");

    public String lookup(String address) {
        return http.get().uri("/geocode?address={a}", address).retrieve().body(String.class);
    }
}
