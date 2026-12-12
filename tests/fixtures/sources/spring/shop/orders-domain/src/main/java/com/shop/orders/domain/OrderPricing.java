package com.shop.orders.domain;

import com.shop.common.Money;
import java.util.List;
import org.springframework.stereotype.Component;

@Component
public class OrderPricing {

    public Money total(List<String> lines) {
        return Money.of(lines.size());
    }
}
