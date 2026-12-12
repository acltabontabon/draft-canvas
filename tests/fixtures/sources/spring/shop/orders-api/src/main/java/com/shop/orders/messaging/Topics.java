package com.shop.orders.messaging;

public final class Topics {

    public static final String PREFIX = "orders.";
    public static final String ORDER_CREATED = PREFIX + "created.v1";
    public static final String PAYMENT_SETTLED = "payments.settled";

    private Topics() {
    }
}
