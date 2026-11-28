package com.shop.store.web;

import org.springframework.web.bind.annotation.GetMapping;

@Versioned("/v2/cart")
public class CartController {

    @GetMapping("/lines")
    public String lines() {
        return "";
    }
}
