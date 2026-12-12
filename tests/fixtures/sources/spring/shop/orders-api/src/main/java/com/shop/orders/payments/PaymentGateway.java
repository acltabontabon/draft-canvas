package com.shop.orders.payments;

public interface PaymentGateway {

    String charge(Long orderId);
}
