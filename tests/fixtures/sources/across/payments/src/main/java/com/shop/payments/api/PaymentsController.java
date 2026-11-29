package com.shop.payments.api;

import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/payments")
public class PaymentsController {

    @PostMapping("/{orderId}")
    public String charge(@PathVariable String orderId) {
        return orderId;
    }
}
