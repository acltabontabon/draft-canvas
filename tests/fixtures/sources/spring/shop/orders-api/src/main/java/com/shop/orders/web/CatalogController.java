package com.shop.orders.web;

import java.util.List;

@ApiController
public class CatalogController implements CatalogApi {

    @Override
    public List<String> items() {
        return List.of();
    }

    @Override
    public String item(String sku) {
        return sku;
    }

    @Override
    public List<String> featured() {
        return List.of();
    }
}
