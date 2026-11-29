package com.shop.payments.charge;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
public class OrderCreatedListener {

    private final ChargeService charges;

    public OrderCreatedListener(ChargeService charges) {
        this.charges = charges;
    }

    @KafkaListener(topics = {"orders.created.v1", "orders.cancelled.v1"})
    public void on(String orderId) {
        charges.charge(Long.valueOf(orderId));
    }
}
