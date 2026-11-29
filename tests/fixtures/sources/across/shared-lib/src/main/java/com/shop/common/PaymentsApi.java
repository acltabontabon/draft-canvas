package com.shop.common;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;

// A client a library declares for whoever uses it: no application here is built from it.
@FeignClient(name = "payments", url = "http://payments.internal:8080")
public interface PaymentsApi {

    @PostMapping("/payments/{orderId}")
    String charge(@PathVariable String orderId);
}
