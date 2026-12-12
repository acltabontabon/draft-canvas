package com.shop.notifications.email;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Service;

@Service
public class OrderEmails {

    @KafkaListener(topics = "orders.created.v1", groupId = "notifications")
    public void confirm(String orderId) {
        // an email is put together here
    }

    @KafkaListener(topics = "payments.settled", groupId = "notifications")
    public void receipt(String orderId) {
        // and a receipt here
    }
}
