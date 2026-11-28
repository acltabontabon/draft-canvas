package com.shop.store.web;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {

    @GetMapping("/health")
    public String health() {
        return "ok";
    }

    @GetMapping(Paths.COMPUTED)
    public String computed() {
        return "";
    }

    @GetMapping("/search?q=shoes")
    public String notATemplate() {
        return "";
    }
}
