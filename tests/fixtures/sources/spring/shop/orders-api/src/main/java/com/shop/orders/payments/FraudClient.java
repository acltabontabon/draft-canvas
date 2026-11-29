package com.shop.orders.payments;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;

/** Its address is a setting nothing in the default configuration sets. */
@FeignClient(name = "fraud-check", url = "${fraud.base-url}")
public interface FraudClient {

    @GetMapping("/score")
    int score();
}
