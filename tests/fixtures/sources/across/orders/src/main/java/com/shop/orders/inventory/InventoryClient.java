package com.shop.orders.inventory;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

// Reached by its name alone: no source here sets spring.application.name to it.
@FeignClient(name = "inventory")
public interface InventoryClient {

    @GetMapping("/stock/{sku}")
    String stock(@PathVariable String sku);
}
