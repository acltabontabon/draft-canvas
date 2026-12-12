package com.shop.orders.payments;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

@Component
@Profile("offline")
public class OfflinePaymentGateway implements PaymentGateway {

    @Override
    public String charge(Long orderId) {
        return "queued";
    }
}
