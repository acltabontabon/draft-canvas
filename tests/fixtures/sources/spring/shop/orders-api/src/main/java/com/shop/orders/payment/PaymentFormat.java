package com.shop.orders.payment;

/** A folder of helpers that happens to be called "payment": no declared part, so no module. */
public final class PaymentFormat {

    private PaymentFormat() {
    }

    public static String masked(String card) {
        return "**** " + card.substring(card.length() - 4);
    }
}
