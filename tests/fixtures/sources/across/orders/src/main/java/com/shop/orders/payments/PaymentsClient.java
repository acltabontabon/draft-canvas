package com.shop.orders.payments;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;

@FeignClient(name = "payments", url = "${payments.base-url}")
public interface PaymentsClient {

    @PostMapping("/payments/{orderId}")
    String charge(@PathVariable String orderId);
}
