package com.shop.orders.messaging;

import com.shop.orders.domain.Order;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

@Component
public class OrderEvents {

    private final KafkaTemplate<String, Object> kafka;
    private final String cancelledTopic;

    public OrderEvents(KafkaTemplate<String, Object> kafka, @Value("${shop.topics.order-cancelled}") String cancelledTopic) {
        this.kafka = kafka;
        this.cancelledTopic = cancelledTopic;
    }

    public void created(Order order) {
        kafka.send(Topics.ORDER_CREATED, String.valueOf(order.getId()), order);
    }

    public void cancelled(Order order) {
        kafka.send(cancelledTopic, order);
    }

    public void audited(Order order, String tenant) {
        // Worked out when it runs: there is no name to read.
        kafka.send("audit." + tenant.toLowerCase(), order);
    }
}
