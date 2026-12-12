package com.shop.store.stock;

import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.annotation.HttpExchange;

@HttpExchange(url = "https://warehouse.internal")
public interface WarehouseApi {

    @GetExchange("/bins/{sku}")
    String bin(String sku);
}
