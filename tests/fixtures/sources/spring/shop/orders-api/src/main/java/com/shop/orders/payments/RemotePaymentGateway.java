package com.shop.orders.payments;

import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

@Component
@Primary
public class RemotePaymentGateway implements PaymentGateway {

    private final PaymentsClient payments;
    private final FraudClient fraud;

    public RemotePaymentGateway(PaymentsClient payments, FraudClient fraud) {
        this.payments = payments;
        this.fraud = fraud;
    }

    @Override
    public String charge(Long orderId) {
        return fraud.score() > 80 ? "refused" : payments.charge(orderId);
    }
}
