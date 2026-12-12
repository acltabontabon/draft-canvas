package com.shop.notify.queue;

import org.springframework.stereotype.Component;

@Component
public class Outbox {

    private final KafkaTemplate kafkaTemplate = new KafkaTemplate();

    public void flush() {
        kafkaTemplate.send("not.a.topic", "text");
    }
}
