package com.shop.store.events;

import org.springframework.kafka.annotation.KafkaHandler;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
@KafkaListener(topics = "carts.abandoned")
public class ClassLevelListener {

    @KafkaHandler
    public void on(String price) {
    }
}
