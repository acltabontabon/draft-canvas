package com.shop.store.web;

import static com.shop.store.web.Paths.PRICES;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("${api.prefix}")
public class PricesController {

    @GetMapping(PRICES)
    public String prices() {
        return "";
    }
}
