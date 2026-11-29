package com.shop.returns.web;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/returns")
public class BrokenController {

    @GetMapping("/{id}")
    public String get(String id) {
        return id;
    }

    @PostMapping
    public String open(String orderId) {
        return orderId;
    }

    @GetMapping("/labels")
    public String labels() {
        return String.format("%s", (;
    }

    @GetMapping("/after-the-error")
    public String neverRead() {
        return "";
    }
}
