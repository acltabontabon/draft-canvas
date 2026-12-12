package com.shop.store.events;

import org.springframework.cloud.stream.function.StreamBridge;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jms.core.JmsTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

@Component
public class Publisher {

    private final KafkaTemplate<String, String> kafka;
    private final StreamBridge bridge;
    private final JmsTemplate jms;
    private final ApplicationEventPublisher events;

    public Publisher(KafkaTemplate<String, String> kafka, StreamBridge bridge, JmsTemplate jms, ApplicationEventPublisher events) {
        this.kafka = kafka;
        this.bridge = bridge;
        this.jms = jms;
        this.events = events;
    }

    public void reserved(String sku) {
        this.kafka.send(Channels.RESERVED, sku);
    }

    public void priced(String sku) {
        bridge.send("priceChanged-out-0", sku);
        bridge.send("stockLevel-out-0", sku);
    }

    public void invoiced(String invoice) {
        jms.convertAndSend("erp.invoices", invoice);
        jms.convertAndSend(invoice);
    }

    public void routed(String topic, String sku) {
        kafka.send(topic, sku);
    }

    public void emptied(Object cart) {
        events.publishEvent(new CartEmptied());
        events.publishEvent(cart);
    }

    public record CartEmptied() {
    }
}
