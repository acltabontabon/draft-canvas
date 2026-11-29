package com.shop.payments.api;

import com.shop.payments.charge.ChargeService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/charges")
public class ChargesController {

    @Autowired
    private ChargeService charges;

    @PostMapping("/{orderId}")
    public String charge(@PathVariable Long orderId) {
        return charges.charge(orderId);
    }

    @GetMapping("/{orderId}")
    public String status(@PathVariable Long orderId) {
        return charges.status(orderId);
    }
}
