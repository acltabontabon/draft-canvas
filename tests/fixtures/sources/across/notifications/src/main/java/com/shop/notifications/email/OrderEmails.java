package com.shop.notifications.email;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
public class OrderEmails {

    @KafkaListener(topics = "orders.created.v1")
    public void confirm(String orderId) {
    }
}
