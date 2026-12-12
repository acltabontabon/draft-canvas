package com.shop.orders.messaging;

import com.shop.orders.service.OrderService;
import lombok.RequiredArgsConstructor;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class PaymentListener {

    private final OrderService orders;

    @KafkaListener(topics = Topics.PAYMENT_SETTLED, groupId = "orders-api")
    public void settled(String orderId) {
        orders.status(Long.valueOf(orderId), "PAID");
    }

    @KafkaListener(topics = "${shop.topics.refunds}")
    public void refunded(String orderId) {
        orders.status(Long.valueOf(orderId), "REFUNDED");
    }
}
