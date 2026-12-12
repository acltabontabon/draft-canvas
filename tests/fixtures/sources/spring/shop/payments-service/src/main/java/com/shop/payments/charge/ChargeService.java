package com.shop.payments.charge;

import com.shop.payments.bank.BankClient;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

@Service
public class ChargeService {

    private final ChargeRepository charges;
    private final BankClient bank;
    private final KafkaTemplate<String, String> kafka;
    private final RabbitTemplate rabbit;

    public ChargeService(ChargeRepository charges, BankClient bank, KafkaTemplate<String, String> kafka, RabbitTemplate rabbit) {
        this.charges = charges;
        this.bank = bank;
        this.kafka = kafka;
        this.rabbit = rabbit;
    }

    public String charge(Long orderId) {
        String reference = bank.debit(orderId);
        kafka.send("payments.settled", String.valueOf(orderId));
        rabbit.convertAndSend("payments.ledger", "charge.settled", reference);
        return reference;
    }

    public String status(Long orderId) {
        return charges.findById(String.valueOf(orderId)).map(Charge::status).orElse("unknown");
    }
}
