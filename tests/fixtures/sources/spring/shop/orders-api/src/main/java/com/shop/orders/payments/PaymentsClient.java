package com.shop.orders.payments;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;

@FeignClient(name = "payments-service", url = "${payments.base-url}")
public interface PaymentsClient {

    @PostMapping("/charges/{orderId}")
    String charge(@PathVariable Long orderId);
}
