package com.shop.common;

import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

@Component
public class OrderPublisher {

    private final KafkaTemplate<String, String> kafka;

    public OrderPublisher(KafkaTemplate<String, String> kafka) {
        this.kafka = kafka;
    }

    public void created(String orderId) {
        kafka.send("orders.created.v1", orderId);
    }
}
