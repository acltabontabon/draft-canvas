package com.shop.store.events;

import static com.shop.store.events.Channels.RESERVED;

import io.awspring.cloud.sqs.annotation.SqsListener;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.jms.annotation.JmsListener;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

@Component
public class StockListeners {

    @KafkaListener(topics = RESERVED)
    public void reserved(String sku) {
    }

    @KafkaListener(topics = "${shop.topics.stock-changed}")
    public void changed(String sku) {
    }

    @KafkaListener(topics = {Channels.DEAD_LETTERS, "${shop.topics.audit}"})
    public void deadLetters(String sku) {
    }

    @KafkaListener(topicPattern = "stock\\..*")
    public void everything(String sku) {
    }

    @RabbitListener(queues = "returns.requested")
    public void returned(String orderId) {
    }

    @JmsListener(destination = "erp.invoices")
    public void invoiced(String invoice) {
    }

    @SqsListener("order-events")
    public void fromQueue(String body) {
    }
}
